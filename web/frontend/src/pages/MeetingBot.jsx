import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { joinMeeting, leaveMeeting, checkColabHealth } from '../lib/botApi'
import useWebSocket from '../hooks/useWebSocket'
import { motion, AnimatePresence } from 'framer-motion'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import Loader from '../components/Loader'
import {
  Video, Link2, Play, Square, Clock, FileText,
  CheckSquare, Users, Tag, Lightbulb, Wifi, WifiOff,
  ArrowLeft, Settings, AlertCircle, ChevronDown, ChevronUp,
} from 'lucide-react'

export default function MeetingBot({ user }) {
  const navigate = useNavigate()
  const [meetUrl, setMeetUrl] = useState('')
  const [title, setTitle] = useState('')
  const [colabUrl, setColabUrl] = useState(() => localStorage.getItem('pt_colab_url') || '')
  const [showSettings, setShowSettings] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [sessionId, setSessionId] = useState(null)
  const [error, setError] = useState(null)
  const [colabOk, setColabOk] = useState(null)
  const [timer, setTimer] = useState(0)
  const timerRef = useRef(null)

  const { segments, notes, status, isConnected, error: wsError, reset: resetWs } =
    useWebSocket(phase === 'live' ? colabUrl : null, sessionId)

  const transcriptRef = useRef(null)

  useEffect(() => {
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight
  }, [segments])

  useEffect(() => {
    if (phase === 'live') timerRef.current = setInterval(() => setTimer(t => t + 1), 1000)
    else clearInterval(timerRef.current)
    return () => clearInterval(timerRef.current)
  }, [phase])

  useEffect(() => { if (colabUrl) localStorage.setItem('pt_colab_url', colabUrl) }, [colabUrl])
  useEffect(() => {
    if (!colabUrl) { setColabOk(null); return }
    checkColabHealth(colabUrl).then(r => setColabOk(r.ok))
  }, [colabUrl])

  const formatTime = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

  const handleJoin = async () => {
    if (!meetUrl.trim()) { setError('Paste a Google Meet link'); return }
    if (!colabUrl.trim()) { setError('Set your Colab backend URL in Settings'); return }
    if (!meetUrl.includes('meet.google.com')) { setError('Only Google Meet links are supported'); return }
    setError(null); setPhase('joining'); setTimer(0); resetWs()
    try {
      const result = await joinMeeting(colabUrl, meetUrl, title || 'Meeting')
      setSessionId(result.session_id); setPhase('live')
    } catch (e) { setError(e.message); setPhase('idle') }
  }

  const handleLeave = async () => {
    if (!sessionId) return
    setPhase('saving')
    try {
      const result = await leaveMeeting(colabUrl, sessionId)
      const { data, error: dbErr } = await supabase.from('meetings').insert({
        user_id: user.id, title: title || 'Meeting Bot Recording',
        duration: timer, transcript: result.segments || segments,
        notes: result.notes || notes,
        word_count: result.word_count || segments.reduce((n, s) => n + (s.text || '').split(' ').length, 0),
        status: 'completed',
      }).select().single()
      if (dbErr) throw dbErr
      navigate(`/meeting/${data.id}`)
    } catch (e) { setError(`Failed to save: ${e.message}`); setPhase('live') }
  }

  if (phase === 'joining') return <Loader text="Bot is joining the meeting…" />
  if (phase === 'saving')  return <Loader text="Saving transcript and notes…" />

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar user={user} />

      <main style={{ flex: 1, maxWidth: 1100, margin: '0 auto', width: '100%', padding: '32px 24px' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 28 }}>
          <button onClick={() => navigate('/dashboard')}
            style={{
              width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'var(--surface-card)', border: '1px solid var(--pt-slate-200)',
              borderRadius: 10, cursor: 'pointer', color: 'var(--pt-slate-500)', transition: 'all 0.15s',
            }}
            onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--pt-amber-300)'}
            onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--pt-slate-200)'}
          >
            <ArrowLeft size={16} />
          </button>
          <div>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, color: 'var(--pt-slate-900)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <Video size={22} style={{ color: 'var(--pt-amber-500)' }} /> Live Meeting Bot
            </h1>
            <p style={{ fontSize: 13, color: 'var(--pt-slate-400)', marginTop: 2 }}>
              Real-time Google Meet transcription with live AI notes
            </p>
          </div>
        </div>

        {/* Error */}
        <AnimatePresence>
          {(error || wsError) && (
            <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20,
                background: 'var(--pt-rose-50)', border: '1px solid var(--pt-rose-100)',
                borderRadius: 'var(--radius-md)', padding: '12px 16px',
              }}>
              <AlertCircle size={16} style={{ color: 'var(--pt-rose-600)', flexShrink: 0 }} />
              <p style={{ fontSize: 13, color: 'var(--pt-rose-700)', flex: 1 }}>{error || wsError}</p>
              <button onClick={() => setError(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, color: 'var(--pt-slate-400)' }}>×</button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Idle state ── */}
        {phase === 'idle' && (
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
            style={{ maxWidth: 600, margin: '0 auto' }}>

            {/* Settings toggle */}
            <button onClick={() => setShowSettings(!showSettings)}
              style={{
                display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none',
                cursor: 'pointer', fontSize: 13, color: 'var(--pt-slate-400)', marginBottom: 12, transition: 'color 0.15s',
              }}
              onMouseEnter={e => e.currentTarget.style.color = 'var(--pt-slate-700)'}
              onMouseLeave={e => e.currentTarget.style.color = 'var(--pt-slate-400)'}
            >
              <Settings size={14} /> Colab Backend Settings
              {showSettings ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>

            <AnimatePresence>
              {showSettings && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                  style={{ overflow: 'hidden', marginBottom: 16 }}>
                  <div className="pt-card" style={{ padding: '18px 22px' }}>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 8 }}>
                      Colab Backend URL
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Link2 size={14} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--pt-slate-400)' }} />
                      <input type="url" value={colabUrl} onChange={e => setColabUrl(e.target.value)}
                        placeholder="https://xxxx.ngrok.io" className="pt-input" style={{ paddingLeft: 40 }} />
                    </div>
                    {colabUrl && (
                      <p style={{ fontSize: 12, marginTop: 8, color: colabOk ? 'var(--pt-emerald-700)' : 'var(--pt-rose-600)' }}>
                        {colabOk === null ? 'Checking…' : colabOk ? '✓ Backend reachable' : '✗ Backend not reachable'}
                      </p>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="pt-card" style={{ padding: '28px 30px' }}>
              {/* Hero image */}
              <div style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden', marginBottom: 24, height: 130, position: 'relative' }}>
                <img
                  src="https://images.unsplash.com/photo-1609234656388-0ff363383899?w=600&q=70&auto=format&fit=crop"
                  alt="Video call"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(135deg, rgba(12,17,23,0.6) 0%, rgba(12,17,23,0.1) 100%)' }} />
                <div style={{ position: 'absolute', bottom: 14, left: 18 }}>
                  <p style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, color: '#fff' }}>Live Bot Ready</p>
                  <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>Supports Google Meet</p>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 8 }}>
                    Meeting Title
                  </label>
                  <input type="text" value={title} onChange={e => setTitle(e.target.value)}
                    placeholder="e.g. Sprint Planning, Client Call…" className="pt-input" />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 8 }}>
                    Google Meet Link
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Video size={14} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--pt-slate-400)' }} />
                    <input type="url" value={meetUrl} onChange={e => setMeetUrl(e.target.value)}
                      placeholder="https://meet.google.com/xxx-xxxx-xxx" className="pt-input" style={{ paddingLeft: 40 }} />
                  </div>
                </div>

                <button onClick={handleJoin} disabled={!colabOk || !meetUrl.trim()} className="pt-btn-primary" style={{ width: '100%', fontSize: 14 }}>
                  <Play size={16} /> Join Meeting
                </button>

                {!colabUrl && (
                  <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--pt-amber-600)' }}>
                    ↑ Set your Colab backend URL in Settings above
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {/* ── Live state ── */}
        {phase === 'live' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {/* Live bar */}
            <div className="pt-card" style={{ padding: '14px 20px', marginBottom: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '4px 12px', background: 'var(--pt-rose-50)', border: '1px solid var(--pt-rose-100)', borderRadius: 'var(--radius-full)' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--pt-rose-600)', animation: 'pulse-dot 1.2s ease infinite' }} />
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--pt-rose-600)', letterSpacing: '0.06em' }}>LIVE</span>
                </div>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, color: 'var(--pt-slate-500)', fontFamily: 'var(--font-mono)' }}>
                  <Clock size={13} /> {formatTime(timer)}
                </span>
                <span style={{ fontSize: 12, color: 'var(--pt-slate-400)' }}>{segments.length} segments</span>
                <span style={{
                  padding: '3px 10px', borderRadius: 'var(--radius-full)',
                  background: isConnected ? 'var(--pt-emerald-100)' : 'var(--pt-rose-50)',
                  fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5,
                  color: isConnected ? 'var(--pt-emerald-700)' : 'var(--pt-rose-600)',
                }}>
                  {isConnected ? <Wifi size={11} /> : <WifiOff size={11} />}
                  {isConnected ? 'Connected' : 'Reconnecting…'}
                </span>
              </div>

              <button onClick={handleLeave}
                style={{
                  display: 'flex', alignItems: 'center', gap: 7, padding: '9px 20px',
                  background: 'var(--pt-rose-600)', color: '#fff', border: 'none',
                  borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 13, fontWeight: 600,
                  transition: 'background 0.15s',
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#b83232'}
                onMouseLeave={e => e.currentTarget.style.background = 'var(--pt-rose-600)'}
              >
                <Square size={13} /> Leave & Save
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', gap: 20 }}>
              {/* Transcript */}
              <div className="pt-card" style={{ overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px', borderBottom: '1px solid var(--pt-slate-100)' }}>
                  <FileText size={15} style={{ color: 'var(--pt-amber-500)' }} />
                  <p style={{ fontWeight: 600, fontSize: 14, color: 'var(--pt-slate-800)' }}>Live Transcript</p>
                  <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--pt-slate-400)' }}>
                    {segments.reduce((n, s) => n + (s.text || '').split(' ').length, 0)} words
                  </span>
                </div>
                <div ref={transcriptRef} className="pt-scroll" style={{ maxHeight: '60vh', overflowY: 'auto', padding: '16px 18px' }}>
                  {segments.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--pt-slate-400)', fontSize: 13 }}>
                      <FileText size={32} style={{ margin: '0 auto 12px', opacity: 0.3 }} />
                      Waiting for speech…
                    </div>
                  ) : segments.map((seg, i) => (
                    <motion.div key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                      style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--pt-amber-500)', flexShrink: 0, paddingTop: 2 }}>
                        {seg.start ? `${Math.floor(seg.start/60)}:${Math.floor(seg.start%60).toString().padStart(2,'0')}` : '--:--'}
                      </span>
                      <div>
                        {seg.speaker && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--pt-slate-500)', display: 'block', marginBottom: 2 }}>{seg.speaker}</span>}
                        <p style={{ fontSize: 14, color: 'var(--pt-slate-700)', lineHeight: 1.6 }}>{seg.text}</p>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </div>

              {/* Notes sidebar */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {[
                  { icon: Lightbulb, label: 'Summary', key: 'summary', color: 'var(--pt-amber-500)', render: (items) => items.map((s, i) => <p key={i} style={{ fontSize: 12, color: 'var(--pt-slate-600)', lineHeight: 1.6, paddingLeft: 10, borderLeft: '2px solid var(--pt-amber-200)', marginBottom: 8 }}>{s}</p>) },
                  { icon: CheckSquare, label: 'Action Items', key: 'action_items', color: 'var(--pt-emerald-600)', render: (items) => items.map((a, i) => <p key={i} style={{ fontSize: 12, color: 'var(--pt-slate-600)', marginBottom: 6, display: 'flex', gap: 7 }}><span style={{ color: 'var(--pt-emerald-600)' }}>□</span>{a}</p>) },
                  { icon: Users, label: 'People', key: 'people_mentioned', color: 'var(--pt-slate-500)', render: (items) => <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>{items.map((p, i) => <span key={i} style={{ padding: '2px 9px', borderRadius: 'var(--radius-full)', background: 'var(--pt-slate-100)', fontSize: 11, fontWeight: 600, color: 'var(--pt-slate-600)' }}>{p}</span>)}</div> },
                ].map(({ icon: Icon, label, key, color, render }) => (
                  <div key={key} className="pt-card" style={{ padding: '16px 18px' }}>
                    <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color, marginBottom: 12 }}>
                      <Icon size={12} /> {label}
                    </p>
                    {notes?.[key]?.length > 0
                      ? render(Array.isArray(notes[key]) ? notes[key] : [notes[key]])
                      : <p style={{ fontSize: 12, color: 'var(--pt-slate-400)' }}>Updating…</p>
                    }
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </main>

      <Footer />
    </div>
  )
}