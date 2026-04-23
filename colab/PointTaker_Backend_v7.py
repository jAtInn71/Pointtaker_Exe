# ============================================================
# PointTaker_Backend_v8.py  ·  Colab GPU + Groq AI Notes
# ============================================================
#
# WHAT'S NEW IN v8 (vs v7)
#   • JOIN REQUEST FIX: Removed --use-fake-ui-for-media-stream from
#     meeting_bot.py so the real Google Meet lobby appears and the
#     host receives the "PointTaker wants to join" notification.
#   • AUDIO TO WEB APP: Transcript segments are broadcast over
#     WebSocket (/ws/transcript/<session_id>) as { type:"segment" }
#     messages AND can be polled via GET /bot/status/<session_id>.
#     The viewer page at /bot/viewer/<session_id> renders them live.
#   • SSE fallback at /bot/stream/<session_id> for clients that
#     cannot use WebSocket (e.g. some iframe environments).
#   • Increased pre-join wait from 4 s → 6 s for slower networks.
#   • Version bumped to 8.0 throughout.
# ============================================================

import os, subprocess, time, re, json, tempfile, warnings, threading, asyncio
import numpy as np
import http.client as _http
import nest_asyncio
import uvicorn
from concurrent.futures import ThreadPoolExecutor
from fastapi import (
    FastAPI, File, UploadFile, HTTPException,
    Form, WebSocket, WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, HTMLResponse, StreamingResponse
from pydantic import BaseModel
from typing import List, Optional
import uuid as _uuid
from contextlib import asynccontextmanager
from pyngrok import ngrok, conf

warnings.filterwarnings('ignore')
nest_asyncio.apply()

# ============================================================
#  ▶  CONFIGURATION  —  set these two values before running
# ============================================================
NGROK_TOKEN  = '3BKttfM8Ix1G3ihwY54ySxQA0IR_4mZMkJvkgD4PLG5V5h3rj'
GROQ_API_KEY = 'YOUR_GROQ_API_KEY_HERE'
# ============================================================

# ── Free port 8000 ────────────────────────────────────────────
def _kill_port(port: int = 8000) -> None:
    try:
        r = subprocess.run(['lsof', '-t', f'-i:{port}'],
                           capture_output=True, text=True)
        for pid in r.stdout.strip().split():
            if pid:
                os.kill(int(pid), 9)
        time.sleep(0.8)
    except Exception:
        pass

_kill_port(8000)
print('✅ Port 8000 cleared')

# ── GPU / device setup ────────────────────────────────────────
import torch
from faster_whisper import WhisperModel

DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'
print(f'🖥️  Device: {DEVICE.upper()}')

# ============================================================
#  MODEL LOADING
# ============================================================

# 1. faster-whisper
WHISPER_SIZE = 'large-v3' if DEVICE == 'cuda' else 'small'
print(f'📥 Loading faster-whisper {WHISPER_SIZE}…')
whisper_model = WhisperModel(
    WHISPER_SIZE,
    device=DEVICE,
    compute_type='float16' if DEVICE == 'cuda' else 'int8',
    cpu_threads=4,
    num_workers=1,
)
print(f'✅ faster-whisper {WHISPER_SIZE} ready')

# 2. NLTK
import nltk
from nltk.tokenize import sent_tokenize
from nltk.corpus import stopwords
for _pkg in ('punkt', 'stopwords', 'punkt_tab'):
    nltk.download(_pkg, quiet=True)
print('✅ NLTK ready')

# 3. OpenCV face detector (auto-download)
face_net = None
_FACE_DIR   = '/content/face_model'
_FACE_PROTO = f'{_FACE_DIR}/deploy.prototxt'
_FACE_MODEL = f'{_FACE_DIR}/res10_300x300_ssd_iter_140000.caffemodel'

def _setup_opencv() -> None:
    global face_net
    try:
        import cv2
        os.makedirs(_FACE_DIR, exist_ok=True)
        if not os.path.exists(_FACE_PROTO):
            subprocess.run([
                'wget', '-q', '-O', _FACE_PROTO,
                'https://raw.githubusercontent.com/opencv/opencv/master/'
                'samples/dnn/face_detector/deploy.prototxt',
            ], check=True)
        if not os.path.exists(_FACE_MODEL):
            subprocess.run([
                'wget', '-q', '-O', _FACE_MODEL,
                'https://github.com/opencv/opencv_3rdparty/raw/'
                'dnn_samples_face_detector_20170830/'
                'res10_300x300_ssd_iter_140000.caffemodel',
            ], check=True)
        face_net = cv2.dnn.readNetFromCaffe(_FACE_PROTO, _FACE_MODEL)
        print('✅ OpenCV face detector ready')
    except Exception as exc:
        print(f'⚠️  OpenCV skipped: {exc}')

_setup_opencv()

# 4. Tesseract OCR
OCR_AVAILABLE = False
try:
    import pytesseract
    pytesseract.get_tesseract_version()
    OCR_AVAILABLE = True
    print('✅ Tesseract OCR ready')
except Exception as exc:
    print(f'⚠️  Tesseract not available: {exc}')

# GPU memory info
if torch.cuda.is_available():
    alloc = torch.cuda.memory_allocated() / 1024 ** 3
    total = torch.cuda.get_device_properties(0).total_memory / 1024 ** 3
    print(f'🖥️  GPU: {alloc:.1f} / {total:.1f} GB used')

# ============================================================
#  ASYNC TRANSCRIPTION QUEUE  (serialises GPU access)
# ============================================================
transcription_queue: asyncio.Queue = asyncio.Queue(maxsize=8)
gpu_executor = ThreadPoolExecutor(max_workers=1)
_worker_task = None


async def _transcription_worker() -> None:
    loop = asyncio.get_event_loop()
    print('🔄 Transcription worker started')
    while True:
        wav_path, future, cleanup = await transcription_queue.get()
        try:
            segments = await asyncio.wait_for(
                loop.run_in_executor(gpu_executor, _transcribe_sync, wav_path),
                timeout=25.0,
            )
            if not future.done():
                future.set_result(segments)
        except asyncio.TimeoutError:
            print('   ⚠️  Transcription chunk timed out (25 s)')
            if not future.done():
                future.set_result([])
        except Exception as exc:
            if not future.done():
                future.set_exception(exc)
        finally:
            for p in cleanup:
                try:
                    if p and os.path.exists(p):
                        os.unlink(p)
                except Exception:
                    pass
            transcription_queue.task_done()


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _worker_task
    _worker_task = asyncio.create_task(_transcription_worker())
    print('✅ Transcription worker running')
    yield
    if _worker_task:
        _worker_task.cancel()


# ============================================================
#  FASTAPI APP
# ============================================================
app = FastAPI(title='PointTaker API', version='8.0', lifespan=lifespan)

# CORS: wide open so any web UI (extension, localhost, etc.) can call us
app.add_middleware(
    CORSMiddleware,
    allow_origins=['*'],
    allow_methods=['*'],
    allow_headers=['*'],
)

# ── Shared Pydantic models ────────────────────────────────────
class NotesRequest(BaseModel):
    transcript_segments: List[dict]
    full_transcript: str

class BotJoinRequest(BaseModel):
    meeting_url: str
    title: Optional[str] = 'Untitled Meeting'

class BotLeaveRequest(BaseModel):
    session_id: str


# ════════════════════════════════════════════════════════════════
#  HEALTH / STATUS ENDPOINTS  (keep all from v6)
# ════════════════════════════════════════════════════════════════
@app.get('/')
async def root():
    return {'status': 'ok', 'version': '8.0'}


@app.get('/health')
async def health():
    return {
        'status':  'ok',
        'version': '8.0',
        'device':  DEVICE,
        'queue':   transcription_queue.qsize(),
        'models': {
            'whisper': WHISPER_SIZE,
            'notes':   'Groq Llama-3.3-70B + NLTK fallback',
            'opencv':  face_net is not None,
            'ocr':     OCR_AVAILABLE,
        },
    }


@app.get('/gpu_status')
async def gpu_status():
    if not torch.cuda.is_available():
        return {'gpu': 'none'}
    alloc = torch.cuda.memory_allocated() / 1024 ** 3
    total = torch.cuda.get_device_properties(0).total_memory / 1024 ** 3
    return {
        'gpu':          'cuda',
        'allocated_gb': round(alloc, 2),
        'total_gb':     round(total, 2),
        'device':       torch.cuda.get_device_name(0),
    }


# ════════════════════════════════════════════════════════════════
#  TRANSCRIPTION  (audio chunk upload — extension / web UI flow)
# ════════════════════════════════════════════════════════════════
@app.post('/transcribe_chunk')
async def transcribe_chunk(audio: UploadFile = File(...)):
    content = await audio.read()
    if len(content) < 1_000:
        return JSONResponse({'segments': [], 'status': 'skipped_too_short'})

    print(f'   📦 Chunk {len(content)/1024:.1f} KB  queue={transcription_queue.qsize()}')

    tmp_in = tmp_wav = None
    try:
        # Detect format from content-type
        ct     = (audio.content_type or '').lower()
        suffix = (
            '.wav' if 'wav' in ct else
            '.ogg' if 'ogg' in ct else
            '.mp4' if ('mp4' in ct or 'mp3' in ct) else
            '.webm'
        )

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(content)
            tmp_in = f.name

        tmp_wav = tmp_in.rsplit('.', 1)[0] + '_converted.wav'

        # Detect RIFF header to choose ffmpeg flags
        with open(tmp_in, 'rb') as f:
            hdr = f.read(4)

        extra = [] if hdr == b'RIFF' else ['-err_detect', 'ignore_err']
        ret = subprocess.run(
            ['ffmpeg', '-y', *extra, '-i', tmp_in,
             '-ar', '16000', '-ac', '1', '-acodec', 'pcm_s16le', tmp_wav],
            capture_output=True, timeout=15,
        )

        if ret.returncode != 0 or not os.path.exists(tmp_wav) \
                or os.path.getsize(tmp_wav) < 1_000:
            stderr = ret.stderr.decode('utf-8', errors='replace')[:300]
            print(f'   ❌ ffmpeg failed: {stderr}')
            return JSONResponse({'segments': [], 'status': 'conversion_failed',
                                 'detail': stderr})

        print(f'   ✅ WAV: {os.path.getsize(tmp_wav)/1024:.1f} KB')

        if transcription_queue.full():
            return JSONResponse({'segments': [], 'status': 'busy'})

        loop   = asyncio.get_event_loop()
        future = loop.create_future()
        await transcription_queue.put((tmp_wav, future, [tmp_in] if tmp_in else []))
        tmp_wav = None     # queue owns cleanup now

        segments = await asyncio.wait_for(asyncio.shield(future), timeout=30.0)

        words     = sum(len(s['text'].split()) for s in segments)
        full_text = ' '.join(s['text'] for s in segments)

        notes = None
        if words > 20 and _groq_configured():
            try:
                notes = await _groq_notes_quick(full_text)
            except Exception as exc:
                print(f'   ⚠️  Quick notes failed: {exc}')

        return JSONResponse({
            'segments':   segments,
            'full_text':  full_text,
            'word_count': words,
            'notes':      notes,
            'status':     'ok',
        })

    except asyncio.TimeoutError:
        return JSONResponse({'segments': [], 'status': 'timeout'})
    except Exception as exc:
        print(f'   ❌ transcribe_chunk error: {exc}')
        return JSONResponse({'segments': [], 'status': 'error', 'detail': str(exc)})
    finally:
        for p in (tmp_in, tmp_wav):
            try:
                if p and os.path.exists(p):
                    os.unlink(p)
            except Exception:
                pass


# ════════════════════════════════════════════════════════════════
#  NOTES GENERATION  (full transcript — Groq + NLTK fallback)
# ════════════════════════════════════════════════════════════════
@app.post('/generate_notes')
async def generate_notes(req: NotesRequest):
    text = req.full_transcript.strip()
    if not text:
        raise HTTPException(400, 'Empty transcript')

    if _groq_configured():
        try:
            notes = await _groq_notes(text, req.transcript_segments)
            print(f'   ✅ Notes via Groq → {len(notes.get("action_items",[]))} actions')
            return JSONResponse(notes)
        except Exception as exc:
            print(f'   ⚠️  Groq failed → NLTK fallback: {exc}')

    notes = _nltk_notes(text, req.transcript_segments)
    print(f'   ✅ Notes via NLTK → {len(notes["action_items"])} actions')
    return JSONResponse(notes)


# ════════════════════════════════════════════════════════════════
#  FACE DETECTION  (OpenCV)
# ════════════════════════════════════════════════════════════════
@app.post('/process_frame')
async def process_frame(frame: UploadFile = File(...)):
    if face_net is None:
        return JSONResponse({'face_count': 0, 'faces': [], 'error': 'OpenCV not loaded'})
    try:
        import cv2
        data = await frame.read()
        arr  = np.frombuffer(data, np.uint8)
        img  = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return JSONResponse({'face_count': 0, 'faces': []})
        h, w  = img.shape[:2]
        blob  = cv2.dnn.blobFromImage(img, 1.0, (300, 300), (104.0, 177.0, 123.0))
        face_net.setInput(blob)
        dets  = face_net.forward()
        faces = []
        for i in range(dets.shape[2]):
            c = float(dets[0, 0, i, 2])
            if c > 0.5:
                box = (dets[0, 0, i, 3:7] * np.array([w, h, w, h])).astype(int).tolist()
                faces.append({'confidence': round(c, 2), 'box': box})
        return JSONResponse({'face_count': len(faces), 'faces': faces})
    except Exception as exc:
        return JSONResponse({'face_count': 0, 'faces': [], 'error': str(exc)})


# ════════════════════════════════════════════════════════════════
#  SLIDE OCR
# ════════════════════════════════════════════════════════════════
@app.post('/extract_slide_text')
async def extract_slide_text(frame: UploadFile = File(...)):
    if not OCR_AVAILABLE:
        return JSONResponse({'text': '', 'bullets': [],
                             'error': 'Tesseract not installed'})
    try:
        import cv2, pytesseract
        data  = await frame.read()
        arr   = np.frombuffer(data, np.uint8)
        img   = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return JSONResponse({'text': '', 'bullets': []})
        gray  = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        thr   = cv2.adaptiveThreshold(
            gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv2.THRESH_BINARY, 11, 2,
        )
        text    = pytesseract.image_to_string(thr, lang='eng', config='--psm 6').strip()
        bullets = [f'- {l.strip()}' for l in text.split('\n') if len(l.strip()) > 3]
        return JSONResponse({'text': text, 'bullets': bullets, 'char_count': len(text)})
    except Exception as exc:
        return JSONResponse({'text': '', 'bullets': [], 'error': str(exc)})


# ════════════════════════════════════════════════════════════════
#  MEETING BOT  —  the main new feature
# ════════════════════════════════════════════════════════════════
_BOT_AVAILABLE   = False
_BOT_IMPORT_ERR  = None
bot_sessions: dict = {}

try:
    import sys
    for _p in ('/content', os.getcwd()):
        if _p not in sys.path:
            sys.path.insert(0, _p)

    from meeting_bot import BotSession, start_bot, stop_bot  # type: ignore
    _BOT_AVAILABLE = True
    print('✅ Meeting bot module loaded')
except Exception as _exc:
    _BOT_IMPORT_ERR = str(_exc)
    print(f'⚠️  Meeting bot not available: {_BOT_IMPORT_ERR}')
    print('   Fix: pip install playwright && playwright install chromium')
    print('   Then: playwright install-deps chromium')


# ── Internal helpers (synchronous, called from bot threads) ───

def _groq_configured() -> bool:
    return bool(GROQ_API_KEY and GROQ_API_KEY not in (
        'YOUR_GROQ_API_KEY_HERE', 'PASTE_YOUR_GROQ_API_KEY_HERE', '',
    ))


def _groq_notes_sync(text: str, segments: list) -> Optional[dict]:
    """
    Synchronous Groq call used by the bot's notes_fn callback.
    Runs in a thread-pool executor so it does not block the event loop.
    """
    import requests as _req

    max_chars = 60_000
    if len(text) > max_chars:
        head = text[:int(max_chars * 0.1)]
        tail = text[-(max_chars - len(head) - 50):]
        text = head + '\n\n[… middle omitted …]\n\n' + tail

    try:
        res = _req.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {GROQ_API_KEY}',
            },
            json={
                'model': 'llama-3.3-70b-versatile',
                'messages': [
                    {
                        'role': 'system',
                        'content': (
                            'You are a professional meeting notes assistant. '
                            'Analyze meeting transcripts (Hindi + English mix). '
                            'Respond ONLY with valid JSON, no markdown fences.'
                        ),
                    },
                    {
                        'role': 'user',
                        'content': (
                            'Analyze this transcript. Return JSON with fields: '
                            'summary (array of bullet strings), action_items, '
                            'people_mentioned, keywords, sentiment, decisions.\n\n'
                            f'TRANSCRIPT:\n{text[:30_000]}'
                        ),
                    },
                ],
                'temperature': 0.3,
                'max_completion_tokens': 2048,
                'response_format': {'type': 'json_object'},
            },
            timeout=60,
        )
        if res.status_code == 200:
            raw = res.json()['choices'][0]['message']['content']
            m   = re.search(r'\{[\s\S]*\}', raw)
            if m:
                return json.loads(m.group())
    except Exception as exc:
        print(f'   ⚠️  _groq_notes_sync error: {exc}')
    return None


