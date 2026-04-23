const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'

async function readErrorMessage(res, fallback) {
  const contentType = (res.headers.get('content-type') || '').toLowerCase()

  try {
    if (contentType.includes('application/json')) {
      const body = await res.json()
      return body?.detail || body?.message || fallback
    }

    const text = await res.text()
    return text || fallback
  } catch {
    return fallback
  }
}

export async function transcribeAudio(file, token) {
  const formData = new FormData()
  formData.append('audio', file)

  const res = await fetch(`${API_BASE}/transcribe`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  })

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Transcription failed'))
  }

  return res.json()
}

export async function generateNotes(transcript, segments, token) {
  const res = await fetch(`${API_BASE}/generate-notes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ transcript, segments }),
  })

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Notes generation failed'))
  }

  return res.json()
}

export async function checkHealth() {
  const res = await fetch(`${API_BASE}/health`)
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Backend health check failed'))
  }
  return res.json()
}
