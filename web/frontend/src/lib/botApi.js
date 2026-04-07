/**
 * Bot API helpers — talk to Colab backend bot endpoints.
 *
 * ngrok-skip-browser-warning header bypasses the free-tier interstitial page.
 */

const NGROK_HEADERS = {
  'ngrok-skip-browser-warning': 'true',
}

async function readErrorMessage(res, fallback) {
  const contentType = (res.headers.get('content-type') || '').toLowerCase()

  try {
    if (contentType.includes('application/json')) {
      const body = await res.json()
      return body?.detail || body?.message || fallback
    }

    const text = await res.text()
    if (!text) return fallback

    try {
      const parsed = JSON.parse(text)
      return parsed?.detail || parsed?.message || text
    } catch {
      return text
    }
  } catch {
    return fallback
  }
}

export async function joinMeeting(colabUrl, meetingUrl, title) {
  const url = colabUrl.replace(/\/+$/, '') + '/bot/join'

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...NGROK_HEADERS },
    body: JSON.stringify({
      meeting_url: meetingUrl,
      title: title || 'Untitled Meeting',
    }),
  })

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Failed to join meeting'))
  }

  return res.json()
}

export async function leaveMeeting(colabUrl, sessionId) {
  const url = colabUrl.replace(/\/+$/, '') + '/bot/leave'

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...NGROK_HEADERS },
    body: JSON.stringify({ session_id: sessionId }),
  })

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Failed to leave meeting'))
  }

  return res.json()
}

export async function getBotStatus(colabUrl, sessionId) {
  const url = colabUrl.replace(/\/+$/, '') + `/bot/status/${sessionId}`

  const res = await fetch(url, { headers: NGROK_HEADERS })
  if (!res.ok) throw new Error('Failed to get bot status')

  return res.json()
}

export async function checkColabHealth(colabUrl) {
  try {
    const url = colabUrl.replace(/\/+$/, '') + '/health'
    const res = await fetch(url, { headers: NGROK_HEADERS, signal: AbortSignal.timeout(5000) })
    if (!res.ok) return { ok: false }
    const data = await res.json()
    return { ok: true, ...data }
  } catch {
    return { ok: false }
  }
}