# ── Bot endpoints ─────────────────────────────────────────────

@app.post('/bot/join')
async def bot_join(req: BotJoinRequest):
    """
    Start a PointTaker bot that joins the given Google Meet.

    Returns immediately with a session_id so the caller can open
    the WebSocket before the bot finishes joining.

    WebSocket URL:  ws://<host>/ws/transcript/<session_id>

    Error shape (when join fails — delivered over WebSocket):
        { "type": "error", "data": { "code": "ADMISSION_DENIED",
                                     "message": "…human-readable…" } }
    """
    if not _BOT_AVAILABLE:
        raise HTTPException(
            status_code=500,
            detail=(
                f'Meeting bot is not available: {_BOT_IMPORT_ERR}. '
                'Run: pip install playwright && playwright install chromium '
                '&& playwright install-deps chromium'
            ),
        )

    # Basic URL validation
    url = (req.meeting_url or '').strip()
    # Strip any query params before validation (Meet sometimes appends ?authuser=N)
    url_clean = url.split('?')[0].rstrip('/')
    if not re.match(r'https://meet\.google\.com/[a-zA-Z]{3}-[a-zA-Z]{4}-[a-zA-Z]{3}$', url_clean):
        raise HTTPException(
            status_code=400,
            detail=(
                'Invalid Google Meet URL. '
                'Expected format: https://meet.google.com/xxx-yyyy-zzz'
            ),
        )
    url = url_clean  # use the cleaned URL without query params

    session_id = str(_uuid.uuid4())[:8]

    session = BotSession(
        session_id   = session_id,
        meeting_url  = url,
        title        = req.title or 'Untitled Meeting',
        transcribe_fn= _transcribe_sync,
        notes_fn     = _groq_notes_sync if _groq_configured() else None,
    )
    bot_sessions[session_id] = session

    # Fire-and-forget background task
    asyncio.create_task(start_bot(session))

    print(f'🤖 Bot session {session_id} started → {url}')

    return JSONResponse({
        'session_id':   session_id,
        'status':       'joining',
        'message':      (
            'Bot is joining the meeting. '
            f'Connect WebSocket: /ws/transcript/{session_id}'
        ),
        'ws_path':      f'/ws/transcript/{session_id}',
    })


