import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { joinMeeting, leaveMeeting, checkColabHealth } from '../lib/botApi'
import useWebSocket from '../hooks/useWebSocket'
import { motion, AnimatePresence } from 'framer-motion'
import Navbar from '../components/Navbar'
import Loader from '../components/Loader'
import {
  Video, Link2, Play, Square, Clock, FileText, CheckSquare,
  Users, Tag, Lightbulb, Wifi, WifiOff, Save, ArrowLeft,
  Settings, AlertCircle, ChevronDown, ChevronUp
} from 'lucide-react'

export default function MeetingBot({ user }) {
  const navigate = useNavigate()

  // Form state
  const [meetUrl, setMeetUrl]       = useState('')
  const [title, setTitle]           = useState('')
  const [colabUrl, setColabUrl]     = useState(() => localStorage.getItem('pt_colab_url') || '')
  const [showSettings, setShowSettings] = useState(false)

  // Bot state
  const [phase, setPhase]           = useState('idle') // idle | joining | live | saving
  const [sessionId, setSessionId]   = useState(null)
  const [error, setError]           = useState(null)
  const [colabOk, setColabOk]       = useState(null)
  const [timer, setTimer]           = useState(0)
  const timerRef                    = useRef(null)

  // WebSocket data
  const { segments, notes, status, isConnected, error: wsError, reset: resetWs } = useWebSocket(
    phase === 'live' ? colabUrl : null,
    sessionId
  )

  // Transcript scroll
  const transcriptRef = useRef(null)

  // Auto-scroll transcript
  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight
    }
  }, [segments])

  // Timer
  useEffect(() => {
    if (phase === 'live') {
      timerRef.current = setInterval(() => setTimer(t => t + 1), 1000)
    } else {
      clearInterval(timerRef.current)
    }
    return () => clearInterval(timerRef.current)
  }, [phase])

  // Save colab URL
  useEffect(() => {
    if (colabUrl) localStorage.setItem('pt_colab_url', colabUrl)
  }, [colabUrl])

  // Check colab health when URL changes
  useEffect(() => {
    if (!colabUrl) { setColabOk(null); return }
    checkColabHealth(colabUrl).then(r => setColabOk(r.ok))
  }, [colabUrl])

  const formatTime = (s) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${sec.toString().padStart(2, '0')}`
  }

  // ── Join Meeting ───────────────────────────────────────────
  const handleJoin = async () => {
    if (!meetUrl.trim()) { setError('Paste a Google Meet link'); return }
    if (!colabUrl.trim()) { setError('Set your Colab backend URL first'); return }
    if (!meetUrl.includes('meet.google.com')) { setError('Only Google Meet links are supported'); return }

    setError(null)
    setPhase('joining')
    setTimer(0)

    try {
      const result = await joinMeeting(colabUrl, meetUrl, title || 'Meeting')
      setSessionId(result.session_id)
      setPhase('live')
    } catch (e) {
      setError(e.message)
      setPhase('idle')
    }
  }

  // ── Leave & Save ───────────────────────────────────────────
  const handleLeave = async () => {
    if (!sessionId) return

    setPhase('saving')
    try {
      const result = await leaveMeeting(colabUrl, sessionId)

      // Save to Supabase
      const { data, error: dbErr } = await supabase.from('meetings').insert({
        user_id:    user.id,
        title:      title || 'Meeting Bot Recording',
        duration:   timer,
        transcript: result.segments || segments,
        notes:      result.notes || notes,
        word_count: result.word_count || segments.reduce((n, s) => n + (s.text || '').split(' ').length, 0),
        status:     'completed',
      }).select().single()

      if (dbErr) throw dbErr

      // Navigate to meeting detail
      navigate(`/meeting/${data.id}`)
    } catch (e) {
      setError('Failed to save: ' + e.message)
      setPhase('live')
    }
  }

  // ── Render ─────────────────────────────────────────────────
  if (phase === 'joining') {
    return <Loader text="Bot is joining the meeting..." />
  }

  if (phase === 'saving') {
    return <Loader text="Saving transcript and notes..." />
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={user} />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">

        {/* ── Header ──────────────────────────────────────── */}
        <div className="flex items-center gap-4 mb-8">
          <button
            onClick={() => navigate('/dashboard')}
            className="p-2 rounded-lg hover:bg-slate-200 transition-colors"
          >
            <ArrowLeft size={20} className="text-slate-600" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-3">
              <Video size={28} className="text-blue-600" />
              Meeting Bot
            </h1>
            <p className="text-slate-500 text-sm mt-1">
              Paste a Google Meet link — bot joins and transcribes everyone live
            </p>
          </div>
        </div>

        {/* ── Error Banner ────────────────────────────────── */}
        <AnimatePresence>
          {(error || wsError) && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-3"
            >
              <AlertCircle size={20} className="text-red-500 flex-shrink-0" />
              <p className="text-red-700 text-sm">{error || wsError}</p>
              <button
                onClick={() => setError(null)}
                className="ml-auto text-red-400 hover:text-red-600"
              >
                x
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── IDLE STATE: Setup Form ──────────────────────── */}
        {phase === 'idle' && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-2xl mx-auto"
          >
            {/* Settings toggle */}
            <button
              onClick={() => setShowSettings(!showSettings)}
              className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-700 mb-4 transition-colors"
            >
              <Settings size={16} />
              Colab Backend Settings
              {showSettings ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            <AnimatePresence>
              {showSettings && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden mb-6"
                >
                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      Colab Backend URL (ngrok)
                    </label>
                    <div className="flex gap-3">
                      <input
                        type="text"
                        value={colabUrl}
                        onChange={e => setColabUrl(e.target.value)}
                        placeholder="https://xxxx-xx.ngrok-free.app"
                        className="flex-1 px-4 py-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                      />
                      <div className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium ${
                        colabOk === true ? 'bg-green-50 text-green-700' :
                        colabOk === false ? 'bg-red-50 text-red-700' :
                        'bg-slate-100 text-slate-500'
                      }`}>
                        {colabOk === true ? <Wifi size={16} /> : colabOk === false ? <WifiOff size={16} /> : null}
                        {colabOk === true ? 'Connected' : colabOk === false ? 'Offline' : 'Not set'}
                      </div>
                    </div>
                    <p className="text-xs text-slate-400 mt-2">
                      Run PointTaker_Backend_v6.py on Google Colab to get this URL
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Main form card */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8">
              <div className="text-center mb-8">
                <div className="w-16 h-16 rounded-2xl bg-blue-50 flex items-center justify-center mx-auto mb-4">
                  <Video size={32} className="text-blue-600" />
                </div>
                <h2 className="text-xl font-bold text-slate-800">Join a Meeting</h2>
                <p className="text-slate-500 text-sm mt-1">
                  The bot will join as "PointTaker Bot" and transcribe everyone
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    <Link2 size={14} className="inline mr-1" />
                    Google Meet Link
                  </label>
                  <input
                    type="text"
                    value={meetUrl}
                    onChange={e => setMeetUrl(e.target.value)}
                    placeholder="https://meet.google.com/abc-defg-hij"
                    className="w-full px-4 py-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Meeting Title (optional)
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    placeholder="Sprint Planning, Design Review..."
                    className="w-full px-4 py-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                  />
                </div>

                <button
                  onClick={handleJoin}
                  disabled={!colabOk}
                  className="w-full mt-4 flex items-center justify-center gap-3 px-6 py-4 bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-all font-semibold text-base shadow-sm"
                >
                  <Play size={20} />
                  Join Meeting
                </button>

                {!colabOk && colabUrl && (
                  <p className="text-center text-sm text-amber-600 mt-2">
                    Colab backend is not reachable. Make sure it's running.
                  </p>
                )}
                {!colabUrl && (
                  <p className="text-center text-sm text-amber-600 mt-2">
                    Set your Colab backend URL in Settings above
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {/* ── LIVE STATE: Transcript + Notes ──────────────── */}
        {phase === 'live' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            {/* Status bar */}
            <div className="flex items-center justify-between mb-6 bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-4">
                {/* Recording indicator */}
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                  </span>
                  <span className="text-sm font-semibold text-red-600">LIVE</span>
                </div>

                {/* Timer */}
                <div className="flex items-center gap-2 text-slate-600">
                  <Clock size={16} />
                  <span className="font-mono text-sm">{formatTime(timer)}</span>
                </div>

                {/* Segment count */}
                <div className="flex items-center gap-2 text-slate-500 text-sm">
                  <FileText size={14} />
                  {segments.length} segments
                </div>

                {/* WebSocket status */}
                <div className={`flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-full ${
                  isConnected ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'
                }`}>
                  {isConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
                  {isConnected ? 'Connected' : 'Reconnecting...'}
                </div>
              </div>

              {/* Leave button */}
              <button
                onClick={handleLeave}
                className="flex items-center gap-2 px-5 py-2.5 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-all font-medium text-sm shadow-sm"
              >
                <Square size={14} />
                Leave & Save
              </button>
            </div>

            {/* Content grid */}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">

              {/* Transcript Panel — 3 cols */}
              <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
                  <FileText size={18} className="text-blue-600" />
                  <h3 className="font-semibold text-slate-800">Live Transcript</h3>
                  <span className="ml-auto text-xs text-slate-400">
                    {segments.reduce((n, s) => n + (s.text || '').split(' ').length, 0)} words
                  </span>
                </div>

                <div
                  ref={transcriptRef}
                  className="p-5 space-y-3 max-h-[60vh] overflow-y-auto"
                >
                  {segments.length === 0 ? (
                    <div className="text-center py-16 text-slate-400">
                      <FileText size={40} className="mx-auto mb-3 opacity-40" />
                      <p className="text-sm">Waiting for speech...</p>
                      <p className="text-xs mt-1">Transcript will appear here as people speak</p>
                    </div>
                  ) : (
                    segments.map((seg, i) => (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        className="flex gap-3"
                      >
                        <span className="text-xs text-slate-400 font-mono mt-1 flex-shrink-0 w-12">
                          {seg.start ? `${Math.floor(seg.start / 60)}:${Math.floor(seg.start % 60).toString().padStart(2, '0')}` : '--:--'}
                        </span>
                        <div>
                          <span className="text-xs font-medium text-blue-600 block mb-0.5">
                            {seg.speaker || 'Speaker'}
                          </span>
                          <p className="text-sm text-slate-700 leading-relaxed">{seg.text}</p>
                        </div>
                      </motion.div>
                    ))
                  )}
                </div>
              </div>

              {/* Notes Panel — 2 cols */}
              <div className="lg:col-span-2 space-y-4">

                {/* Summary */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                  <h4 className="font-semibold text-slate-800 flex items-center gap-2 mb-3">
                    <Lightbulb size={16} className="text-amber-500" />
                    Summary
                  </h4>
                  {notes?.summary ? (
                    <ul className="space-y-1.5">
                      {(Array.isArray(notes.summary) ? notes.summary : [notes.summary]).map((s, i) => (
                        <li key={i} className="text-sm text-slate-600 flex gap-2">
                          <span className="text-blue-400 mt-0.5">-</span>
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-slate-400">Notes will appear after enough speech...</p>
                  )}
                </div>

                {/* Action Items */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                  <h4 className="font-semibold text-slate-800 flex items-center gap-2 mb-3">
                    <CheckSquare size={16} className="text-green-500" />
                    Action Items
                  </h4>
                  {notes?.action_items?.length > 0 ? (
                    <ul className="space-y-2">
                      {notes.action_items.map((a, i) => (
                        <li key={i} className="text-sm text-slate-600 flex gap-2 items-start">
                          <span className="w-5 h-5 rounded border border-green-300 flex-shrink-0 mt-0.5 flex items-center justify-center">
                            <CheckSquare size={12} className="text-green-500" />
                          </span>
                          <span>{a}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-slate-400">No action items yet</p>
                  )}
                </div>

                {/* People */}
                {notes?.people_mentioned?.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                    <h4 className="font-semibold text-slate-800 flex items-center gap-2 mb-3">
                      <Users size={16} className="text-purple-500" />
                      People
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {notes.people_mentioned.map((p, i) => (
                        <span key={i} className="px-3 py-1 bg-purple-50 text-purple-700 rounded-full text-xs font-medium">
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Keywords */}
                {notes?.keywords?.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                    <h4 className="font-semibold text-slate-800 flex items-center gap-2 mb-3">
                      <Tag size={16} className="text-blue-500" />
                      Keywords
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {notes.keywords.map((k, i) => (
                        <span key={i} className="px-3 py-1 bg-blue-50 text-blue-700 rounded-full text-xs font-medium">
                          {k}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Decisions */}
                {notes?.decisions?.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                    <h4 className="font-semibold text-slate-800 flex items-center gap-2 mb-3">
                      <Lightbulb size={16} className="text-amber-500" />
                      Decisions
                    </h4>
                    <ul className="space-y-1.5">
                      {notes.decisions.map((d, i) => (
                        <li key={i} className="text-sm text-slate-600 flex gap-2">
                          <span className="text-amber-400 mt-0.5">-</span>
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

            </div>
          </motion.div>
        )}

      </div>
    </div>
  )
}
