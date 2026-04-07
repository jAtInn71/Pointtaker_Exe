import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { LogOut, Mic, LayoutDashboard, Video } from 'lucide-react'

export default function Navbar({ user }) {
  const navigate = useNavigate()

  const handleLogout = async () => {
    await supabase.auth.signOut()
    navigate('/login')
  }

  return (
    <nav className="bg-white border-b border-slate-200 sticky top-0 z-40">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link to="/dashboard" className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-blue-600 to-blue-700 flex items-center justify-center text-white font-extrabold text-sm shadow-md">
              PT
            </div>
            <span className="font-bold text-lg text-slate-800 hidden sm:block">PointTaker</span>
          </Link>

          {/* Nav links */}
          <div className="flex items-center gap-2 sm:gap-4">
            <Link
              to="/dashboard"
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-600 hover:text-blue-600 hover:bg-blue-50 transition-all text-sm font-medium"
            >
              <LayoutDashboard size={18} />
              <span className="hidden sm:inline">Dashboard</span>
            </Link>
            <Link
              to="/bot"
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-600 hover:text-green-600 hover:bg-green-50 transition-all text-sm font-medium"
            >
              <Video size={18} />
              <span className="hidden sm:inline">Live Bot</span>
            </Link>
            <Link
              to="/upload"
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-all text-sm font-semibold shadow-sm"
            >
              <Mic size={18} />
              <span>New Meeting</span>
            </Link>

            {/* User */}
            {user && (
              <div className="flex items-center gap-3 ml-2 pl-4 border-l border-slate-200">
                <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-bold text-sm">
                  {(user.email || '?')[0].toUpperCase()}
                </div>
                <button
                  onClick={handleLogout}
                  className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all"
                  title="Logout"
                >
                  <LogOut size={18} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  )
}