@app.post('/bot/leave')
async def bot_leave(req: BotLeaveRequest):
    """Stop the bot and return the final transcript + notes."""
    session = bot_sessions.get(req.session_id)
    if not session:
        raise HTTPException(
            404,
            f'Session "{req.session_id}" not found. '
            'It may have already ended or the session_id is incorrect.',
        )

    result = await stop_bot(session)

    # Keep the session dict entry for 5 min so late HTTP pollers can read it
    asyncio.get_event_loop().call_later(
        300, lambda: bot_sessions.pop(req.session_id, None)
    )

    return JSONResponse({
        'status':     'stopped',
        **result,
    })


@app.get('/bot/status/{session_id}')
async def bot_status(session_id: str):
    """Poll current state, segments, and notes for a session."""
    session = bot_sessions.get(session_id)
    if not session:
        raise HTTPException(
            404,
            f'Session "{session_id}" not found.',
        )
    return JSONResponse(session.to_dict())


@app.get('/bot/sessions')
async def bot_list_sessions():
    """List all active / recently stopped sessions."""
    return JSONResponse({
        'sessions': [s.to_dict(include_data=False) for s in bot_sessions.values()],
        'count':    len(bot_sessions),
    })


@app.get('/bot/viewer/{session_id}', response_class=HTMLResponse)
async def bot_viewer(session_id: str):
        """Standalone responsive viewer page for live transcript and notes."""
        html = """<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>PointTaker Live Viewer</title>
    <style>
        :root {
            --bg: #f2f5f4;
            --surface: #ffffff;
            --ink: #1f2523;
            --muted: #5f6b66;
            --line: #d9dfdc;
            --brand: #0f766e;
            --brand-soft: #d7f2ee;
            --danger: #b91c1c;
        }

        * { box-sizing: border-box; }
        body {
            margin: 0;
            font-family: Segoe UI, Arial, sans-serif;
            color: var(--ink);
            background: linear-gradient(180deg, #f7faf9 0%, var(--bg) 100%);
        }

        .header {
            position: sticky;
            top: 0;
            z-index: 20;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 14px 18px;
            border-bottom: 1px solid var(--line);
            background: rgba(255, 255, 255, 0.9);
            backdrop-filter: blur(8px);
        }

        .brand {
            display: flex;
            align-items: center;
            gap: 10px;
            font-weight: 700;
            font-size: 16px;
        }

        .brand-badge {
            width: 30px;
            height: 30px;
            border-radius: 8px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: var(--brand);
            color: #fff;
            font-size: 12px;
            font-weight: 800;
        }

        .status-pill {
            border-radius: 999px;
            padding: 6px 12px;
            font-size: 12px;
            font-weight: 700;
            background: #e5f7f4;
            color: #0f766e;
        }

        .layout {
            display: grid;
            grid-template-columns: 1.3fr 0.9fr;
            gap: 14px;
            padding: 14px;
            min-height: calc(100vh - 64px);
        }

        .card {
            background: var(--surface);
            border: 1px solid var(--line);
            border-radius: 14px;
            box-shadow: 0 8px 28px rgba(22, 30, 26, 0.08);
            overflow: hidden;
            min-height: 0;
        }

        .card-h {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px 14px;
            border-bottom: 1px solid var(--line);
            font-size: 12px;
            font-weight: 700;
            color: var(--muted);
            letter-spacing: 0.05em;
            text-transform: uppercase;
        }

        .transcript {
            height: calc(100vh - 128px);
            overflow: auto;
            padding: 14px;
        }

        .seg {
            display: grid;
            grid-template-columns: 52px 1fr;
            gap: 10px;
            margin-bottom: 10px;
            animation: fadeIn .2s ease;
        }

        .time {
            color: #76827d;
            font-size: 12px;
            font-family: Consolas, monospace;
            padding-top: 3px;
        }

        .bubble {
            background: #f8fbfa;
            border: 1px solid #e1ebe7;
            border-radius: 10px;
            padding: 10px 11px;
            line-height: 1.45;
            font-size: 14px;
        }

        .notes {
            height: calc(100vh - 128px);
            overflow: auto;
            padding: 12px;
        }

        .section {
            margin-bottom: 12px;
            border: 1px solid var(--line);
            border-radius: 10px;
            padding: 10px;
            background: #fcfdfd;
        }

        .section h3 {
            margin: 0 0 8px 0;
            font-size: 11px;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: var(--brand);
        }

        .item {
            font-size: 13px;
            line-height: 1.45;
            color: #35423e;
            margin: 4px 0;
        }

        .hint {
            color: #7a8782;
            font-style: italic;
            font-size: 12px;
        }

        .row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            font-size: 12px;
            color: var(--muted);
            padding: 10px 14px;
            border-top: 1px solid var(--line);
            background: #fbfdfc;
        }

        .dot {
            width: 8px;
            height: 8px;
            border-radius: 999px;
            background: #9ca3af;
        }

        .dot.live { background: #10b981; }
        .dot.warn { background: #f59e0b; }
        .dot.err { background: #ef4444; }

        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(4px); }
            to { opacity: 1; transform: translateY(0); }
        }

        @media (max-width: 920px) {
            .layout {
                grid-template-columns: 1fr;
            }

            .transcript,
            .notes {
                height: 46vh;
            }
        }
    </style>
</head>
<body>
    <header class="header">
        <div class="brand">
            <span class="brand-badge">PT</span>
            <span>PointTaker Live Viewer</span>
        </div>
        <span id="pill" class="status-pill">Connecting...</span>
    </header>

    <main class="layout">
        <section class="card">
            <div class="card-h">
                <span>Transcript Stream</span>
                <span id="wc">0 words</span>
            </div>
            <div id="tx" class="transcript">
                <p class="hint">Waiting for transcript...</p>
            </div>
            <div class="row">
                <span style="display:flex;align-items:center;gap:8px;"><span id="dot" class="dot warn"></span><span id="bar">Connecting</span></span>
                <strong id="sid"></strong>
            </div>
        </section>

        <aside class="card">
            <div class="card-h">Live AI Notes</div>
            <div class="notes">
                <section class="section"><h3>Summary</h3><div id="summary" class="hint">No summary yet</div></section>
                <section class="section"><h3>Action Items</h3><div id="actions" class="hint">No actions yet</div></section>
                <section class="section"><h3>Decisions</h3><div id="decisions" class="hint">No decisions yet</div></section>
                <section class="section"><h3>People</h3><div id="people" class="hint">No people detected</div></section>
                <section class="section"><h3>Keywords</h3><div id="keywords" class="hint">No keywords yet</div></section>
                <section class="section"><h3>Sentiment</h3><div id="sentiment" class="item">neutral</div></section>
            </div>
        </aside>
    </main>

    <script>
        const SESSION_ID = __SESSION_JSON__;
        const WS_BASE = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const WS_URL = WS_BASE + '//' + location.host + '/ws/transcript/' + SESSION_ID;

        const tx = document.getElementById('tx');
        const wc = document.getElementById('wc');
        const pill = document.getElementById('pill');
        const dot = document.getElementById('dot');
        const bar = document.getElementById('bar');
        const sid = document.getElementById('sid');

        sid.textContent = SESSION_ID;

        let words = 0;
        let socket = null;
        let retryMs = 1200;

        function esc(v) {
            return String(v || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        }

        function setState(label, barText, dotCls) {
            pill.textContent = label;
            bar.textContent = barText;
            dot.className = 'dot ' + dotCls;
        }

        function asList(containerId, list, emptyText) {
            const el = document.getElementById(containerId);
            if (!Array.isArray(list) || !list.length) {
                el.className = 'hint';
                el.textContent = emptyText;
                return;
            }
            el.className = '';
            el.innerHTML = list.map((x) => '<div class="item">- ' + esc(x) + '</div>').join('');
        }

        function addSegment(seg) {
            if (tx.querySelector('.hint')) tx.innerHTML = '';
            const m = Math.floor((seg.start || 0) / 60).toString().padStart(2, '0');
            const s = Math.floor((seg.start || 0) % 60).toString().padStart(2, '0');

            const node = document.createElement('div');
            node.className = 'seg';
            node.innerHTML = '<div class="time">' + m + ':' + s + '</div><div class="bubble">' + esc(seg.text || '') + '</div>';
            tx.appendChild(node);
            tx.scrollTop = tx.scrollHeight;

            words += (seg.text || '').trim().split(/\\s+/).filter(Boolean).length;
            wc.textContent = words + ' words';
        }

        function updateNotes(n) {
            asList('summary', n.summary, 'No summary yet');
            asList('actions', n.action_items, 'No actions yet');
            asList('decisions', n.decisions, 'No decisions yet');
            asList('people', n.people_mentioned, 'No people detected');
            asList('keywords', n.keywords, 'No keywords yet');
            document.getElementById('sentiment').textContent = String(n.sentiment || 'neutral');
        }

        function handleStatus(data) {
            const st = String(data.state || '').toLowerCase();
            if (st === 'recording') setState('Recording', 'Live recording in progress', 'live');
            else if (st === 'waiting_admission' || st === 'joining') setState('Starting', data.message || 'Waiting to join', 'warn');
            else if (st === 'stopped') setState('Stopped', 'Session finished', '');
            else if (st === 'error') setState('Error', data.message || 'Session error', 'err');
            else setState('Connected', 'Connected to stream', 'live');
        }

        function connect() {
            setState('Connecting...', 'Connecting to stream', 'warn');
            socket = new WebSocket(WS_URL);

            socket.onopen = () => {
                retryMs = 1200;
            };

            socket.onmessage = (ev) => {
                let msg = null;
                try { msg = JSON.parse(ev.data); } catch { return; }
                if (msg.type === 'status') handleStatus(msg.data || {});
                else if (msg.type === 'segment') {
                    handleStatus({ state: 'recording' });
                    addSegment(msg.data || {});
                } else if (msg.type === 'notes') updateNotes(msg.data || {});
                else if (msg.type === 'error') {
                    setState('Error', (msg.data && msg.data.message) || 'Unknown error', 'err');
                }
            };

            socket.onclose = (ev) => {
                if (ev.code === 4004) {
                    setState('Not Found', 'Session not found. Start the bot first.', 'err');
                    return;
                }
                setState('Reconnecting...', 'Reconnecting shortly', 'warn');
                setTimeout(connect, retryMs);
                retryMs = Math.min(10000, retryMs * 1.5);
            };
        }

        connect();
    </script>
</body>
</html>
"""

        return HTMLResponse(content=html.replace('__SESSION_JSON__', json.dumps(session_id)))


