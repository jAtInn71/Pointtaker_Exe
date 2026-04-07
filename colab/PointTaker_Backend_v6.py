# ============================================================
# POINTTAKER v6.0 BACKEND — Colab GPU + Groq AI Notes
#
# Features:
#  1. faster-whisper large-v3 on GPU for transcription
#  2. Groq API (Llama 3.3 70B) for AI notes — key hidden in backend
#  3. OpenCV face/person detection (auto-downloads model)
#  4. Slide/PPT text extraction via OCR
#  5. All processing on Colab — extension only captures audio
#
# USAGE ON COLAB:
#  1. Set NGROK_TOKEN and GROQ_API_KEY below
#  2. Run: !pip install faster-whisper pyngrok nest_asyncio pytesseract
#  3. Run: !apt-get install -y tesseract-ocr ffmpeg
#  4. Run: !python PointTaker_Backend_v6.py
# ============================================================

import os, subprocess, time, re, json, tempfile, warnings, threading, asyncio
import numpy as np
import http.client as _http
import nest_asyncio
import uvicorn
from concurrent.futures import ThreadPoolExecutor
from fastapi import FastAPI, File, UploadFile, HTTPException, Form, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from typing import List, Optional
import uuid as _uuid
from contextlib import asynccontextmanager
from pyngrok import ngrok, conf

warnings.filterwarnings('ignore')
nest_asyncio.apply()

# ============================================================
#  CONFIGURATION — SET THESE TWO VALUES
# ============================================================
NGROK_TOKEN   = 'YOUR_NGROK_TOKEN_HERE'
GROQ_API_KEY  = 'YOUR_GROQ_API_KEY_HERE'   # Keep secrets in local env only
# ============================================================

# ── Kill port 8000 ────────────────────────────────────────────
def kill_port(port=8000):
    try:
        r = subprocess.run(['lsof', '-t', f'-i:{port}'],
                           capture_output=True, text=True)
        for pid in r.stdout.strip().split():
            if pid: os.kill(int(pid), 9)
        time.sleep(1)
    except Exception:
        pass

kill_port(8000)
print('✅ Port 8000 cleared')

# ── Imports ───────────────────────────────────────────────────
import torch
from faster_whisper import WhisperModel

DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'
print(f'🖥️  Device: {DEVICE.upper()}')

# ============================================================
#  MODEL LOADING
# ============================================================

# ── 1. faster-whisper ─────────────────────────────────────────
WHISPER_SIZE = 'large-v3' if DEVICE == 'cuda' else 'small'
print(f'📥 Loading faster-whisper {WHISPER_SIZE}...')
whisper_model = WhisperModel(
    WHISPER_SIZE,
    device=DEVICE,
    compute_type='float16' if DEVICE == 'cuda' else 'int8',
    cpu_threads=4,
    num_workers=1,
)
print(f'✅ faster-whisper {WHISPER_SIZE} ready')

# ── 2. NLTK (fallback for basic NLP) ─────────────────────────
import nltk
from nltk.tokenize import sent_tokenize
from nltk.corpus import stopwords
nltk.download('punkt',     quiet=True)
nltk.download('stopwords', quiet=True)
nltk.download('punkt_tab', quiet=True)
print('✅ NLTK ready')

# ── 3. OpenCV face detector (auto-download) ──────────────────
face_net = None
FACE_DIR   = '/content/face_model'
FACE_PROTO = f'{FACE_DIR}/deploy.prototxt'
FACE_MODEL = f'{FACE_DIR}/res10_300x300_ssd_iter_140000.caffemodel'

