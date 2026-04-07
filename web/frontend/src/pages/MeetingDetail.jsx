import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { motion } from 'framer-motion'
import Navbar from '../components/Navbar'
import {
  Clock, FileText, Download, Trash2, CheckSquare,
  Users, Calendar, Tag, TrendingUp, Lightbulb, ArrowLeft
} from 'lucide-react'

export default function MeetingDetail({ user }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [meeting, setMeeting] = useState(null)
  const [activeTab, setActiveTab] = useState('transcript')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchMeeting()
  }, [id])

  const fetchMeeting = async () => {
    const { data, error } = await supabase
      .from('meetings')
      .select('*')
      .eq('id', id)
      .single()

    if (!error && data) setMeeting(data)
    setLoading(false)
  }

  const deleteMeeting = async () => {
    if (!confirm('Delete this meeting permanently?')) return
    await supabase.from('meetings').delete().eq('id', id)
    navigate('/dashboard')
  }

  const downloadMarkdown = () => {
    const n = meeting.notes || {}
    const segments = meeting.transcript || []

    const transcriptLines = segments.map(s => {
      const mm = Math.floor((s.start || 0) / 60)
      const ss = Math.floor((s.start || 0) % 60)
      return `[${mm}:${String(ss).padStart(2, '0')}] ${s.text}`
    }).join('\n')

    const summaryLines = (n.summary || []).map(s => `- ${s}`).join('\n')

    const md = [
      `# ${meeting.title}`,
      `**Date:** ${new Date(meeting.created_at).toLocaleString()}`,
      `**Words:** ${meeting.word_count || 0}`,
      '',
      '## Summary',
      summaryLines || 'No summary',
      '',
      '## Action Items',
      ...(n.action_items || []).map(a => `- [ ] ${a}`),
      '',
      '## Keywords',
      (n.keywords || []).join(', ') || 'None',
      '',
      '## People Mentioned',
      (n.people_mentioned || []).join(', ') || 'None',
      '',
      '## Decisions',
      ...(n.decisions || []).map(d => `- ${d}`),
      '',
      '## Full Transcript',
      '```',
      transcriptLines || 'No transcript',
      '```',
    ].join('\n')

    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
    a.download = `${meeting.title || 'meeting'}.md`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={user} />
        <div className="flex items-center justify-center py-20 text-slate-400">Loading...</div>
      </div>
    )
  }

  if (!meeting) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={user} />
        <div className="flex items-center justify-center py-20 text-slate-400">Meeting not found</div>
      </div>
    )
  }

  const notes = meeting.notes || {}
  const segments = meeting.transcript || []

  const tabs = [
    { id: 'transcript', label: 'Transcript', icon: FileText },
    { id: 'notes', label: 'AI Notes', icon: Lightbulb },
  ]

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={user} />

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Back + Header */}
        <button
          onClick={() => navigate('/dashboard')}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-blue-600 mb-4 transition-colors"
        >
          <ArrowLeft size={16} /> Back to Dashboard
        </button>

        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-800">{meeting.title}</h1>
              <div className="flex items-center gap-4 mt-2 text-sm text-slate-500">
                <span>{new Date(meeting.created_at).toLocaleDateString()}</span>
                <span className="flex items-center gap-1"><Clock size={14} /> {meeting.word_count || 0} words</span>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  meeting.status === 'completed' ? 'bg-green-50 text-green-700' : 'bg-yellow-50 text-yellow-700'
                }`}>
                  {meeting.status}
                </span>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={downloadMarkdown}
                className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-700 hover:bg-slate-50 transition-all"
              >
                <Download size={16} /> Download
              </button>
              <button
                onClick={deleteMeeting}
                className="flex items-center gap-2 px-4 py-2 bg-white border border-red-200 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50 transition-all"
              >
                <Trash2 size={16} /> Delete
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex gap-1 mb-6 bg-white rounded-xl p-1 border border-slate-200 w-fit">
            {tabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                  activeTab === tab.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
                }`}
              >
                <tab.icon size={16} />
                {tab.label}
              </button>
            ))}
          </div>

          {/* Transcript Tab */}
          {activeTab === 'transcript' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 max-h-[600px] overflow-y-auto">
              {segments.length === 0 ? (
                <p className="text-slate-400 text-center py-10">No transcript available</p>
              ) : (
                <div className="space-y-3">
                  {segments.map((seg, i) => {
                    const mm = Math.floor((seg.start || 0) / 60)
                    const ss = Math.floor((seg.start || 0) % 60)
                    return (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: i * 0.02 }}
                        className="flex gap-3 p-3 rounded-lg hover:bg-slate-50 transition-colors"
                      >
                        <span className="text-xs text-slate-400 font-mono flex-shrink-0 pt-0.5 w-12">
                          {mm}:{String(ss).padStart(2, '0')}
                        </span>
                        <p className="text-sm text-slate-700 leading-relaxed">{seg.text}</p>
                      </motion.div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Notes Tab */}
          {activeTab === 'notes' && (
            <div className="space-y-4">
              {/* Summary */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6">
                <h3 className="flex items-center gap-2 text-sm font-bold text-blue-600 uppercase tracking-wide mb-4">
                  <TrendingUp size={16} /> Summary
                </h3>
                {(notes.summary || []).length > 0 ? (
                  <ul className="space-y-2">
                    {notes.summary.map((s, i) => (
                      <li key={i} className="flex gap-3 text-sm text-slate-700">
                        <span className="text-blue-500 font-bold mt-0.5">&#8226;</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-slate-400 text-sm">No summary available</p>}
              </div>

              {/* Action Items */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6">
                <h3 className="flex items-center gap-2 text-sm font-bold text-green-600 uppercase tracking-wide mb-4">
                  <CheckSquare size={16} /> Action Items ({(notes.action_items || []).length})
                </h3>
                {(notes.action_items || []).length > 0 ? (
                  <ul className="space-y-2">
                    {notes.action_items.map((a, i) => (
                      <li key={i} className="flex items-start gap-3 text-sm text-slate-700">
                        <input type="checkbox" className="mt-1 rounded border-slate-300" />
                        <span>{a}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-slate-400 text-sm">No action items detected</p>}
              </div>

              {/* Keywords + People + Decisions row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="flex items-center gap-2 text-xs font-bold text-purple-600 uppercase tracking-wide mb-3">
                    <Tag size={14} /> Keywords
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {(notes.keywords || []).map((k, i) => (
                      <span key={i} className="px-3 py-1 bg-purple-50 text-purple-700 rounded-full text-xs font-medium">{k}</span>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="flex items-center gap-2 text-xs font-bold text-amber-600 uppercase tracking-wide mb-3">
                    <Users size={14} /> People
                  </h3>
                  <p className="text-sm text-slate-700">{(notes.people_mentioned || []).join(', ') || 'None detected'}</p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="flex items-center gap-2 text-xs font-bold text-teal-600 uppercase tracking-wide mb-3">
                    <Calendar size={14} /> Dates
                  </h3>
                  <p className="text-sm text-slate-700">{(notes.dates_deadlines || []).join(', ') || 'None detected'}</p>
                </div>
              </div>

              {/* Decisions */}
              {(notes.decisions || []).length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-6">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-indigo-600 uppercase tracking-wide mb-4">
                    <Lightbulb size={16} /> Decisions
                  </h3>
                  <ul className="space-y-2">
                    {notes.decisions.map((d, i) => (
                      <li key={i} className="text-sm text-slate-700">- {d}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </div>
    </div>
  )
}
