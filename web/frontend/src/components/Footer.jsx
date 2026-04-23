import { Link } from 'react-router-dom'
import { Globe, Send } from 'lucide-react'

export default function Footer() {
  const year = new Date().getFullYear()

  return (
    <footer style={{
      marginTop: 'auto',
      borderTop: '1px solid var(--pt-slate-200)',
      background: 'var(--surface-card)',
    }}>
      <div style={{
        maxWidth: 1200,
        margin: '0 auto',
        padding: '40px 24px 32px',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: 40,
      }}>
        {/* Brand */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div style={{
              width: 32, height: 32,
              background: 'var(--pt-slate-900)',
              borderRadius: 8,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              position: 'relative', overflow: 'hidden',
            }}>
              <div style={{
                position: 'absolute', top: 0, left: 0, right: 0, height: 2,
                background: 'var(--pt-amber-400)',
              }} />
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 700, color: '#fff' }}>PT</span>
            </div>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15, color: 'var(--pt-slate-900)' }}>
              PointTaker
            </span>
          </div>
          <p style={{ fontSize: 13, color: 'var(--pt-slate-400)', lineHeight: 1.7, maxWidth: 220 }}>
            Transform meeting recordings into clear action items, decisions, and summaries.
          </p>
        </div>

        {/* Product */}
        <div>
          <p style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--pt-slate-400)', marginBottom: 14 }}>
            Product
          </p>
          {[
            { to: '/dashboard', label: 'Dashboard' },
            { to: '/upload', label: 'Upload Meeting' },
            { to: '/bot', label: 'Live Bot' },
          ].map(link => (
            <Link key={link.to} to={link.to} style={{
              display: 'block', fontSize: 13, color: 'var(--pt-slate-500)',
              textDecoration: 'none', marginBottom: 10,
              transition: 'color 0.15s',
            }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--pt-amber-600)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--pt-slate-500)'}
            >
              {link.label}
            </Link>
          ))}
        </div>

        {/* Powered by */}
        <div>
          <p style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--pt-slate-400)', marginBottom: 14 }}>
            Powered By
          </p>
          {['Whisper AI', 'Llama 3.3 70B', 'Supabase', 'React + Vite'].map(tech => (
            <p key={tech} style={{ fontSize: 13, color: 'var(--pt-slate-500)', marginBottom: 8 }}>{tech}</p>
          ))}
        </div>
      </div>

      {/* Bottom bar */}
      <div style={{
        borderTop: '1px solid var(--pt-slate-100)',
        padding: '16px 24px',
        maxWidth: 1200,
        margin: '0 auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
      }}>
        <p style={{ fontSize: 12, color: 'var(--pt-slate-400)' }}>
          © {year} PointTaker. Built for clarity.
        </p>
        <div style={{ display: 'flex', gap: 8 }}>
          {[Globe, Send].map((Icon, i) => (
            <button key={i} style={{
              width: 30, height: 30,
              border: '1px solid var(--pt-slate-200)',
              borderRadius: 8,
              background: 'transparent',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer',
              color: 'var(--pt-slate-400)',
              transition: 'all 0.15s',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--pt-slate-50)'; e.currentTarget.style.color = 'var(--pt-slate-700)'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--pt-slate-400)'; }}
            >
              <Icon size={14} />
            </button>
          ))}
        </div>
      </div>
    </footer>
  )
}