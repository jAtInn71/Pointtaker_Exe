import { useState, useEffect, useRef, useCallback } from 'react'

const NGROK_HEADERS = { 'ngrok-skip-browser-warning': 'true' }

/**
 * Custom hook for real-time transcript from Colab bot.
 *
 * Strategy: Try WebSocket first. If it fails (ngrok blocks WS on free tier),
 * fall back to HTTP polling every 3 seconds via /bot/status/{sessionId}.
 */
export default function useWebSocket(colabUrl, sessionId) {
  const [segments, setSegments]       = useState([])
  const [notes, setNotes]             = useState(null)
  const [status, setStatus]           = useState(null)
  const [isConnected, setIsConnected] = useState(false)
  const [error, setError]             = useState(null)

  const wsRef       = useRef(null)
  const pollRef     = useRef(null)
  const lastSegRef  = useRef(0)   // track last seen segment count for polling
  const modeRef     = useRef('ws') // 'ws' or 'poll'

  // ── Polling fallback ─────────────────────────────────────
  const startPolling = useCallback(() => {
    if (pollRef.current) return
    modeRef.current = 'poll'
    setIsConnected(true)

    pollRef.current = setInterval(async () => {
      if (!colabUrl || !sessionId) return
      try {
        const url = colabUrl.replace(/\/+$/, '') + `/bot/status/${sessionId}`
        const res = await fetch(url, { headers: NGROK_HEADERS })
        if (!res.ok) return

        const data = await res.json()

        // Update status
        if (data.state) {
          setStatus({ state: data.state, message: data.state === 'recording' ? 'Recording...' : data.state })
        }

        // Update segments if new ones arrived
        if (data.segments && data.segments.length > lastSegRef.current) {
          const newSegs = data.segments.slice(lastSegRef.current)
          setSegments(prev => [...prev, ...newSegs])
          lastSegRef.current = data.segments.length
        }

        // Update notes
        if (data.notes) {
          setNotes(data.notes)
        }

        // Stop polling if bot stopped
        if (data.state === 'stopped' || data.state === 'error') {
          clearInterval(pollRef.current)
          pollRef.current = null
        }
      } catch {
        // Ignore fetch errors during polling
      }
    }, 3000)
  }, [colabUrl, sessionId])

  // ── WebSocket connection ─────────────────────────────────
  const connect = useCallback(() => {
    if (!colabUrl || !sessionId) return

    const wsBase = colabUrl.replace(/\/+$/, '').replace(/^http/, 'ws')
    const wsUrl = `${wsBase}/ws/transcript/${sessionId}`

    try {
      const ws = new WebSocket(wsUrl)
      wsRef.current = ws

      // If WS doesn't connect in 5s, fall back to polling
      const wsTimeout = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          ws.close()
          console.log('WebSocket timeout, falling back to polling')
          startPolling()
        }
      }, 5000)

      ws.onopen = () => {
        clearTimeout(wsTimeout)
        modeRef.current = 'ws'
        setIsConnected(true)
        setError(null)
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data)
          if (msg.type === 'segment') {
            setSegments(prev => [...prev, msg.data])
          } else if (msg.type === 'notes') {
            setNotes(msg.data)
          } else if (msg.type === 'status') {
            setStatus(msg.data)
          } else if (msg.type === 'error') {
            setError(msg.data?.message || 'Unknown error')
          }
        } catch {
          // ignore parse errors
        }
      }

      ws.onclose = () => {
        clearTimeout(wsTimeout)
        setIsConnected(false)
        // Fall back to polling instead of retrying WS
        if (modeRef.current === 'ws') {
          console.log('WebSocket closed, switching to polling')
          startPolling()
        }
      }

      ws.onerror = () => {
        clearTimeout(wsTimeout)
        // Don't show error — just switch to polling silently
        console.log('WebSocket error, switching to polling')
        startPolling()
      }
    } catch {
      // WS not supported or blocked — use polling
      startPolling()
    }
  }, [colabUrl, sessionId, startPolling])

  // ── Lifecycle ────────────────────────────────────────────
  useEffect(() => {
    if (colabUrl && sessionId) {
      connect()
    }

    return () => {
      clearInterval(pollRef.current)
      pollRef.current = null
      if (wsRef.current) {
        wsRef.current.close()
      }
    }
  }, [colabUrl, sessionId, connect])

  const reset = useCallback(() => {
    setSegments([])
    setNotes(null)
    setStatus(null)
    setError(null)
    lastSegRef.current = 0
  }, [])

  return { segments, notes, status, isConnected, error, reset }
}