@app.get('/bot/debug')
async def bot_debug():
    """System-level diagnostic for troubleshooting bot issues."""
    info: dict = {
        'bot_available':    _BOT_AVAILABLE,
        'bot_import_error': _BOT_IMPORT_ERR,
        'active_sessions':  len(bot_sessions),
        'groq_configured':  _groq_configured(),
    }

    def _which(cmd: str) -> str:
        r = subprocess.run(['which', cmd], capture_output=True, text=True)
        return 'installed' if r.returncode == 0 else 'missing'

    for tool in ('Xvfb', 'pulseaudio', 'pactl', 'parec', 'ffmpeg'):
        info[tool] = _which(tool)

    # Check critical Chromium shared library (root cause of the crash)
    try:
        r = subprocess.run(
            ['ldconfig', '-p'],
            capture_output=True, text=True, timeout=5,
        )
        info['libatk_installed'] = 'libatk-1.0' in r.stdout
        info['libgtk_installed'] = 'libgtk-3' in r.stdout
        info['libgbm_installed']  = 'libgbm' in r.stdout
    except Exception:
        info['libatk_installed'] = 'unknown'

    try:
        import playwright
        info['playwright'] = playwright.__version__
    except Exception:
        info['playwright'] = 'not installed'

    # Check meetaudio sink
    try:
        r = subprocess.run(['pactl', 'list', 'sources', 'short'],
                           capture_output=True, text=True, timeout=5)
        info['meetaudio_monitor'] = (
            'present' if 'meetaudio.monitor' in r.stdout else 'missing'
        )
    except Exception:
        info['meetaudio_monitor'] = 'unknown'

    import glob
    info['debug_screenshots'] = glob.glob('/tmp/pt_step*.png')

    return JSONResponse(info)


