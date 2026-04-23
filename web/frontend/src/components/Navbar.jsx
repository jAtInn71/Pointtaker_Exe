import { Link, NavLink, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { LogOut, Mic, LayoutDashboard, Video } from 'lucide-react'

export default function Navbar({ user }) {
  const navigate = useNavigate()

  const handleLogout = async () => {
    await supabase.auth.signOut()
    navigate('/login')
  }

  return (
    <nav style={{
      position: 'sticky',
      top: 0,
      zIndex: 50,
      background: 'rgba(15, 20, 25, 0.92)',
      backdropFilter: 'blur(20px) saturate(1.6)',
      WebkitBackdropFilter: 'blur(20px) saturate(1.6)',
      borderBottom: '1px solid rgba(143, 160, 176, 0.15)',
      boxShadow: '0 2px 12px rgba(0, 0, 0, 0.3)',
    }}>
      <div style={{
        maxWidth: 1200,
        margin: '0 auto',
        padding: '0 24px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        height: 64,
      }}>
        {/* Logo */}
        <Link to="/dashboard" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 38,
            height: 38,
            background: 'var(--pt-slate-900)',
            borderRadius: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            overflow: 'hidden',
          }}>
            {/* amber accent line */}
            <div style={{
              position: 'absolute',
              top: 0, left: 0, right: 0,
              height: 3,
              background: 'var(--pt-amber-400)',
              borderRadius: '10px 10px 0 0',
            }} />
            <span style={{
              fontFamily: 'var(--font-display)',
              fontSize: 14,
              fontWeight: 700,
              color: '#fff',
              letterSpacing: '0.05em',
            }}>PT</span>
          </div>
          <div>
            <p style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: '#ffffff', lineHeight: 1.2 }}>
              PointTaker
            </p>
            <p style={{ fontSize: 11, color: 'rgba(143, 160, 176, 0.8)', fontWeight: 400 }}>Meeting Intelligence</p>
          </div>
        </Link>

        {/* Nav links */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <NavLink to="/dashboard" style={({ isActive }) => ({
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '7px 14px',
            borderRadius: 'var(--radius-md)',
            fontSize: 13, fontWeight: 500,
            textDecoration: 'none',
            transition: 'all 0.15s',
            background: isActive ? '#1a1a1a' : 'transparent',
            color: isActive ? '#ffffff' : 'rgba(143, 160, 176, 0.7)',
          })}>
            <LayoutDashboard size={15} />
            Dashboard
          </NavLink>

          <NavLink to="/bot" style={({ isActive }) => ({
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '7px 14px',
            borderRadius: 'var(--radius-md)',
            fontSize: 13, fontWeight: 500,
            textDecoration: 'none',
            transition: 'all 0.15s',
            background: isActive ? 'var(--pt-amber-500)' : 'transparent',
            color: isActive ? '#000' : 'rgba(143, 160, 176, 0.7)',
          })}>
            <Video size={15} />
            Live Bot
          </NavLink>

          <Link to="/upload" style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 18px',
            marginLeft: 8,
            borderRadius: 'var(--radius-md)',
            fontSize: 13, fontWeight: 600,
            textDecoration: 'none',
            background: 'var(--pt-amber-400)',
            color: '#000000',
            boxShadow: '0 4px 12px rgba(245, 166, 35, 0.3)',
            transition: 'all 0.15s',
          }}>
            <Mic size={15} />
            New Meeting
          </Link>

          {user && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8,
              marginLeft: 12,
              paddingLeft: 12,
              borderLeft: '1px solid rgba(143, 160, 176, 0.15)',
            }}>
              <div style={{
                width: 34, height: 34,
                borderRadius: '50%',
                background: 'var(--pt-amber-400)',
                border: '2px solid rgba(143, 160, 176, 0.3)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontWeight: 700, fontSize: 13,
                color: '#000000',
                fontFamily: 'var(--font-display)',
              }}>
                {(user.email || '?')[0].toUpperCase()}
              </div>
              <button
                onClick={handleLogout}
                title="Logout"
                style={{
                  padding: 7,
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 8,
                  cursor: 'pointer',
                  color: 'rgba(143, 160, 176, 0.6)',
                  display: 'flex',
                  transition: 'all 0.15s',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(209, 58, 58, 0.2)'; e.currentTarget.style.color = '#ff6b6b'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'rgba(143, 160, 176, 0.6)'; }}
              >
                <LogOut size={16} />
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  )
}