def setup_opencv():
    global face_net
    try:
        import cv2
        os.makedirs(FACE_DIR, exist_ok=True)

        # Auto-download face detection model if not present
        if not os.path.exists(FACE_PROTO):
            print('📥 Downloading OpenCV face detection model...')
            subprocess.run([
                'wget', '-q', '-O', FACE_PROTO,
                'https://raw.githubusercontent.com/opencv/opencv/master/samples/dnn/face_detector/deploy.prototxt'
            ], check=True)
        if not os.path.exists(FACE_MODEL):
            subprocess.run([
                'wget', '-q', '-O', FACE_MODEL,
                'https://github.com/opencv/opencv_3rdparty/raw/dnn_samples_face_detector_20170830/res10_300x300_ssd_iter_140000.caffemodel'
            ], check=True)

        face_net = cv2.dnn.readNetFromCaffe(FACE_PROTO, FACE_MODEL)
        print('✅ OpenCV face detector ready (auto-downloaded)')
    except Exception as e:
        print(f'⚠️  OpenCV face detection skipped: {e}')

setup_opencv()

# ── 4. Tesseract OCR check ───────────────────────────────────
OCR_AVAILABLE = False
try:
    import pytesseract
    # Test if tesseract binary exists
    pytesseract.get_tesseract_version()
    OCR_AVAILABLE = True
    print('✅ Tesseract OCR ready')
except Exception as e:
    print(f'⚠️  Tesseract OCR not available: {e}')
    print('   Run: !apt-get install -y tesseract-ocr')

# GPU memory report
if torch.cuda.is_available():
    alloc = torch.cuda.memory_allocated() / 1024**3
    total = torch.cuda.get_device_properties(0).total_memory / 1024**3
    print(f'🖥️  GPU: {alloc:.1f} / {total:.1f} GB used')

# ============================================================
#  ASYNC TASK QUEUE
# ============================================================
transcription_queue = asyncio.Queue(maxsize=8)
gpu_executor = ThreadPoolExecutor(max_workers=1)
_worker_task = None

async def transcription_worker():
    """Background coroutine: dequeues audio, transcribes one at a time."""
    loop = asyncio.get_event_loop()
    print('🔄 Transcription worker started')
    while True:
        wav_path, future, cleanup = await transcription_queue.get()
        try:
            segments = await asyncio.wait_for(
                loop.run_in_executor(gpu_executor, _transcribe_sync, wav_path),
                timeout=25.0
            )
            if not future.done():
                future.set_result(segments)
        except asyncio.TimeoutError:
            print('   ⚠️  Chunk timed out after 25s')
            if not future.done():
                future.set_result([])
        except Exception as e:
            print(f'   ❌ Worker error: {e}')
            if not future.done():
                future.set_exception(e)
        finally:
            for p in cleanup:
                try:
                    if p and os.path.exists(p): os.unlink(p)
                except Exception: pass
            transcription_queue.task_done()

@asynccontextmanager
async def lifespan(app: FastAPI):
    global _worker_task
    _worker_task = asyncio.create_task(transcription_worker())
    print('✅ Transcription worker task created')
    yield
    if _worker_task:
        _worker_task.cancel()

# ============================================================
#  FASTAPI APP
# ============================================================
app = FastAPI(title='PointTaker API', version='6.0', lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=['*'], allow_methods=['*'], allow_headers=['*'],
)

class NotesRequest(BaseModel):
    transcript_segments: List[dict]
    full_transcript: str

# ── Health ────────────────────────────────────────────────────
@app.get('/')
async def root():
    return {'status': 'ok', 'version': '6.0'}

@app.get('/health')
async def health():
    return {
        'status':  'ok',
        'version': '6.0',
        'model':   f'faster-whisper-{WHISPER_SIZE}',
        'device':  DEVICE,
        'queue':   transcription_queue.qsize(),
        'models': {
            'whisper': WHISPER_SIZE,
            'notes':   'Groq Llama-3.3-70B',
            'opencv':  face_net is not None,
            'ocr':     OCR_AVAILABLE,
        }
    }

@app.get('/gpu_status')
async def gpu_status():
    if not torch.cuda.is_available():
        return {'gpu': 'none'}
    alloc = torch.cuda.memory_allocated() / 1024**3
    total = torch.cuda.get_device_properties(0).total_memory / 1024**3
    return {
        'gpu': 'cuda',
        'allocated_gb': round(alloc, 2),
        'total_gb':     round(total, 2),
        'device': torch.cuda.get_device_name(0),
    }