# ── WebSocket transcript streaming ────────────────────────────

# ── SSE fallback: GET /bot/stream/<session_id>  ───────────────
# Use this when WebSocket is not available (some iframes / proxies).
# The client reads Server-Sent Events:
#   data: {"type":"segment","data":{...}}\n\n
#   data: {"type":"notes","data":{...}}\n\n
#   data: {"type":"status","data":{...}}\n\n
#
# Example (JS):
#   const es = new EventSource(`${BASE}/bot/stream/${session_id}`);
#   es.onmessage = e => { const msg = JSON.parse(e.data); ... };

@app.get('/bot/stream/{session_id}')
async def bot_sse_stream(session_id: str):
    """Server-Sent Events stream — alternative to WebSocket."""
    session = bot_sessions.get(session_id)
    if not session:
        return JSONResponse(
            {'error': f'Session {session_id!r} not found'},
            status_code=404,
        )

    async def _generate():
        # Replay already-captured segments on connect
        last_seg_idx = 0
        for seg in session.segments:
            yield f'data: {json.dumps({"type": "segment", "data": seg})}\n\n'
            last_seg_idx += 1
        if session.notes:
            yield f'data: {json.dumps({"type": "notes", "data": session.notes})}\n\n'

        # Live polling loop — 1 s tick
        while session.state not in ('stopped', 'error'):
            await asyncio.sleep(1)
            # Send any new segments since last check
            for seg in session.segments[last_seg_idx:]:
                yield f'data: {json.dumps({"type": "segment", "data": seg})}\n\n'
                last_seg_idx += 1
            # Always send a status heartbeat so the client stays alive
            yield (
                f'data: {json.dumps({"type": "status", "data": {"state": session.state, "duration": session.duration}})}\n\n'
            )

        # Final flush after session ends
        for seg in session.segments[last_seg_idx:]:
            yield f'data: {json.dumps({"type": "segment", "data": seg})}\n\n'
        if session.notes:
            yield f'data: {json.dumps({"type": "notes", "data": session.notes})}\n\n'
        yield f'data: {json.dumps({"type": "status", "data": {"state": session.state}})}\n\n'

    return StreamingResponse(
        _generate(),
        media_type='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        },
    )


