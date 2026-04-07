const API_BASE = '/api'

export async function transcribeAudio(file, token) {
  const formData = new FormData()
  formData.append('audio', file)

  const res = await fetch(`${API_BASE}/transcribe`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(err || 'Transcription failed')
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
    const err = await res.text()
    throw new Error(err || 'Notes generation failed')
  }

  return res.json()
}

export async function checkHealth() {
  const res = await fetch(`${API_BASE}/health`)
  return res.json()
}
