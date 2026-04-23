"""
PointTaker Web Backend — FastAPI
Speech-to-text via Groq Whisper API + AI Notes via Groq Llama 3.3 70B
"""

import json
import os
import re
import subprocess
import tempfile
from fastapi import FastAPI, File, UploadFile, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from typing import List, Optional
from dotenv import load_dotenv
import httpx
import logging

load_dotenv()

GROQ_API_KEY  = os.getenv('GROQ_API_KEY', '')
SUPABASE_URL  = os.getenv('SUPABASE_URL', '')
SUPABASE_KEY  = os.getenv('SUPABASE_KEY', '')

MAX_UPLOAD_SIZE = 500 * 1024 * 1024
MIN_AUDIO_SIZE = 1000
GROQ_WHISPER_SIZE_LIMIT = 25 * 1024 * 1024
TRANSCRIBE_TIMEOUT_SEC = 120

logger = logging.getLogger('pointtaker.web.backend')

cors_origins = [o.strip() for o in os.getenv('CORS_ORIGINS', '*').split(',') if o.strip()]

app = FastAPI(title='PointTaker Web API', version='1.0')
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_methods=['*'],
    allow_headers=['*'],
)

# ── Health ────────────────────────────────────────────────────
@app.get('/api/health')
async def health():
    return {
        'status': 'ok',
        'app': 'pointtaker-web-api',
        'version': '1.0',
        'groq': bool(GROQ_API_KEY),
        'supabase': bool(SUPABASE_URL),
        'limits': {
            'max_upload_size_mb': MAX_UPLOAD_SIZE // (1024 * 1024),
            'max_whisper_size_mb': GROQ_WHISPER_SIZE_LIMIT // (1024 * 1024),
        }
    }

# ── Helper: extract auth token ────────────────────────────────
def get_token(request: Request) -> str:
    auth = request.headers.get('Authorization', '')
    if auth.startswith('Bearer '):
        return auth[7:]
    return ''


def infer_suffix(content_type: str) -> str:
    ct = (content_type or '').lower()
    if 'wav' in ct:
        return '.wav'
    if 'mp3' in ct:
        return '.mp3'
    if 'mp4' in ct or 'video' in ct:
        return '.mp4'
    if 'ogg' in ct:
        return '.ogg'
    return '.webm'

# ============================================================
#  TRANSCRIBE — Groq Whisper API
# ============================================================

@app.post('/api/transcribe')
async def transcribe(request: Request, audio: UploadFile = File(...)):
    if not GROQ_API_KEY:
        raise HTTPException(500, 'Groq API key not configured')

    content = await audio.read()
    if len(content) < MIN_AUDIO_SIZE:
        raise HTTPException(400, 'Audio file too small')
    if len(content) > MAX_UPLOAD_SIZE:
        raise HTTPException(413, 'Audio file too large (max 500MB)')

    # Save to temp file
    suffix = infer_suffix(audio.content_type)

    tmp_in = None
    tmp_wav = None

    try:
        # Write uploaded file
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(content)
            tmp_in = f.name

        # Convert to WAV for Whisper (if not already wav)
        tmp_wav = tmp_in.rsplit('.', 1)[0] + '_converted.wav'

        # For video files, extract audio
        if suffix in ('.mp4', '.webm', '.ogg'):
            ret = subprocess.run(
                ['ffmpeg', '-y', '-i', tmp_in, '-vn',
                 '-ar', '16000', '-ac', '1', '-acodec', 'pcm_s16le', tmp_wav],
                capture_output=True, timeout=TRANSCRIBE_TIMEOUT_SEC
            )
        else:
            ret = subprocess.run(
                ['ffmpeg', '-y', '-i', tmp_in,
                 '-ar', '16000', '-ac', '1', '-acodec', 'pcm_s16le', tmp_wav],
                capture_output=True, timeout=TRANSCRIBE_TIMEOUT_SEC
            )

        if ret.returncode != 0 or not os.path.exists(tmp_wav):
            # Try sending original file directly to Groq
            tmp_wav = tmp_in
            tmp_in = None

        # Check file size — Groq limit is 25MB
        file_size = os.path.getsize(tmp_wav)
        if file_size > GROQ_WHISPER_SIZE_LIMIT:
            # Split into chunks and transcribe each
            segments = await transcribe_large_file(tmp_wav)
        else:
            segments = await transcribe_single_file(tmp_wav)

        full_text = ' '.join(s['text'] for s in segments)
        word_count = len(full_text.split())

        return JSONResponse({
            'segments': segments,
            'full_text': full_text,
            'word_count': word_count,
            'status': 'ok',
        })

    except subprocess.TimeoutExpired:
        raise HTTPException(504, 'Audio processing timed out')
    except Exception as e:
        logger.exception('Transcription failed')
        raise HTTPException(500, f'Transcription failed: {str(e)}')
    finally:
        for p in [tmp_in, tmp_wav]:
            try:
                if p and os.path.exists(p): os.unlink(p)
            except: pass