@app.websocket('/ws/transcript/{session_id}')
async def ws_transcript(websocket: WebSocket, session_id: str):
    """
    Real-time transcript + notes stream for a bot session.

    Message types the server sends:
      { "type": "status",  "data": { "state": "…", "message": "…", … } }
      { "type": "segment", "data": { "segment_id":…, "text":…, … } }
      { "type": "notes",   "data": { "summary":…, "action_items":…, … } }
      { "type": "error",   "data": { "code": "…", "message": "…" } }
      { "type": "pong" }

    The client may send:
      { "type": "ping" }
    """
    await websocket.accept()

    session = bot_sessions.get(session_id)
    if not session:
        await websocket.send_json({
            'type': 'error',
            'data': {
                'code':    'SESSION_NOT_FOUND',
                'message': (
                    f'Session "{session_id}" does not exist. '
                    'Call POST /bot/join first to obtain a valid session_id.'
                ),
            },
        })
        await websocket.close(code=4004)
        return

    # Register client
    session._ws_clients.add(websocket)
    print(f'  [ws] ✅ Client connected → session {session_id}')

    # Catch-up: replay existing segments and notes
    for seg in session.segments:
        await websocket.send_json({'type': 'segment', 'data': seg})
    if session.notes:
        await websocket.send_json({'type': 'notes', 'data': session.notes})

    # Send current status snapshot
    await websocket.send_json({'type': 'status', 'data': session.to_dict()})

    try:
        while True:
            raw  = await websocket.receive_text()
            try:
                msg = json.loads(raw)
                if msg.get('type') == 'ping':
                    await websocket.send_json({'type': 'pong'})
            except json.JSONDecodeError:
                pass   # ignore malformed frames
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        session._ws_clients.discard(websocket)
        print(f'  [ws] 🔌 Client disconnected from session {session_id}')


# ════════════════════════════════════════════════════════════════
#  CORE AI FUNCTIONS
# ════════════════════════════════════════════════════════════════

def _transcribe_sync(wav_path: str) -> list:
    """
    Synchronous faster-whisper transcription.
    Run in a ThreadPoolExecutor to avoid blocking the event loop.
    """
    segs_iter, info = whisper_model.transcribe(
        wav_path,
        language=None,
        task='transcribe',
        beam_size=3,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={
            'min_silence_duration_ms': 400,
            'speech_pad_ms':           200,
        },
        condition_on_previous_text=True,
        initial_prompt=(
            'Live meeting transcript, may contain Hindi and English. '
            'Hindi words: है और में की के का हम आप यह वो करेंगे।'
        ),
    )
    results = []
    for i, seg in enumerate(segs_iter):
        if seg.no_speech_prob > 0.55:
            continue
        text = seg.text.strip()
        if not text:
            continue
        words = []
        if hasattr(seg, 'words') and seg.words:
            words = [
                {'text': w.word.strip(), 'start': round(w.start, 2),
                 'end': round(w.end, 2)}
                for w in seg.words
            ]
        results.append({
            'segment_id': i,
            'start':      round(seg.start, 2),
            'end':        round(seg.end,   2),
            'text':       text,
            'language':   info.language or 'en',
            'words':      words,
        })
    return results


async def _groq_notes_quick(text: str) -> Optional[dict]:
    """Lightweight Groq call for a single audio chunk."""
    import aiohttp
    if len(text) < 30:
        return None
    prompt = (
        f'Analyze this meeting audio segment. Respond with ONLY JSON.\n\n'
        f'TEXT: {text[:8000]}\n\n'
        'JSON: {"summary":["point"],"action_items":["action"],'
        '"keywords":["kw"],"people_mentioned":[],"sentiment":"neutral"}'
    )
    async with aiohttp.ClientSession() as sess:
        async with sess.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Content-Type':  'application/json',
                'Authorization': f'Bearer {GROQ_API_KEY}',
            },
            json={
                'model': 'llama-3.3-70b-versatile',
                'messages': [
                    {'role': 'system',
                     'content': 'You are a meeting notes assistant. Respond ONLY with JSON.'},
                    {'role': 'user', 'content': prompt},
                ],
                'temperature': 0.2,
                'max_completion_tokens': 512,
                'response_format': {'type': 'json_object'},
            },
            timeout=aiohttp.ClientTimeout(total=15),
        ) as res:
            if res.status != 200:
                return None
            raw = (await res.json())['choices'][0]['message']['content']
            m = re.search(r'\{[\s\S]*\}', raw)
            return json.loads(m.group()) if m else None


