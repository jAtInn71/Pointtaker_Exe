import { useState, useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { motion } from 'framer-motion'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import {
  Mic, Clock, FileText, Trash2, ChevronRight,
  Search, BarChart3, Calendar, Layers,
} from 'lucide-react'

function StatCard({ label, value, icon: Icon, color, delay }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay }}
      className="pt-card"
      style={{ padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 16 }}
    >
      <div style={{
        width: 44, height: 44, borderRadius: 12, flexShrink: 0,
        background: color + '18',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Icon size={20} style={{ color }} />
      </div>
      <div>
        <p style={{ fontSize: 22, fontFamily: 'var(--font-display)', fontWeight: 700, color: 'var(--pt-slate-900)', lineHeight: 1.1 }}>
          {value}
        </p>
        <p style={{ fontSize: 12, color: 'var(--pt-slate-400)', marginTop: 2, fontWeight: 500 }}>{label}</p>
      </div>
    </motion.div>
  )
}

export default function Dashboard({ user }) {
  const [meetings, setMeetings] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => { fetchMeetings() }, [])

  const fetchMeetings = async () => {
    const { data, error } = await supabase
      .from('meetings').select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
    if (!error && data) setMeetings(data)
    setLoading(false)
  }

  const deleteMeeting = async (id) => {
    if (!confirm('Delete this meeting?')) return
    const { error } = await supabase
      .from('meetings')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)

    if (!error) {
      setMeetings(meetings.filter(m => m.id !== id))
    }
  }

  const filtered = meetings.filter(m => m.title?.toLowerCase().includes(search.toLowerCase()))

  const totalWords = useMemo(() => meetings.reduce((s, m) => s + (m.word_count || 0), 0), [meetings])
  const avgWords = useMemo(() => meetings.length ? Math.round(totalWords / meetings.length) : 0, [meetings, totalWords])
  const completedCount = useMemo(() => meetings.filter(m => m.status === 'completed').length, [meetings])

  const formatDuration = (sec) => {
    if (!sec) return '—'
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
  }

  const statusStyle = (status) => ({
    completed: { background: 'var(--pt-emerald-100)', color: 'var(--pt-emerald-700)' },
    failed:    { background: 'var(--pt-rose-100)',    color: 'var(--pt-rose-600)' },
  }[status] || { background: 'var(--pt-amber-100)', color: 'var(--pt-amber-600)' })

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar user={user} />

      <main style={{ flex: 1, maxWidth: 1200, margin: '0 auto', width: '100%', padding: '36px 24px' }}>

        {/* ── Hero banner ── */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            marginBottom: 28,
            borderRadius: 'var(--radius-xl)',
            overflow: 'hidden',
            position: 'relative',
            background: 'var(--pt-slate-900)',
            padding: '36px 40px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 24,
          }}
        >
          {/* BG pattern */}
          <div style={{
            position: 'absolute', inset: 0,
            backgroundImage: `radial-gradient(circle at 90% 50%, rgba(245,166,35,0.1) 0%, transparent 55%),
                               linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px),
                               linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)`,
            backgroundSize: 'auto, 32px 32px, 32px 32px',
            pointerEvents: 'none',
          }} />

          {/* Decorative image */}
          <div style={{
            position: 'absolute', right: 0, top: 0, bottom: 0, width: 280, overflow: 'hidden',
          }} className="hide-on-mobile">
            <img
              src="https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=400&q=70&auto=format&fit=crop"
              alt="Productive workspace"
              style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.12, filter: 'grayscale(40%)' }}
            />
            <div style={{
              position: 'absolute', inset: 0,
              background: 'linear-gradient(to right, var(--pt-slate-900) 0%, transparent 100%)',
            }} />
          </div>

          <div style={{ position: 'relative', zIndex: 1 }}>
            <span style={{
              display: 'inline-block', padding: '4px 12px',
              background: 'rgba(245,166,35,0.15)', borderRadius: 'var(--radius-full)',
              fontSize: 11, fontWeight: 700, letterSpacing: '0.08em',
              color: 'var(--pt-amber-400)', marginBottom: 14, textTransform: 'uppercase',
            }}>
              Workspace
            </span>
            <h1 style={{
              fontFamily: 'var(--font-display)',
              fontSize: 32, fontWeight: 700,
              color: '#fff', lineHeight: 1.2, marginBottom: 6,
            }}>
              My Meetings
            </h1>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.45)' }}>
              {meetings.length} meeting{meetings.length !== 1 ? 's' : ''} · {user.email}
            </p>
          </div>

          <Link to="/upload" style={{ position: 'relative', zIndex: 1, textDecoration: 'none', flexShrink: 0 }}>
            <button className="pt-btn-primary" style={{
              background: 'var(--pt-amber-400)', color: 'var(--pt-slate-950)',
              boxShadow: '0 4px 16px rgba(245,166,35,0.35)',
            }}>
              <Mic size={16} /> New Meeting
            </button>
          </Link>
        </motion.div>

        {/* ── Stats ── */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 28 }}>
          <StatCard label="Completed"   value={completedCount}        icon={BarChart3}  color="var(--pt-emerald-600)" delay={0.05} />
          <StatCard label="Total Words" value={totalWords.toLocaleString()} icon={FileText}  color="var(--pt-amber-500)"  delay={0.10} />
          <StatCard label="Avg / Meeting" value={avgWords.toLocaleString()} icon={Calendar}  color="var(--pt-slate-500)"  delay={0.15} />
          <StatCard label="All Meetings" value={meetings.length}       icon={Layers}     color="var(--pt-slate-400)"  delay={0.20} />
        </div>

        {/* ── Search ── */}
        {meetings.length > 0 && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 }}
            style={{ position: 'relative', marginBottom: 24 }}>
            <Search size={15} style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', color: 'var(--pt-slate-400)' }} />
            <input
              type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search meetings by title…"
              className="pt-input" style={{ paddingLeft: 44 }}
            />
          </motion.div>
        )}

        {/* ── List ── */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '80px 0', color: 'var(--pt-slate-400)', fontSize: 14 }}>
            Loading meetings…
          </div>
        ) : filtered.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
            className="pt-card"
            style={{ padding: '72px 24px', textAlign: 'center' }}
          >
            <div style={{
              width: 72, height: 72, margin: '0 auto 20px',
              background: 'var(--pt-amber-50)',
              border: '1px solid var(--pt-amber-200)',
              borderRadius: 'var(--radius-lg)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <Mic size={30} style={{ color: 'var(--pt-amber-500)' }} />
            </div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, color: 'var(--pt-slate-800)', marginBottom: 8 }}>
              No meetings yet
            </h2>
            <p style={{ fontSize: 14, color: 'var(--pt-slate-400)', maxWidth: 360, margin: '0 auto 28px' }}>
              Upload your first recording and let PointTaker generate transcripts, action items, and decisions.
            </p>
            <Link to="/upload" style={{ textDecoration: 'none' }}>
              <button className="pt-btn-primary">
                <Mic size={15} /> Upload Meeting
              </button>
            </Link>
          </motion.div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* Column headers */}
            <div style={{
              display: 'grid', gridTemplateColumns: '1fr 100px 80px 80px 32px 20px',
              gap: 12, padding: '0 18px',
              fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
              letterSpacing: '0.07em', color: 'var(--pt-slate-400)',
            }}>
              <span>Meeting</span>
              <span>Date</span>
              <span>Duration</span>
              <span>Status</span>
              <span></span>
              <span></span>
            </div>

            {filtered.map((meeting, i) => (
              <motion.div
                key={meeting.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.04 }}
              >
                <Link to={`/meeting/${meeting.id}`} style={{ textDecoration: 'none' }}>
                  <div
                    className="pt-card"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 100px 80px 80px 32px 20px',
                      alignItems: 'center',
                      gap: 12, padding: '14px 18px',
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                    }}
                    onMouseEnter={e => {
                      e.currentTarget.style.borderColor = 'var(--pt-amber-200)'
                      e.currentTarget.style.transform = 'translateY(-1px)'
                      e.currentTarget.style.boxShadow = 'var(--shadow-md)'
                      e.currentTarget.querySelector('.row-actions').style.opacity = '1'
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.borderColor = 'var(--pt-slate-200)'
                      e.currentTarget.style.transform = 'translateY(0)'
                      e.currentTarget.style.boxShadow = 'var(--shadow-sm)'
                      e.currentTarget.querySelector('.row-actions').style.opacity = '0'
                    }}
                  >
                    {/* Title */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <div style={{
                        width: 36, height: 36, flexShrink: 0, borderRadius: 10,
                        background: 'var(--pt-amber-50)',
                        border: '1px solid var(--pt-amber-100)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        <FileText size={16} style={{ color: 'var(--pt-amber-600)' }} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <p style={{
                          fontSize: 14, fontWeight: 600, color: 'var(--pt-slate-800)',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>{meeting.title}</p>
                        {meeting.word_count && (
                          <p style={{ fontSize: 11, color: 'var(--pt-slate-400)', marginTop: 1 }}>
                            {meeting.word_count.toLocaleString()} words
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Date */}
                    <span style={{ fontSize: 12, color: 'var(--pt-slate-400)' }}>
                      {new Date(meeting.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>

                    {/* Duration */}
                    <span style={{ fontSize: 12, color: 'var(--pt-slate-500)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      {meeting.duration ? <><Clock size={11} /> {formatDuration(meeting.duration)}</> : '—'}
                    </span>

                    {/* Status */}
                    <span className="pt-status" style={statusStyle(meeting.status)}>
                      {meeting.status || 'done'}
                    </span>

                    {/* Delete */}
                    <button
                      className="row-actions"
                      onClick={e => { e.preventDefault(); deleteMeeting(meeting.id) }}
                      style={{
                        width: 28, height: 28, border: 'none', borderRadius: 7,
                        background: 'transparent', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: 'var(--pt-slate-400)', opacity: 0, transition: 'all 0.15s',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.background = 'var(--pt-rose-50)'; e.currentTarget.style.color = 'var(--pt-rose-600)' }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--pt-slate-400)' }}
                    >
                      <Trash2 size={13} />
                    </button>

                    <ChevronRight size={15} style={{ color: 'var(--pt-slate-300)' }} />
                  </div>
                </Link>
              </motion.div>
            ))}
          </div>
        )}
      </main>

      <Footer />
    </div>
  )
}