import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { motion, AnimatePresence } from 'framer-motion'
import Loader from '../components/Loader'
import { Mail, Lock, User, ArrowRight, Mic, FileText, Zap } from 'lucide-react'

const STEPS = [
  { icon: Mic,      label: 'Upload or go live',         desc: 'MP3, MP4, WAV — or connect to Google Meet' },
  { icon: Zap,      label: 'AI does the heavy lifting',  desc: 'Whisper transcribes. Llama 3.3 structures it.' },
  { icon: FileText, label: 'Clear notes in seconds',     desc: 'Actions, decisions, summaries, keywords.' },
]

export default function Signup() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  const handleSignup = async (e) => {
    e.preventDefault()
    setError('')
    if (password !== confirm) { setError('Passwords do not match'); return }
    if (password.length < 6) { setError('Password must be at least 6 characters'); return }
    setLoading(true)
    const { error: err } = await supabase.auth.signUp({
      email, password,
      options: { data: { full_name: name } },
    })
    if (err) { setError(err.message); setLoading(false) }
    else navigate('/dashboard')
  }

  return (
    <>
      <AnimatePresence>{loading && <Loader text="Creating your account…" />}</AnimatePresence>

      <div style={{ display: 'flex', minHeight: '100vh', fontFamily: 'var(--font-body)' }}>

        {/* ── Form side ── */}
        <div style={{
          flex: 1,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '40px 24px',
          background: 'var(--surface-base)',
        }}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            style={{ width: '100%', maxWidth: 420 }}
          >
            {/* Wordmark */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 40 }}>
              <div style={{
                width: 34, height: 34, background: 'var(--pt-slate-900)',
                borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center',
                position: 'relative', overflow: 'hidden',
              }}>
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: 'var(--pt-amber-400)' }} />
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 700, color: '#fff' }}>PT</span>
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15, color: 'var(--pt-slate-900)' }}>PointTaker</span>
            </div>

            <div style={{ marginBottom: 32 }}>
              <p style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--pt-amber-600)', marginBottom: 10 }}>
                Get started free
              </p>
              <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, color: 'var(--pt-slate-900)', lineHeight: 1.25 }}>
                Create your account
              </h1>
              <p style={{ fontSize: 14, color: 'var(--pt-slate-400)', marginTop: 8 }}>
                Already have one?{' '}
                <Link to="/login" style={{ color: 'var(--pt-amber-600)', fontWeight: 600, textDecoration: 'none' }}>Sign in →</Link>
              </p>
            </div>

            <form onSubmit={handleSignup} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {[
                { label: 'Full name', type: 'text', value: name, set: setName, ph: 'John Doe', Icon: User },
                { label: 'Email address', type: 'email', value: email, set: setEmail, ph: 'you@company.com', Icon: Mail },
                { label: 'Password', type: 'password', value: password, set: setPassword, ph: 'Min 6 characters', Icon: Lock },
                { label: 'Confirm password', type: 'password', value: confirm, set: setConfirm, ph: 'Re-enter password', Icon: Lock },
              ].map(({ label, type, value, set, ph, Icon }) => (
                <div key={label}>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 7 }}>{label}</label>
                  <div style={{ position: 'relative' }}>
                    <Icon size={15} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--pt-slate-400)' }} />
                    <input type={type} value={value} onChange={e => set(e.target.value)}
                      placeholder={ph} required className="pt-input" style={{ paddingLeft: 42 }} />
                  </div>
                </div>
              ))}

              <AnimatePresence>
                {error && (
                  <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    style={{
                      background: 'var(--pt-rose-50)', border: '1px solid var(--pt-rose-100)',
                      borderRadius: 'var(--radius-md)', padding: '10px 14px',
                      fontSize: 13, color: 'var(--pt-rose-600)',
                    }}>{error}</motion.div>
                )}
              </AnimatePresence>

              <button type="submit" disabled={loading} className="pt-btn-primary" style={{ width: '100%', marginTop: 4 }}>
                Create Account <ArrowRight size={16} />
              </button>
            </form>
          </motion.div>
        </div>

        {/* ── Right feature panel ── */}
        <motion.div
          initial={{ opacity: 0, x: 30 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.6 }}
          style={{
            flex: '0 0 42%',
            background: 'var(--pt-slate-900)',
            display: 'flex', flexDirection: 'column', justifyContent: 'center',
            padding: '48px 52px',
            position: 'relative', overflow: 'hidden',
          }}
          className="hide-on-mobile"
        >
          <div style={{
            position: 'absolute', inset: 0,
            backgroundImage: `radial-gradient(circle at 70% 30%, rgba(245,166,35,0.10) 0%, transparent 55%)`,
            pointerEvents: 'none',
          }} />
          <div style={{
            position: 'absolute', inset: 0,
            backgroundImage: `linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px),
                               linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)`,
            backgroundSize: '36px 36px',
            pointerEvents: 'none',
          }} />

          <div style={{ position: 'relative', zIndex: 1 }}>
            <div style={{
              display: 'inline-block', padding: '5px 14px',
              background: 'rgba(245,166,35,0.15)', borderRadius: 'var(--radius-full)',
              fontSize: 11, fontWeight: 700, letterSpacing: '0.08em',
              color: 'var(--pt-amber-400)', marginBottom: 24, textTransform: 'uppercase',
            }}>How it works</div>

            <h2 style={{
              fontFamily: 'var(--font-display)',
              fontSize: 34, fontWeight: 700, color: '#fff', lineHeight: 1.25, marginBottom: 40,
            }}>
              From raw recording<br />
              <span style={{ color: 'var(--pt-amber-400)' }}>to clear notes.</span>
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
              {STEPS.map(({ icon: Icon, label, desc }, i) => (
                <motion.div
                  key={label}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.25 + i * 0.1 }}
                  style={{ display: 'flex', gap: 16 }}
                >
                  <div style={{
                    width: 40, height: 40, flexShrink: 0,
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: 10,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Icon size={18} style={{ color: 'var(--pt-amber-400)' }} />
                  </div>
                  <div>
                    <p style={{ fontSize: 14, fontWeight: 600, color: '#fff', marginBottom: 4 }}>{label}</p>
                    <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', lineHeight: 1.6 }}>{desc}</p>
                  </div>
                </motion.div>
              ))}
            </div>

            {/* Screenshot mockup strip */}
            <div style={{ marginTop: 48, borderRadius: 'var(--radius-lg)', overflow: 'hidden', position: 'relative' }}>
              <img
                src="https://images.unsplash.com/photo-1600880292203-757bb62b4baf?w=600&q=70&auto=format&fit=crop"
                alt="Team collaboration"
                style={{ width: '100%', height: 140, objectFit: 'cover', opacity: 0.3, filter: 'grayscale(30%)' }}
              />
              <div style={{
                position: 'absolute', inset: 0,
                background: 'linear-gradient(to right, var(--pt-slate-900) 0%, transparent 40%, var(--pt-slate-900) 100%)',
              }} />
            </div>
          </div>
        </motion.div>
      </div>
    </>
  )
}