async def _groq_notes(text: str, segments: list) -> dict:
    """Full-quality Groq notes for /generate_notes endpoint."""
    import aiohttp

    max_chars = 60_000
    if len(text) > max_chars:
        head = text[:int(max_chars * 0.1)]
        tail = text[-(max_chars - len(head) - 50):]
        text = head + '\n\n[… middle omitted …]\n\n' + tail

    user_prompt = (
        'Analyze this transcript and respond with ONLY a JSON object.\n'
        'Summary MUST be an array of bullet-point strings.\n\n'
        f'TRANSCRIPT:\n{text}\n\n'
        'JSON format:\n'
        '{"summary":["point 1","point 2"],"action_items":["action 1"],'
        '"people_mentioned":["Name1"],"dates_deadlines":["date 1"],'
        '"keywords":["kw1"],"sentiment":"positive|neutral|negative",'
        '"decisions":["decision 1"]}'
    )

    async with aiohttp.ClientSession() as sess:
        async with sess.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Content-Type':  'application/json',
                'Authorization': f'Bearer {GROQ_API_KEY}',
            },
            json={
                'model': 'llama-3.3-70b-versatile',
                'messages': [
                    {
                        'role': 'system',
                        'content': (
                            'You are a professional meeting notes assistant. '
                            'Analyze transcripts (Hindi + English). '
                            'Respond ONLY with valid JSON, no markdown.'
                        ),
                    },
                    {'role': 'user', 'content': user_prompt},
                ],
                'temperature': 0.3,
                'max_completion_tokens': 2048,
                'response_format': {'type': 'json_object'},
            },
            timeout=aiohttp.ClientTimeout(total=60),
        ) as res:
            if res.status != 200:
                err = await res.text()
                raise Exception(f'Groq {res.status}: {err[:200]}')
            raw = (await res.json())['choices'][0]['message']['content']

    m = re.search(r'\{[\s\S]*\}', raw)
    if not m:
        raise Exception('No JSON found in Groq response')

    parsed = json.loads(m.group())
    return {
        'model':            'Groq Llama-3.3-70B',
        'total_segments':   len(segments),
        'total_words':      len(text.split()),
        'summary':          parsed.get('summary', []),
        'action_items':     parsed.get('action_items', []),
        'people_mentioned': parsed.get('people_mentioned', []),
        'dates_deadlines':  parsed.get('dates_deadlines', []),
        'keywords':         parsed.get('keywords', []),
        'sentiment':        parsed.get('sentiment', 'neutral'),
        'decisions':        parsed.get('decisions', []),
        'full_transcript':  text,
    }


def _nltk_notes(text: str, segments: list) -> dict:
    """Fast NLTK-based notes — no GPU, no network required."""

    def _summarise(t: str, n: int = 6) -> list:
        sents = sent_tokenize(t)
        if len(sents) <= n:
            return [s.strip() for s in sents]
        hi_stops = {'और','में','की','के','का','को','है','हैं','यह','वह',
                    'से','पर','एक','जो','तो','भी','नहीं','ने','हो','ये','वो'}
        stops = set(stopwords.words('english')) | hi_stops
        wds   = re.findall(r'[a-zA-Z\u0900-\u097F]+', t.lower())
        freq  = {}
        for w in wds:
            if w not in stops:
                freq[w] = freq.get(w, 0) + 1
        mx   = max(freq.values()) if freq else 1
        freq = {k: v / mx for k, v in freq.items()}
        scores = [
            sum(freq.get(w, 0) for w in re.findall(r'[a-zA-Z\u0900-\u097F]+', s.lower()))
            / (len(s.split()) + 1)
            for s in sents
        ]
        top = sorted(
            sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)[:n]
        )
        return [sents[i].strip() for i in top]

    def _actions(t: str) -> list:
        pats = [
            r'\b(?:will|shall|should|must|need to|going to|have to|make sure)\s+\w+[^.!?]*[.!?]',
            r'\b(?:action|task|follow.?up|todo|deadline|assign)\b[^.!?]*[.!?]',
            r'\b(?:please|kindly)\s+\w+[^.!?]*[.!?]',
            r'\b(?:by|before|until)\s+(?:monday|tuesday|wednesday|thursday|friday|next week|tomorrow)[^.!?]*[.!?]',
            r'\b(?:करेंगे|करना है|होगा|चाहिए|जरूरी है)[^।]*।',
        ]
        sents = sent_tokenize(t)
        seen, out = set(), []
        for s in sents:
            for p in pats:
                if re.search(p, s, re.I) and s not in seen:
                    out.append(s.strip())
                    seen.add(s)
                    break
        return out[:10]

    def _keywords(t: str, n: int = 12) -> list:
        stops = set(stopwords.words('english')) | {
            'और','में','की','के','का','को','है','हैं','यह','वह',
            'से','पर','एक','जो','तो','भी','नहीं','ok','yeah',
            'okay','um','uh','like','just','know','going',
        }
        wds  = re.findall(r'[a-zA-Z\u0900-\u097F]{3,}', t.lower())
        freq = {}
        for w in wds:
            if w not in stops:
                freq[w] = freq.get(w, 0) + 1
        return [w for w, _ in sorted(freq.items(), key=lambda x: -x[1])[:n]]

    def _people(t: str) -> list:
        pats = [
            r'\b([A-Z][a-z]{2,})\s+(?:will|should|needs|must|said|mentioned)',
            r'(?:hi|hello|hey|thanks|thank you)\s+([A-Z][a-z]{2,})',
            r"(?:this is|i am|i'm)\s+([A-Z][a-z]{2,})",
        ]
        SKIP = {
            'Monday','Tuesday','Wednesday','Thursday','Friday',
            'Please','Thank','Sorry','Yes','No','The','This','That',
            'Also','Team','Good','Great','Right','Sure','Okay',
        }
        names = []
        for p in pats:
            names.extend(re.findall(p, t))
        return list(dict.fromkeys(n for n in names if n not in SKIP))[:8]

    def _dates(t: str) -> list:
        pats = [
            r'\b(today|tomorrow|yesterday|next week|this week|next month)\b',
            r'\b(next\s+(?:monday|tuesday|wednesday|thursday|friday))\b',
            r'\b(\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?)\b',
            r'\bby\s+((?:next\s+)?\w+day)\b',
            r'\b(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*)\b',
        ]
        found = []
        for p in pats:
            for m in re.findall(p, t, re.I):
                d = m.strip() if isinstance(m, str) else m[0].strip()
                if d:
                    found.append(d)
        return list(dict.fromkeys(found))[:8]

    return {
        'model':            'NLTK-v7',
        'total_segments':   len(segments),
        'total_words':      len(text.split()),
        'summary':          _summarise(text),
        'action_items':     _actions(text),
        'people_mentioned': _people(text),
        'dates_deadlines':  _dates(text),
        'keywords':         _keywords(text),
        'sentiment':        'neutral',
        'decisions':        [],
        'full_transcript':  text,
    }


