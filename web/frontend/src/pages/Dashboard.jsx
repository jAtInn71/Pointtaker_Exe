import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { motion } from 'framer-motion'
import Navbar from '../components/Navbar'
import { Mic, Clock, FileText, Trash2, ChevronRight, Search } from 'lucide-react'

export default function Dashboard({ user }) {
  const [meetings, setMeetings] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => {
    fetchMeetings()
  }, [])

  const fetchMeetings = async () => {
    const { data, error } = await supabase
      .from('meetings')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (!error && data) setMeetings(data)
    setLoading(false)
  }

  const deleteMeeting = async (id) => {
    if (!confirm('Delete this meeting?')) return
    await supabase.from('meetings').delete().eq('id', id)
    setMeetings(meetings.filter(m => m.id !== id))
  }

  const filtered = meetings.filter(m =>
    m.title?.toLowerCase().includes(search.toLowerCase())
  )

  const formatDuration = (sec) => {
    if (!sec) return '0:00'
    const m = Math.floor(sec / 60)
    const s = sec % 60
    return `${m}:${String(s).padStart(2, '0')}`
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={user} />

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">My Meetings</h1>
            <p className="text-slate-500 text-sm mt-1">{meetings.length} meeting{meetings.length !== 1 ? 's' : ''} recorded</p>
          </div>
          <Link
            to="/upload"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl shadow-lg shadow-blue-200 transition-all text-sm"
          >
            <Mic size={18} /> New Meeting
          </Link>
        </div>

        {/* Search */}
        {meetings.length > 0 && (
          <div className="relative mb-6">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search meetings..."
              className="w-full pl-11 pr-4 py-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all"
            />
          </div>
        )}

        {/* Meeting List */}
        {loading ? (
          <div className="text-center py-20 text-slate-400">Loading...</div>
        ) : filtered.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center py-20"
          >
            <div className="w-20 h-20 rounded-2xl bg-blue-50 flex items-center justify-center mx-auto mb-6">
              <Mic size={36} className="text-blue-400" />
            </div>
            <h2 className="text-xl font-bold text-slate-700 mb-2">No meetings yet</h2>
            <p className="text-slate-500 mb-6">Upload your first meeting audio or video to get started</p>
            <Link
              to="/upload"
              className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl shadow-lg shadow-blue-200 transition-all"
            >
              <Mic size={18} /> Upload Meeting
            </Link>
          </motion.div>
        ) : (
          <div className="space-y-3">
            {filtered.map((meeting, i) => (
              <motion.div
                key={meeting.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
              >
                <Link
                  to={`/meeting/${meeting.id}`}
                  className="flex items-center gap-4 p-5 bg-white rounded-xl border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all group"
                >
                  {/* Icon */}
                  <div className="w-12 h-12 rounded-xl bg-blue-50 flex items-center justify-center flex-shrink-0 group-hover:bg-blue-100 transition-colors">
                    <FileText size={22} className="text-blue-600" />
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-slate-800 truncate">{meeting.title}</h3>
                    <div className="flex items-center gap-4 mt-1 text-xs text-slate-500">
                      <span>{new Date(meeting.created_at).toLocaleDateString()}</span>
                      {meeting.duration && (
                        <span className="flex items-center gap-1">
                          <Clock size={12} /> {formatDuration(meeting.duration)}
                        </span>
                      )}
                      {meeting.word_count && <span>{meeting.word_count} words</span>}
                    </div>
                  </div>

                  {/* Status */}
                  <span className={`px-3 py-1 rounded-full text-xs font-semibold flex-shrink-0 ${
                    meeting.status === 'completed' ? 'bg-green-50 text-green-700' :
                    meeting.status === 'failed' ? 'bg-red-50 text-red-700' :
                    'bg-yellow-50 text-yellow-700'
                  }`}>
                    {meeting.status || 'completed'}
                  </span>

                  {/* Delete */}
                  <button
                    onClick={(e) => { e.preventDefault(); deleteMeeting(meeting.id) }}
                    className="p-2 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
                  >
                    <Trash2 size={16} />
                  </button>

                  <ChevronRight size={18} className="text-slate-300 group-hover:text-blue-500 transition-colors" />
                </Link>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