# ============================================================
#  TRANSCRIBE CHUNK
# ============================================================
@app.post('/transcribe_chunk')
async def transcribe_chunk(audio: UploadFile = File(...)):

    content = await audio.read()
    if len(content) < 1000:
        return JSONResponse({'segments': [], 'status': 'skipped_too_short'})

    print(f'   📦 Chunk: {len(content)/1024:.1f} KB  queue={transcription_queue.qsize()}')

    tmp_in = tmp_wav = None
    try:
        suffix = '.webm'
        ct = audio.content_type or ''
        if 'wav' in ct:   suffix = '.wav'
        elif 'ogg' in ct: suffix = '.ogg'
        elif 'mp4' in ct or 'mp3' in ct: suffix = '.mp4'

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(content)
            tmp_in = f.name

        tmp_wav = tmp_in.rsplit('.', 1)[0] + '_converted.wav'

        # Convert to 16kHz mono WAV via ffmpeg
        with open(tmp_in, 'rb') as f:
            hdr = f.read(4)

        if hdr == b'RIFF':
            ret = subprocess.run(
                ['ffmpeg', '-y', '-i', tmp_in,
                 '-ar', '16000', '-ac', '1', '-acodec', 'pcm_s16le', tmp_wav],
                capture_output=True, timeout=15
            )
        else:
            ret = subprocess.run(
                ['ffmpeg', '-y', '-err_detect', 'ignore_err',
                 '-i', tmp_in, '-ar', '16000', '-ac', '1',
                 '-acodec', 'pcm_s16le', tmp_wav],
                capture_output=True, timeout=15
            )

        if ret.returncode != 0 or not os.path.exists(tmp_wav) \
                or os.path.getsize(tmp_wav) < 1000:
            stderr_msg = ret.stderr.decode('utf-8', errors='replace')[:300] if ret.stderr else 'unknown'
            print(f'   ❌ ffmpeg conversion failed: {stderr_msg}')
            return JSONResponse({'segments': [], 'status': 'conversion_failed'})

        wav_size = os.path.getsize(tmp_wav)
        print(f'   ✅ Converted to WAV: {wav_size/1024:.1f} KB')

        if transcription_queue.full():
            return JSONResponse({'segments': [], 'status': 'busy'})

        loop   = asyncio.get_event_loop()
        future = loop.create_future()
        await transcription_queue.put((tmp_wav, future, [tmp_in] if tmp_in else []))
        tmp_wav = None

        segments = await asyncio.wait_for(asyncio.shield(future), timeout=30.0)

        words = sum(len(s['text'].split()) for s in segments)
        full_text = ' '.join(s['text'] for s in segments)
        print(f'   ✅ {len(segments)} segments | {words} words')

        # Auto-generate notes if we have enough text (>20 words)
        notes = None
        if words > 20 and GROQ_API_KEY and GROQ_API_KEY != 'PASTE_YOUR_GROQ_API_KEY_HERE':
            try:
                notes = await _groq_notes_quick(full_text)
                print(f'   ✅ Instant notes generated')
            except Exception as e:
                print(f'   ⚠️  Quick notes failed: {e}')

        return JSONResponse({
            'segments': segments,
            'full_text': full_text,
            'word_count': words,
            'notes': notes,
            'status': 'ok',
        })

    except asyncio.TimeoutError:
        return JSONResponse({'segments': [], 'status': 'timeout'})
    except Exception as e:
        print(f'   ❌ transcribe error: {e}')
        return JSONResponse({'segments': [], 'status': 'error', 'detail': str(e)})
    finally:
        for p in [tmp_in, tmp_wav]:
            try:
                if p and os.path.exists(p): os.unlink(p)
            except Exception: pass


