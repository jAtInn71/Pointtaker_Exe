import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { motion, AnimatePresence } from 'framer-motion'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import {
  Clock, FileText, Download, Trash2, CheckSquare,
  Users, Calendar, Tag, TrendingUp, Lightbulb, ArrowLeft,
} from 'lucide-react'

export default function MeetingDetail({ user }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [meeting, setMeeting] = useState(null)
  const [activeTab, setActiveTab] = useState('transcript')
  const [loading, setLoading] = useState(true)

  useEffect(() => { fetchMeeting() }, [id, user.id])

  const fetchMeeting = async () => {
    const { data, error } = await supabase
      .from('meetings')
      .select('*')
      .eq('id', id)
      .eq('user_id', user.id)
      .single()

    if (!error && data) setMeeting(data)
    setLoading(false)
  }

  const deleteMeeting = async () => {
    if (!confirm('Delete this meeting permanently?')) return
    const { error } = await supabase
      .from('meetings')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)

    if (!error) navigate('/dashboard')
  }

  const downloadMarkdown = () => {
    const n = meeting.notes || {}
    const segments = meeting.transcript || []
    const transcriptLines = segments.map(s => {
      const mm = Math.floor((s.start || 0) / 60)
      const ss = Math.floor((s.start || 0) % 60)
      return `[${mm}:${String(ss).padStart(2, '0')}] ${s.text}`
    }).join('\n')
    const md = [
      `# ${meeting.title}`,
      `**Date:** ${new Date(meeting.created_at).toLocaleString()}`,
      `**Words:** ${meeting.word_count || 0}`,
      '', '## Summary',
      (n.summary || []).map(s => `- ${s}`).join('\n') || 'No summary',
      '', '## Action Items',
      ...(n.action_items || []).map(a => `- [ ] ${a}`),
      '', '## Keywords', (n.keywords || []).join(', ') || 'None',
      '', '## People Mentioned', (n.people_mentioned || []).join(', ') || 'None',
      '', '## Decisions', ...(n.decisions || []).map(d => `- ${d}`),
      '', '## Full Transcript', '```', transcriptLines || 'No transcript', '```',
    ].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
    a.download = `${meeting.title || 'meeting'}.md`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  if (loading || !meeting) return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar user={user} />
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--pt-slate-400)', fontSize: 14 }}>
        {loading ? 'Loading meeting…' : 'Meeting not found'}
      </div>
      <Footer />
    </div>
  )

  const notes = meeting.notes || {}
  const segments = meeting.transcript || []
  const tabs = [
    { id: 'transcript', label: 'Transcript', icon: FileText },
    { id: 'notes', label: 'AI Notes', icon: Lightbulb },
  ]

  const statusStyle = {
    completed: { background: 'var(--pt-emerald-100)', color: 'var(--pt-emerald-700)' },
    failed:    { background: 'var(--pt-rose-100)', color: 'var(--pt-rose-600)' },
  }[meeting.status] || { background: 'var(--pt-amber-100)', color: 'var(--pt-amber-600)' }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar user={user} />

      <main style={{ flex: 1, maxWidth: 1100, margin: '0 auto', width: '100%', padding: '32px 24px' }}>
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>

          {/* Back */}
          <button onClick={() => navigate('/dashboard')}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none',
              cursor: 'pointer', fontSize: 13, color: 'var(--pt-slate-400)', marginBottom: 20,
              transition: 'color 0.15s', padding: 0,
            }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--pt-amber-600)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--pt-slate-400)'}
          >
            <ArrowLeft size={15} /> Back to Dashboard
          </button>

          {/* Header card */}
          <div className="pt-card" style={{ padding: '28px 32px', marginBottom: 24, position: 'relative', overflow: 'hidden' }}>
            {/* Accent bar */}
            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: 'var(--pt-amber-400)' }} />

            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
                  <span className="pt-status" style={statusStyle}>{meeting.status}</span>
                  <span style={{ fontSize: 12, color: 'var(--pt-slate-400)' }}>
                    {new Date(meeting.created_at).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                  </span>
                  {meeting.word_count && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--pt-slate-400)' }}>
                      <Clock size={12} /> {meeting.word_count.toLocaleString()} words
                    </span>
                  )}
                </div>
                <h1 style={{
                  fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700,
                  color: 'var(--pt-slate-900)', lineHeight: 1.2,
                }}>{meeting.title}</h1>
              </div>

              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <button onClick={downloadMarkdown} className="pt-btn-secondary" style={{ fontSize: 13 }}>
                  <Download size={14} /> Download .md
                </button>
                <button onClick={deleteMeeting} className="pt-btn-danger" style={{ fontSize: 13 }}>
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            </div>
          </div>

          {/* Tabs */}
          <div style={{
            display: 'flex', gap: 4,
            background: 'var(--surface-card)',
            border: '1px solid var(--pt-slate-200)',
            borderRadius: 'var(--radius-md)',
            padding: 4,
            marginBottom: 20,
            width: 'fit-content',
          }}>
            {tabs.map(tab => (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 7,
                  padding: '8px 18px', borderRadius: 10, border: 'none', cursor: 'pointer',
                  fontSize: 13, fontWeight: 600, transition: 'all 0.15s',
                  background: activeTab === tab.id ? 'var(--pt-slate-900)' : 'transparent',
                  color: activeTab === tab.id ? '#fff' : 'var(--pt-slate-500)',
                }}
              >
                <tab.icon size={14} /> {tab.label}
              </button>
            ))}
          </div>

          {/* Transcript */}
          <AnimatePresence mode="wait">
            {activeTab === 'transcript' && (
              <motion.div key="transcript" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <div className="pt-card pt-scroll"
                  style={{ maxHeight: 580, overflowY: 'auto', padding: '20px 24px' }}>
                  {segments.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--pt-slate-400)', fontSize: 14 }}>
                      No transcript available
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {segments.map((seg, i) => {
                        const mm = Math.floor((seg.start || 0) / 60)
                        const ss = Math.floor((seg.start || 0) % 60)
                        return (
                          <motion.div key={i}
                            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                            transition={{ delay: i * 0.01 }}
                            style={{
                              display: 'flex', gap: 14,
                              padding: '8px 12px', borderRadius: 10,
                              transition: 'background 0.12s',
                            }}
                            onMouseEnter={e => e.currentTarget.style.background = 'var(--pt-slate-50)'}
                            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                          >
                            <span style={{
                              fontFamily: 'var(--font-mono)', fontSize: 11,
                              color: 'var(--pt-amber-500)', flexShrink: 0, paddingTop: 3, minWidth: 36,
                            }}>
                              {mm}:{String(ss).padStart(2, '0')}
                            </span>
                            <p style={{ fontSize: 14, color: 'var(--pt-slate-700)', lineHeight: 1.7 }}>{seg.text}</p>
                          </motion.div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {activeTab === 'notes' && (
              <motion.div key="notes" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

                  {/* Summary */}
                  <div className="pt-card" style={{ padding: '22px 24px' }}>
                    <p style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--pt-amber-600)', marginBottom: 16 }}>
                      <TrendingUp size={13} /> Summary
                    </p>
                    {(notes.summary || []).length > 0 ? (
                      <ul style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {notes.summary.map((s, i) => (
                          <li key={i} style={{ display: 'flex', gap: 10, fontSize: 14, color: 'var(--pt-slate-700)', lineHeight: 1.6 }}>
                            <span style={{ color: 'var(--pt-amber-400)', flexShrink: 0, marginTop: 2 }}>◆</span> {s}
                          </li>
                        ))}
                      </ul>
                    ) : <p style={{ fontSize: 13, color: 'var(--pt-slate-400)' }}>No summary available</p>}
                  </div>

                  {/* Actions */}
                  <div className="pt-card" style={{ padding: '22px 24px' }}>
                    <p style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--pt-emerald-700)', marginBottom: 16 }}>
                      <CheckSquare size={13} /> Action Items ({(notes.action_items || []).length})
                    </p>
                    {(notes.action_items || []).length > 0 ? (
                      <ul style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {notes.action_items.map((a, i) => (
                          <li key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 14, color: 'var(--pt-slate-700)' }}>
                            <input type="checkbox" style={{ marginTop: 3, accentColor: 'var(--pt-emerald-600)' }} />
                            {a}
                          </li>
                        ))}
                      </ul>
                    ) : <p style={{ fontSize: 13, color: 'var(--pt-slate-400)' }}>No action items detected</p>}
                  </div>

                  {/* 3-col metadata */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
                    {[
                      { icon: Tag, label: 'Keywords', color: 'var(--pt-amber-500)', content: notes.keywords },
                      { icon: Users, label: 'People', color: 'var(--pt-slate-500)', content: notes.people_mentioned },
                      { icon: Calendar, label: 'Dates', color: 'var(--pt-slate-400)', content: notes.dates_deadlines },
                    ].map(({ icon: Icon, label, color, content }) => (
                      <div key={label} className="pt-card" style={{ padding: '18px 20px' }}>
                        <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color, marginBottom: 12 }}>
                          <Icon size={12} /> {label}
                        </p>
                        {(content || []).length > 0 ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {content.map((k, i) => (
                              <span key={i} style={{
                                padding: '3px 10px', borderRadius: 'var(--radius-full)',
                                background: 'var(--pt-slate-100)',
                                fontSize: 11, fontWeight: 600, color: 'var(--pt-slate-600)',
                              }}>{k}</span>
                            ))}
                          </div>
                        ) : <p style={{ fontSize: 12, color: 'var(--pt-slate-400)' }}>None detected</p>}
                      </div>
                    ))}
                  </div>

                  {/* Decisions */}
                  {(notes.decisions || []).length > 0 && (
                    <div className="pt-card" style={{ padding: '22px 24px' }}>
                      <p style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--pt-slate-500)', marginBottom: 16 }}>
                        <Lightbulb size={13} /> Decisions
                      </p>
                      <ul style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {notes.decisions.map((d, i) => (
                          <li key={i} style={{ fontSize: 14, color: 'var(--pt-slate-700)', paddingLeft: 14, borderLeft: '2px solid var(--pt-amber-300)', lineHeight: 1.6 }}>
                            {d}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </main>

      <Footer />
    </div>
  )
}