async def transcribe_single_file(file_path: str) -> list:
    """Send a single file to Groq Whisper API."""
    async with httpx.AsyncClient(timeout=120.0) as client:
        with open(file_path, 'rb') as f:
            files = {'file': ('audio.wav', f, 'audio/wav')}
            data = {
                'model': 'whisper-large-v3',
                'response_format': 'verbose_json',
                'language': 'en',
            }
            resp = await client.post(
                'https://api.groq.com/openai/v1/audio/transcriptions',
                headers={'Authorization': f'Bearer {GROQ_API_KEY}'},
                files=files,
                data=data,
            )

    if resp.status_code != 200:
        raise Exception(f'Groq Whisper error {resp.status_code}: {resp.text[:300]}')

    result = resp.json()

    # Parse verbose_json response
    segments = []
    if 'segments' in result:
        for i, seg in enumerate(result['segments']):
            segments.append({
                'segment_id': i,
                'start': round(seg.get('start', 0), 2),
                'end': round(seg.get('end', 0), 2),
                'text': seg.get('text', '').strip(),
                'language': result.get('language', 'en'),
            })
    elif 'text' in result:
        segments.append({
            'segment_id': 0,
            'start': 0,
            'end': 0,
            'text': result['text'].strip(),
            'language': result.get('language', 'en'),
        })

    return segments


async def transcribe_large_file(file_path: str) -> list:
    """Split large file into 10-minute chunks and transcribe each."""
    chunk_dir = tempfile.mkdtemp()
    all_segments = []

    try:
        # Split into 10-minute chunks
        chunk_pattern = os.path.join(chunk_dir, 'chunk_%03d.wav')
        split_ret = subprocess.run([
            'ffmpeg', '-y', '-i', file_path,
            '-f', 'segment', '-segment_time', '600',
            '-ar', '16000', '-ac', '1', '-acodec', 'pcm_s16le',
            chunk_pattern
        ], capture_output=True, timeout=300)

        if split_ret.returncode != 0:
            raise Exception('Failed to split large audio file for transcription')

        # Transcribe each chunk
        chunk_files = sorted([
            os.path.join(chunk_dir, f)
            for f in os.listdir(chunk_dir) if f.endswith('.wav')
        ])

        offset = 0.0
        seg_id = 0
        for chunk_file in chunk_files:
            segs = await transcribe_single_file(chunk_file)
            for seg in segs:
                seg['segment_id'] = seg_id
                seg['start'] = round(seg['start'] + offset, 2)
                seg['end'] = round(seg['end'] + offset, 2)
                all_segments.append(seg)
                seg_id += 1
            # Each chunk is 10 min = 600s
            if segs:
                offset = segs[-1]['end']
            else:
                offset += 600

    finally:
        import shutil
        shutil.rmtree(chunk_dir, ignore_errors=True)

    return all_segments


# ============================================================
#  GENERATE NOTES — Groq Llama 3.3 70B
# ============================================================

class NotesRequest(BaseModel):
    transcript: str
    segments: Optional[List[dict]] = []

@app.post('/api/generate-notes')
async def generate_notes(req: NotesRequest, request: Request):
    if not GROQ_API_KEY:
        raise HTTPException(500, 'Groq API key not configured')

    text = req.transcript.strip()
    if not text:
        raise HTTPException(400, 'Empty transcript')

    # Truncate for API limits
    if len(text) > 60000:
        header = text[:6000]
        tail = text[-52000:]
        text = header + '\n\n[... middle omitted ...]\n\n' + tail

    system_prompt = (
        'You are a professional meeting notes assistant. '
        'Analyze the transcript and respond ONLY with valid JSON, no markdown.'
    )

    user_prompt = f"""Analyze this meeting transcript. Respond with ONLY a JSON object.

TRANSCRIPT:
{text}

JSON format:
{{"summary":["key point 1","key point 2","key point 3"],"action_items":["action 1"],"people_mentioned":["Name1"],"dates_deadlines":["date 1"],"keywords":["kw1","kw2"],"sentiment":"positive|neutral|negative","decisions":["decision 1"]}}"""

    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {GROQ_API_KEY}',
            },
            json={
                'model': 'llama-3.3-70b-versatile',
                'messages': [
                    {'role': 'system', 'content': system_prompt},
                    {'role': 'user', 'content': user_prompt},
                ],
                'temperature': 0.3,
                'max_completion_tokens': 2048,
                'response_format': {'type': 'json_object'},
            },
        )

    if resp.status_code != 200:
        raise HTTPException(500, f'Groq LLM error: {resp.text[:300]}')

    data = resp.json()
    raw = data['choices'][0]['message']['content']

    match = re.search(r'\{[\s\S]*\}', raw)
    if not match:
        raise HTTPException(500, 'Failed to parse AI response')

    try:
        parsed = json.loads(match.group())
    except json.JSONDecodeError as e:
        logger.warning('Failed to parse model JSON output: %s', e)
        raise HTTPException(500, 'Failed to parse AI response as JSON')

    return JSONResponse({
        'summary': parsed.get('summary', []),
        'action_items': parsed.get('action_items', []),
        'people_mentioned': parsed.get('people_mentioned', []),
        'dates_deadlines': parsed.get('dates_deadlines', []),
        'keywords': parsed.get('keywords', []),
        'sentiment': parsed.get('sentiment', 'neutral'),
        'decisions': parsed.get('decisions', []),
    })


if __name__ == '__main__':
    import uvicorn
    uvicorn.run('main:app', host='0.0.0.0', port=8001, reload=True)