async def _groq_notes_quick(text: str) -> dict:
    """Quick notes from a single chunk — lightweight summary."""
    import aiohttp

    if len(text) < 30:
        return None

    prompt = f"""Analyze this meeting audio segment. Respond with ONLY JSON.

TEXT: {text[:8000]}

JSON: {{"summary":["point 1","point 2"],"action_items":["action"],"keywords":["kw1","kw2"],"people_mentioned":[],"sentiment":"neutral"}}"""

    async with aiohttp.ClientSession() as session:
        async with session.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {GROQ_API_KEY}',
            },
            json={
                'model': 'llama-3.3-70b-versatile',
                'messages': [
                    {'role': 'system', 'content': 'You are a meeting notes assistant. Respond ONLY with JSON.'},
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
            data = await res.json()
            raw = data['choices'][0]['message']['content']
            match = re.search(r'\{[\s\S]*\}', raw)
            if match:
                return json.loads(match.group())
    return None


def _transcribe_sync(wav_path: str):
    segs_iter, info = whisper_model.transcribe(
        wav_path,
        language=None,
        task='transcribe',
        beam_size=3,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={
            'min_silence_duration_ms': 400,
            'speech_pad_ms': 200,
        },
        condition_on_previous_text=True,
        initial_prompt=(
            'Live meeting transcript in Hindi and English. '
            'Hindi words: है और में की के का हम आप यह वो करेंगे।'
        ),
    )

    results = []
    for i, seg in enumerate(segs_iter):
        if seg.no_speech_prob > 0.55: continue
        text = seg.text.strip()
        if not text: continue

        words = []
        if hasattr(seg, 'words') and seg.words:
            words = [{'text': w.word.strip(), 'start': round(w.start, 2),
                      'end': round(w.end, 2)} for w in seg.words]

        results.append({
            'segment_id': i,
            'start':      round(seg.start, 2),
            'end':        round(seg.end,   2),
            'text':       text,
            'language':   info.language or 'en',
            'words':      words,
        })
    return results


# ============================================================
#  FACE / PERSON DETECTION (OpenCV)
# ============================================================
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

        h, w = img.shape[:2]
        blob = cv2.dnn.blobFromImage(img, 1.0, (300, 300), (104.0, 177.0, 123.0))
        face_net.setInput(blob)
        dets = face_net.forward()

        faces = []
        for i in range(dets.shape[2]):
            conf = float(dets[0, 0, i, 2])
            if conf > 0.5:
                box = dets[0, 0, i, 3:7] * np.array([w, h, w, h])
                faces.append({'confidence': round(conf, 2),
                              'box': box.astype(int).tolist()})

        return JSONResponse({'face_count': len(faces), 'faces': faces})
    except Exception as e:
        return JSONResponse({'face_count': 0, 'faces': [], 'error': str(e)})


# ============================================================
#  SLIDE / PPT OCR EXTRACTION
# ============================================================
@app.post('/extract_slide_text')
async def extract_slide_text(frame: UploadFile = File(...)):
    """Extract text from a slide/screen share frame using OCR."""
    if not OCR_AVAILABLE:
        return JSONResponse({'text': '', 'bullets': [], 'error': 'Tesseract not installed'})

    try:
        import cv2
        import pytesseract

        data = await frame.read()
        arr  = np.frombuffer(data, np.uint8)
        img  = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return JSONResponse({'text': '', 'bullets': []})

        # Preprocess for better OCR: grayscale + threshold
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        # Adaptive threshold for slide-like content
        thresh = cv2.adaptiveThreshold(
            gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv2.THRESH_BINARY, 11, 2
        )

        # OCR with English + Hindi
        text = pytesseract.image_to_string(thresh, lang='eng', config='--psm 6')
        text = text.strip()

        # Convert to bullet points
        bullets = []
        for line in text.split('\n'):
            line = line.strip()
            if len(line) > 3:  # Skip very short lines (noise)
                bullets.append('- ' + line)

        return JSONResponse({
            'text': text,
            'bullets': bullets,
            'char_count': len(text),
        })
    except Exception as e:
        return JSONResponse({'text': '', 'bullets': [], 'error': str(e)})


# ============================================================
#  GENERATE NOTES — Groq API (Llama 3.3 70B)
#  API key is hidden in this backend, NOT exposed to extension
# ============================================================
@app.post('/generate_notes')
async def generate_notes(req: NotesRequest):
    text = req.full_transcript.strip()
    if not text:
        raise HTTPException(status_code=400, detail='Empty transcript')

    # Try Groq API first (best quality)
    if GROQ_API_KEY and GROQ_API_KEY != 'PASTE_YOUR_GROQ_API_KEY_HERE':
        try:
            notes = await _groq_notes(text, req.transcript_segments)
            print(f'   ✅ Notes via Groq → {len(notes.get("action_items", []))} actions')
            return JSONResponse(notes)
        except Exception as e:
            print(f'   ⚠️  Groq failed, falling back to NLTK: {e}')

    # Fallback to NLTK
    notes = _nltk_notes(text, req.transcript_segments)
    print(f'   ✅ Notes via NLTK → {len(notes["action_items"])} actions')
    return JSONResponse(notes)


async def _groq_notes(text: str, segments: list) -> dict:
    """Generate notes using Groq API (Llama 3.3 70B)."""
    import aiohttp

    # Smart truncation for long transcripts
    max_chars = 60000
    if len(text) > max_chars:
        header = text[:int(max_chars * 0.1)]
        tail   = text[-(max_chars - len(header) - 50):]
        text   = header + '\n\n[... middle omitted ...]\n\n' + tail

    system_prompt = (
        'You are a professional meeting notes assistant. '
        'Analyze meeting transcripts (Hindi + English). '
        'Preserve proper nouns and technical terms. '
        'Respond ONLY with valid JSON, no markdown.'
    )

    user_prompt = f"""Analyze this transcript and respond with ONLY a JSON object.
Summary MUST be an array of bullet points.

TRANSCRIPT:
{text}

JSON format:
{{"summary":["point 1","point 2","point 3"],"action_items":["action 1"],"people_mentioned":["Name1"],"dates_deadlines":["date 1"],"keywords":["kw1","kw2"],"sentiment":"positive|neutral|negative","decisions":["decision 1"]}}"""

    async with aiohttp.ClientSession() as session:
        async with session.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {GROQ_API_KEY}',
            },
            json={
                'model': 'llama-3.3-70b-versatile',
                'messages': [
                    {'role': 'system', 'content': system_prompt},
                    {'role': 'user',   'content': user_prompt},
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

            data = await res.json()
            raw  = data['choices'][0]['message']['content']

            match = re.search(r'\{[\s\S]*\}', raw)
            if not match:
                raise Exception('No JSON in Groq response')

            parsed = json.loads(match.group())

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
    """NLTK-based notes generation — fast, no GPU needed."""

    def summarise(t, n=6):
        sents = sent_tokenize(t)
        if len(sents) <= n: return [s.strip() for s in sents]
        hi_stops = {'और','में','की','के','का','को','है','हैं','यह','वह','से',
                    'पर','एक','जो','तो','भी','नहीं','ने','हो','ये','वो'}
        stops = set(stopwords.words('english')) | hi_stops
        words = re.findall(r'[a-zA-Z\u0900-\u097F]+', t.lower())
        freq  = {}
        for w in words:
            if w not in stops: freq[w] = freq.get(w, 0) + 1
        mx   = max(freq.values()) if freq else 1
        freq = {k: v/mx for k, v in freq.items()}
        scores = [
            sum(freq.get(w, 0) for w in re.findall(r'[a-zA-Z\u0900-\u097F]+', s.lower()))
            / (len(s.split()) + 1)
            for s in sents
        ]
        top = sorted(sorted(range(len(scores)),
                     key=lambda i: scores[i], reverse=True)[:n])
        return [sents[i].strip() for i in top]

    def actions(t):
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
                    out.append(s.strip()); seen.add(s); break
        return out[:10]

    def keywords(t, n=12):
        stops = set(stopwords.words('english')) | {
            'और','में','की','के','का','को','है','हैं','यह','वह',
            'से','पर','एक','जो','तो','भी','नहीं','ok','yeah',
            'okay','um','uh','like','just','know','going'
        }
        words = re.findall(r'[a-zA-Z\u0900-\u097F]{3,}', t.lower())
        freq  = {}
        for w in words:
            if w not in stops: freq[w] = freq.get(w, 0) + 1
        return [w for w, _ in sorted(freq.items(), key=lambda x: -x[1])[:n]]

    def people(t):
        pats = [
            r'\b([A-Z][a-z]{2,})\s+(?:will|should|needs|must|said|mentioned)',
            r'(?:hi|hello|hey|thanks|thank you)\s+([A-Z][a-z]{2,})',
            r"(?:this is|i am|i'm)\s+([A-Z][a-z]{2,})",
        ]
        SKIP = {'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday',
                'Please','Thank','Sorry','Yes','No','The','This','That','Also','Team',
                'Good','Great','Right','Sure','Okay'}
        names = []
        for p in pats:
            names.extend(re.findall(p, t))
        return list(dict.fromkeys(n for n in names if n not in SKIP))[:8]

    def dates(t):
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
                if d: found.append(d)
        return list(dict.fromkeys(found))[:8]

    return {
        'model':            'NLTK-v6',
        'total_segments':   len(segments),
        'total_words':      len(text.split()),
        'summary':          summarise(text),
        'action_items':     actions(text),
        'people_mentioned': people(text),
        'dates_deadlines':  dates(text),
        'keywords':         keywords(text),
        'sentiment':        'neutral',
        'decisions':        [],
        'full_transcript':  text,
    }


# ============================================================
#  MEETING BOT — Join Google Meet & Transcribe Live
# ============================================================

# Import meeting bot module
BOT_IMPORT_ERROR = None
try:
    import sys
    from pathlib import Path

    # Support both Colab (/content) and local workspace execution.
    for p in ('/content', os.getcwd()):
        if p not in sys.path:
            sys.path.insert(0, p)

    from meeting_bot import BotSession, start_bot, stop_bot
    BOT_AVAILABLE = True
    print('✅ Meeting bot module loaded')
except Exception as e:
    BOT_AVAILABLE = False
    BOT_IMPORT_ERROR = str(e)
    print(f'⚠️  Meeting bot not available: {BOT_IMPORT_ERROR}')
    print('   Install bot dependencies: pip install playwright && playwright install chromium')

# Active bot sessions
bot_sessions = {}

class BotJoinRequest(BaseModel):
    meeting_url: str
    title: Optional[str] = 'Untitled Meeting'

class BotLeaveRequest(BaseModel):
    session_id: str


def _groq_notes_sync(text, segments):
    """Synchronous wrapper for notes generation (used by bot)."""
    max_chars = 60000
    if len(text) > max_chars:
        header = text[:int(max_chars * 0.1)]
        tail   = text[-(max_chars - len(header) - 50):]
        text   = header + '\n\n[... middle omitted ...]\n\n' + tail

    import requests as _req
    res = _req.post(
        'https://api.groq.com/openai/v1/chat/completions',
        headers={
            'Content-Type': 'application/json',
            'Authorization': f'Bearer {GROQ_API_KEY}',
        },
        json={
            'model': 'llama-3.3-70b-versatile',
            'messages': [
                {'role': 'system', 'content': 'You are a meeting notes assistant. Respond ONLY with valid JSON.'},
                {'role': 'user', 'content': f'Analyze this transcript. Return JSON with: summary (array of bullets), action_items, people_mentioned, keywords, sentiment, decisions.\n\nTRANSCRIPT:\n{text[:30000]}'},
            ],
            'temperature': 0.3,
            'max_completion_tokens': 2048,
            'response_format': {'type': 'json_object'},
        },
        timeout=60,
    )
    if res.status_code == 200:
        data = res.json()
        raw = data['choices'][0]['message']['content']
        match = re.search(r'\{[\s\S]*\}', raw)
        if match:
            return json.loads(match.group())
    return None


@app.post('/bot/join')
async def bot_join(req: BotJoinRequest):
    """Launch a bot that joins Google Meet and starts transcribing."""
    if not BOT_AVAILABLE:
        detail = (
            f'Meeting bot not available: {BOT_IMPORT_ERROR}. '
            'Install bot dependencies: pip install playwright && playwright install chromium'
        )
        raise HTTPException(500, detail)

    # Validate Meet URL
    if 'meet.google.com' not in req.meeting_url:
        raise HTTPException(400, 'Only Google Meet URLs are supported (meet.google.com/...)')

    session_id = str(_uuid.uuid4())[:8]

    # Create bot session with references to our transcription functions
    session = BotSession(
        session_id=session_id,
        meeting_url=req.meeting_url,
        title=req.title,
        transcribe_fn=_transcribe_sync,
        notes_fn=_groq_notes_sync,
    )

    bot_sessions[session_id] = session

    # Start bot in background task
    asyncio.create_task(start_bot(session))

    print(f'🤖 Bot session {session_id} starting for {req.meeting_url}')
    return JSONResponse({
        'session_id': session_id,
        'status':     'joining',
        'message':    'Bot is joining the meeting...',
    })


@app.post('/bot/leave')
async def bot_leave(req: BotLeaveRequest):
    """Stop the bot and return final transcript."""
    session = bot_sessions.get(req.session_id)
    if not session:
        raise HTTPException(404, f'Session {req.session_id} not found')

    result = await stop_bot(session)

    # Keep session for 5 minutes for transcript retrieval
    asyncio.get_event_loop().call_later(300, lambda: bot_sessions.pop(req.session_id, None))

    return JSONResponse({
        'status':    'stopped',
        'session_id': req.session_id,
        'title':      session.title,
        'duration':   session.duration,
        'segments':   session.segments,
        'notes':      session.notes,
        'word_count': session.word_count,
    })


@app.get('/bot/status/{session_id}')
async def bot_status(session_id: str):
    """Get current status of a bot session."""
    session = bot_sessions.get(session_id)
    if not session:
        raise HTTPException(404, f'Session {session_id} not found')
    return JSONResponse(session.to_dict())


@app.get('/bot/sessions')
async def bot_list_sessions():
    """List all active bot sessions."""
    return JSONResponse({
        'sessions': [s.to_dict() for s in bot_sessions.values()]
    })


@app.get('/bot/debug')
async def bot_debug():
    """Diagnostic info for debugging bot issues."""
    info = {'bot_available': BOT_AVAILABLE, 'bot_import_error': BOT_IMPORT_ERROR}

    # Check Xvfb
    try:
        r = subprocess.run(['which', 'Xvfb'], capture_output=True, text=True)
        info['xvfb'] = 'installed' if r.returncode == 0 else 'missing'
    except Exception:
        info['xvfb'] = 'missing'

    # Check PulseAudio
    try:
        r = subprocess.run(['which', 'pulseaudio'], capture_output=True, text=True)
        info['pulseaudio'] = 'installed' if r.returncode == 0 else 'missing'
    except Exception:
        info['pulseaudio'] = 'missing'

    # Check parec
    try:
        r = subprocess.run(['which', 'parec'], capture_output=True, text=True)
        info['parec'] = 'installed' if r.returncode == 0 else 'missing'
    except Exception:
        info['parec'] = 'missing'

    # Check Playwright
    try:
        import playwright
        info['playwright'] = playwright.__version__
    except Exception:
        info['playwright'] = 'not installed'

    # Check Chromium
    try:
        r = subprocess.run(['playwright', 'install', '--dry-run', 'chromium'],
                           capture_output=True, text=True, timeout=5)
        info['chromium'] = 'installed' if 'already installed' in r.stdout.lower() or r.returncode == 0 else 'missing'
    except Exception:
        info['chromium'] = 'unknown'

    # Check debug screenshots
    import glob
    info['screenshots'] = glob.glob('/tmp/bot_step*.png')

    return JSONResponse(info)


@app.websocket('/ws/transcript/{session_id}')
async def websocket_transcript(websocket: WebSocket, session_id: str):
    """WebSocket endpoint for real-time transcript streaming."""
    await websocket.accept()

    session = bot_sessions.get(session_id)
    if not session:
        await websocket.send_json({'type': 'error', 'data': {'message': 'Session not found'}})
        await websocket.close()
        return

    # Register this WebSocket client
    session._ws_clients.add(websocket)
    print(f'  [ws] Client connected to session {session_id}')

    # Send existing segments (catch-up)
    for seg in session.segments:
        await websocket.send_json({'type': 'segment', 'data': seg})
    if session.notes:
        await websocket.send_json({'type': 'notes', 'data': session.notes})

    # Send current status
    await websocket.send_json({'type': 'status', 'data': session.to_dict()})

    try:
        while True:
            # Keep connection alive, listen for client messages
            data = await websocket.receive_text()
            msg = json.loads(data)
            if msg.get('type') == 'ping':
                await websocket.send_json({'type': 'pong'})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        session._ws_clients.discard(websocket)
        print(f'  [ws] Client disconnected from session {session_id}')


# ============================================================
#  START SERVER + NGROK
# ============================================================

print('\n🔑 Configuring ngrok...')
try: ngrok.kill()
except Exception: pass
conf.get_default().auth_token = NGROK_TOKEN
ngrok.set_auth_token(NGROK_TOKEN)
print('✅ ngrok configured')

def run_server():
    uvicorn.run(app, host='0.0.0.0', port=8000, log_level='warning')

print('\n🚀 Starting FastAPI server...')
server_thread = threading.Thread(target=run_server, daemon=True)
server_thread.start()

print('⏳ Waiting for server...')
ready = False
for i in range(30):
    time.sleep(1)
    try:
        conn = _http.HTTPConnection('localhost', 8000, timeout=2)
        conn.request('GET', '/health')
        if conn.getresponse().status == 200:
            ready = True
            print(f'✅ FastAPI ready in {i+1}s')
            break
    except Exception: pass

if not ready:
    print('❌ Server failed — re-run this cell')
else:
    print('\n🌐 Opening ngrok tunnel...')
    try:
        tunnel     = ngrok.connect(8000, 'http')
        public_url = tunnel.public_url if hasattr(tunnel, 'public_url') else str(tunnel)

        print(f'\n{"="*60}')
        print(f'  ✅  POINTTAKER v6.0 BACKEND IS LIVE!')
        print(f'{"="*60}')
        print(f'\n  👉  COPY THIS URL INTO THE CHROME EXTENSION:\n')
        print(f'      {public_url}\n')
        print(f'  Health:  {public_url}/health')
        print(f'  GPU:     {public_url}/gpu_status')
        print(f'\n  Features:')
        print(f'    ✅ Whisper {WHISPER_SIZE} on {DEVICE.upper()}')
        print(f'    ✅ Groq Llama-3.3-70B for AI Notes')
        print(f'    ✅ OpenCV face detection: {face_net is not None}')
        print(f'    ✅ Tesseract OCR: {OCR_AVAILABLE}')
        print(f'    {"✅" if BOT_AVAILABLE else "⚠️ "} Meeting Bot: {BOT_AVAILABLE}')
        groq_status = 'SET' if GROQ_API_KEY != 'PASTE_YOUR_GROQ_API_KEY_HERE' else 'NOT SET'
        print(f'    {"✅" if groq_status == "SET" else "⚠️ "} Groq API key: {groq_status}')
        print(f'\n  Bot endpoints:')
        print(f'    POST {public_url}/bot/join')
        print(f'    POST {public_url}/bot/leave')
        print(f'    WS   {public_url.replace("http","ws")}/ws/transcript/{{session_id}}')
        print(f'\n{"="*60}')
        print('  🎤 Ready to transcribe meetings!')
        print(f'{"="*60}\n')

        # Keep alive
        while True:
            time.sleep(60)
    except Exception as e:
        print(f'❌ ngrok error: {e}')
        print('   Check your NGROK_TOKEN')