# ════════════════════════════════════════════════════════════════
#  SERVER STARTUP  —  FastAPI + ngrok
# ════════════════════════════════════════════════════════════════

print('\n🔑 Configuring ngrok…')
try:
    ngrok.kill()
except Exception:
    pass
conf.get_default().auth_token = NGROK_TOKEN
ngrok.set_auth_token(NGROK_TOKEN)
print('✅ ngrok configured')


def _run_server() -> None:
    uvicorn.run(app, host='0.0.0.0', port=8000, log_level='warning')


print('\n🚀 Starting FastAPI…')
_srv_thread = threading.Thread(target=_run_server, daemon=True)
_srv_thread.start()

print('⏳ Waiting for server…')
_ready = False
for _i in range(30):
    time.sleep(1)
    try:
        conn = _http.HTTPConnection('localhost', 8000, timeout=2)
        conn.request('GET', '/health')
        if conn.getresponse().status == 200:
            _ready = True
            print(f'✅ FastAPI ready in {_i + 1}s')
            break
    except Exception:
        pass

if not _ready:
    print('❌ Server failed to start — re-run this cell')
else:
    print('\n🌐 Opening ngrok tunnel…')
    try:
        _tunnel    = ngrok.connect(8000, 'http')
        PUBLIC_URL = _tunnel.public_url if hasattr(_tunnel, 'public_url') else str(_tunnel)
        WS_URL     = PUBLIC_URL.replace('https://', 'wss://').replace('http://', 'ws://')

        FETCH_EXAMPLE = f'''
// ─────────────────────────────────────────────────────────────
//  Minimal fetch example for a web UI  (paste into browser console
//  or copy into your frontend)
// ─────────────────────────────────────────────────────────────
const BASE = "{PUBLIC_URL}";

async function joinMeeting(meetUrl, title = "My Meeting") {{
  // 1. Start the bot — get a session_id back immediately
  const res  = await fetch(`${{BASE}}/bot/join`, {{
    method:  "POST",
    headers: {{ "Content-Type": "application/json" }},
    body:    JSON.stringify({{ meeting_url: meetUrl, title }}),
  }});
  const {{ session_id, ws_path, message }} = await res.json();
  console.log("Bot starting, session:", session_id, "—", message);

  // 2. Open WebSocket for real-time updates
  const ws = new WebSocket(`{WS_URL}${{ws_path}}`);

  ws.onmessage = ({{ data }}) => {{
    const msg = JSON.parse(data);

    if (msg.type === "status") {{
      console.log("Status:", msg.data.state, "—", msg.data.message);
    }}
    else if (msg.type === "segment") {{
      console.log("Transcript:", msg.data.text);
    }}
    else if (msg.type === "notes") {{
      console.log("Notes:", msg.data);
    }}
    else if (msg.type === "error") {{
      console.error("Bot error:", msg.data.code, "—", msg.data.message);
    }}
  }};

  // Keep-alive ping every 25 s
  const ping = setInterval(() => ws.send(JSON.stringify({{ type: "ping" }})), 25000);
  ws.onclose = () => clearInterval(ping);

  // 3. Stop the bot when done
  async function leaveMeeting() {{
    const r = await fetch(`${{BASE}}/bot/leave`, {{
      method:  "POST",
      headers: {{ "Content-Type": "application/json" }},
      body:    JSON.stringify({{ session_id }}),
    }});
    const result = await r.json();
    console.log("Final transcript:", result.segments);
    console.log("Final notes:",     result.notes);
    ws.close();
  }}

  return {{ session_id, ws, leaveMeeting }};
}}

// Usage:
// const {{ leaveMeeting }} = await joinMeeting("https://meet.google.com/xxx-yyyy-zzz");
// // ... later ...
// await leaveMeeting();
// ─────────────────────────────────────────────────────────────'''

        print(f'\n{"=" * 62}')
        print(f'  ✅  POINTTAKER v8.0 BACKEND IS LIVE!')
        print(f'{"=" * 62}')
        print(f'\n  👉  PASTE THIS URL INTO YOUR WEB UI / CHROME EXTENSION:\n')
        print(f'      {PUBLIC_URL}\n')
        print(f'  Health  :  {PUBLIC_URL}/health')
        print(f'  GPU     :  {PUBLIC_URL}/gpu_status')
        print(f'  Bot debug: {PUBLIC_URL}/bot/debug')
        print(f'\n  Bot endpoints:')
        print(f'    POST {PUBLIC_URL}/bot/join')
        print(f'    POST {PUBLIC_URL}/bot/leave')
        print(f'    GET  {PUBLIC_URL}/bot/status/<session_id>')
        print(f'    WS   {WS_URL}/ws/transcript/<session_id>   ← real-time WebSocket')
        print(f'    GET  {PUBLIC_URL}/bot/stream/<session_id>  ← SSE fallback')
        print(f'    GET  {PUBLIC_URL}/bot/viewer/<session_id>  ← live viewer page')
        print(f'\n  Features:')
        print(f'    ✅ Whisper {WHISPER_SIZE} on {DEVICE.upper()}')
        print(f'    ✅ Groq Llama-3.3-70B AI notes')
        print(f'    {"✅" if _BOT_AVAILABLE else "⚠️ "} Meeting bot (Playwright): {_BOT_AVAILABLE}')
        print(f'    ✅ OpenCV face detection: {face_net is not None}')
        print(f'    ✅ Tesseract OCR: {OCR_AVAILABLE}')
        print(f'    {"✅" if _groq_configured() else "⚠️ "} Groq API key: {"SET" if _groq_configured() else "NOT SET"}')
        print(f'\n{"─" * 62}')
        print(FETCH_EXAMPLE)
        print(f'{"─" * 62}\n')
        print('  🎤  Ready to transcribe meetings!')
        print(f'{"=" * 62}\n')

        # Keep the cell alive
        while True:
            time.sleep(60)

    except Exception as exc:
        print(f'❌ ngrok error: {exc}')
        print('   Verify your NGROK_TOKEN')