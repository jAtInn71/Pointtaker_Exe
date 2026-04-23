import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { motion, AnimatePresence } from 'framer-motion'
import Loader from '../components/Loader'
import { Mail, Lock, ArrowRight, CheckCircle2 } from 'lucide-react'

const FEATURES = [
  'AI-powered transcription in seconds',
  'Auto-generated action items & decisions',
  'Live meeting bot for Google Meet',
  'Searchable meeting history',
]

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  const handleLogin = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    const { error: err } = await supabase.auth.signInWithPassword({ email, password })
    if (err) { setError(err.message); setLoading(false) }
    else navigate('/dashboard')
  }

  return (
    <>
      <AnimatePresence>{loading && <Loader text="Signing in…" />}</AnimatePresence>

      <div style={{ display: 'flex', minHeight: '100vh', fontFamily: 'var(--font-body)' }}>

        {/* ── Left Panel ── */}
        <motion.div
          initial={{ opacity: 0, x: -30 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.6 }}
          style={{
            flex: '0 0 44%',
            background: 'var(--pt-slate-900)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '48px 52px',
            position: 'relative',
            overflow: 'hidden',
          }}
          className="hide-on-mobile"
        >
          {/* Subtle pattern */}
          <div style={{
            position: 'absolute', inset: 0,
            backgroundImage: `radial-gradient(circle at 20% 80%, rgba(245,166,35,0.12) 0%, transparent 50%),
                               radial-gradient(circle at 80% 20%, rgba(19,148,96,0.08) 0%, transparent 50%)`,
            pointerEvents: 'none',
          }} />

          {/* Grid lines decoration */}
          <div style={{
            position: 'absolute', inset: 0,
            backgroundImage: `linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px),
                               linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)`,
            backgroundSize: '40px 40px',
            pointerEvents: 'none',
          }} />

          {/* Logo */}
          <div style={{ position: 'relative', zIndex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 64 }}>
              <div style={{
                width: 36, height: 36, background: 'var(--pt-amber-400)',
                borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 13, color: 'var(--pt-slate-950)' }}>PT</span>
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: '#fff' }}>PointTaker</span>
            </div>

            <h2 style={{
              fontFamily: 'var(--font-display)',
              fontSize: 38,
              fontWeight: 700,
              color: '#fff',
              lineHeight: 1.2,
              marginBottom: 16,
            }}>
              Your meetings,<br />
              <span style={{ color: 'var(--pt-amber-400)' }}>finally clear.</span>
            </h2>
            <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.5)', lineHeight: 1.8, marginBottom: 40 }}>
              Upload recordings or use our live bot.<br />Get transcripts, summaries, and actions instantly.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {FEATURES.map((f, i) => (
                <motion.div
                  key={f}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.3 + i * 0.08 }}
                  style={{ display: 'flex', alignItems: 'center', gap: 10 }}
                >
                  <CheckCircle2 size={15} style={{ color: 'var(--pt-amber-400)', flexShrink: 0 }} />
                  <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.7)' }}>{f}</span>
                </motion.div>
              ))}
            </div>
          </div>

          {/* Bottom image strip */}
          <div style={{ position: 'relative', zIndex: 1 }}>
            <img
              src="https://images.unsplash.com/photo-1552664730-d307ca884978?w=600&q=75&auto=format&fit=crop"
              alt="Team in meeting"
              style={{
                width: '100%',
                height: 160,
                objectFit: 'cover',
                borderRadius: 'var(--radius-lg)',
                opacity: 0.35,
                filter: 'grayscale(30%)',
              }}
            />
            <div style={{
              position: 'absolute', inset: 0,
              background: 'linear-gradient(to top, var(--pt-slate-900) 0%, transparent 60%)',
              borderRadius: 'var(--radius-lg)',
            }} />
            <p style={{
              position: 'absolute', bottom: 14, left: 16,
              fontSize: 11, color: 'rgba(255,255,255,0.4)', fontStyle: 'italic',
            }}>
              Built for teams who value clarity
            </p>
          </div>
        </motion.div>

        {/* ── Right Panel: Form ── */}
        <div style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '40px 24px',
          background: 'var(--surface-base)',
        }}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            style={{ width: '100%', maxWidth: 400 }}
          >
            <div style={{ marginBottom: 36 }}>
              <p style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--pt-amber-600)', marginBottom: 10 }}>
                Welcome back
              </p>
              <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 700, color: 'var(--pt-slate-900)', lineHeight: 1.2 }}>
                Sign in to your account
              </h1>
              <p style={{ fontSize: 14, color: 'var(--pt-slate-400)', marginTop: 8 }}>
                Don't have one?{' '}
                <Link to="/signup" style={{ color: 'var(--pt-amber-600)', fontWeight: 600, textDecoration: 'none' }}>
                  Create account →
                </Link>
              </p>
            </div>

            <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 8 }}>
                  Email address
                </label>
                <div style={{ position: 'relative' }}>
                  <Mail size={15} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--pt-slate-400)' }} />
                  <input
                    type="email" value={email} onChange={e => setEmail(e.target.value)}
                    placeholder="you@company.com" required
                    className="pt-input"
                    style={{ paddingLeft: 42 }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 8 }}>
                  Password
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--pt-slate-400)' }} />
                  <input
                    type="password" value={password} onChange={e => setPassword(e.target.value)}
                    placeholder="Enter your password" required
                    className="pt-input"
                    style={{ paddingLeft: 42 }}
                  />
                </div>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    style={{
                      background: 'var(--pt-rose-50)', border: '1px solid var(--pt-rose-100)',
                      borderRadius: 'var(--radius-md)', padding: '10px 14px',
                      fontSize: 13, color: 'var(--pt-rose-600)',
                    }}
                  >
                    {error}
                  </motion.div>
                )}
              </AnimatePresence>

              <button type="submit" disabled={loading} className="pt-btn-primary" style={{ width: '100%', marginTop: 4 }}>
                Sign In <ArrowRight size={16} />
              </button>
            </form>
          </motion.div>
        </div>
      </div>
    </>
  )
}