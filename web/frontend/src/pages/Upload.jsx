import { useState, useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDropzone } from 'react-dropzone'
import { supabase } from '../lib/supabase'
import { transcribeAudio, generateNotes } from '../lib/api'
import { motion, AnimatePresence } from 'framer-motion'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import Loader from '../components/Loader'
import { Upload as UploadIcon, FileAudio, X, Sparkles, ArrowRight, CheckCircle2 } from 'lucide-react'

const STEPS_INFO = [
  { n: '01', label: 'Upload file', desc: 'MP3, WAV, MP4, WebM, M4A or OGG up to 500 MB' },
  { n: '02', label: 'Whisper transcribes', desc: 'Every word captured with timestamps' },
  { n: '03', label: 'Llama generates notes', desc: 'Actions, decisions, keywords, people' },
]

export default function Upload({ user }) {
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [step, setStep] = useState('idle')
  const [error, setError] = useState('')
  const navigate = useNavigate()

  const onDrop = useCallback((accepted) => {
    if (accepted.length > 0) {
      setFile(accepted[0])
      setError('')
      const name = accepted[0].name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ')
      setTitle(name || 'Meeting ' + new Date().toLocaleDateString())
    }
  }, [])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'audio/*': ['.mp3', '.wav', '.m4a', '.ogg', '.webm'], 'video/*': ['.mp4', '.webm', '.mov'] },
    maxFiles: 1,
    maxSize: 500 * 1024 * 1024,
  })

  const formatSize = (b) => b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`

  const handleProcess = async () => {
    if (!file) return
    setError('')
    try {
      setStep('transcribing')
      const session = await supabase.auth.getSession()
      const token = session.data?.session?.access_token || ''
      const transcription = await transcribeAudio(file, token)
      if (!transcription.segments?.length) throw new Error('No speech detected in the audio')

      setStep('generating')
      const notes = await generateNotes(transcription.full_text, transcription.segments, token)

      setStep('uploading')
      const { data: meeting, error: dbError } = await supabase.from('meetings').insert({
        user_id: user.id,
        title: title || 'Untitled Meeting',
        transcript: transcription.segments,
        notes,
        word_count: transcription.word_count || 0,
        status: 'completed',
      }).select().single()
      if (dbError) throw new Error(dbError.message)

      setStep('done')
      setTimeout(() => navigate(`/meeting/${meeting.id}`), 400)
    } catch (err) {
      setError(err.message || 'Something went wrong')
      setStep('idle')
    }
  }

  const loaderText = { transcribing: 'Transcribing with Whisper AI…', generating: 'Generating meeting notes…', uploading: 'Saving your meeting…' }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar user={user} />

      <AnimatePresence>
        {step !== 'idle' && step !== 'done' && <Loader text={loaderText[step]} />}
      </AnimatePresence>

      <main style={{ flex: 1, maxWidth: 1100, margin: '0 auto', width: '100%', padding: '36px 24px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 28, alignItems: 'start' }}
          className="upload-grid">

          {/* ── Left: form ── */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>

            {/* Header */}
            <div style={{ marginBottom: 28 }}>
              <span style={{
                display: 'inline-block', padding: '4px 12px',
                background: 'var(--pt-amber-100)', borderRadius: 'var(--radius-full)',
                fontSize: 11, fontWeight: 700, letterSpacing: '0.08em',
                color: 'var(--pt-amber-600)', marginBottom: 12, textTransform: 'uppercase',
              }}>AI Upload Studio</span>
              <h1 style={{
                fontFamily: 'var(--font-display)', fontSize: 34, fontWeight: 700,
                color: 'var(--pt-slate-900)', lineHeight: 1.2, marginBottom: 8,
              }}>Upload Meeting</h1>
              <p style={{ fontSize: 14, color: 'var(--pt-slate-400)' }}>
                Drag in a recording — get a full transcript and smart notes in seconds.
              </p>
            </div>

            {/* Title field */}
            <div className="pt-card" style={{ padding: '22px 24px', marginBottom: 20 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 10 }}>
                Meeting title
              </label>
              <input
                type="text" value={title} onChange={e => setTitle(e.target.value)}
                placeholder="e.g. Weekly Standup, Client Call…"
                className="pt-input"
              />
            </div>

            {/* Drop zone */}
            <div
              {...getRootProps()}
              style={{
                border: `2px dashed ${isDragActive ? 'var(--pt-amber-400)' : file ? 'var(--pt-emerald-600)' : 'var(--pt-slate-200)'}`,
                borderRadius: 'var(--radius-xl)',
                padding: '40px 24px',
                textAlign: 'center',
                cursor: 'pointer',
                background: isDragActive ? 'var(--pt-amber-50)' : file ? 'var(--pt-emerald-50)' : 'var(--surface-card)',
                transition: 'all 0.2s',
                marginBottom: 16,
              }}
            >
              <input {...getInputProps()} />

              {file ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
                  <div style={{
                    width: 48, height: 48, borderRadius: 12,
                    background: 'var(--pt-emerald-100)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <FileAudio size={22} style={{ color: 'var(--pt-emerald-700)' }} />
                  </div>
                  <div style={{ textAlign: 'left' }}>
                    <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--pt-slate-800)' }}>{file.name}</p>
                    <p style={{ fontSize: 12, color: 'var(--pt-slate-400)', marginTop: 2 }}>{formatSize(file.size)}</p>
                  </div>
                  <button
                    onClick={e => { e.stopPropagation(); setFile(null) }}
                    style={{
                      width: 30, height: 30, borderRadius: 8, border: 'none', cursor: 'pointer',
                      background: 'rgba(0,0,0,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: 'var(--pt-slate-500)',
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : (
                <>
                  <div style={{
                    width: 56, height: 56, margin: '0 auto 16px',
                    background: 'var(--pt-slate-100)',
                    borderRadius: 'var(--radius-lg)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <UploadIcon size={24} style={{ color: isDragActive ? 'var(--pt-amber-500)' : 'var(--pt-slate-400)' }} />
                  </div>
                  <p style={{ fontSize: 15, fontWeight: 600, color: 'var(--pt-slate-700)', marginBottom: 6 }}>
                    {isDragActive ? 'Drop to upload' : 'Drag & drop your recording'}
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--pt-slate-400)', marginBottom: 16 }}>
                    MP3 · WAV · MP4 · WebM · M4A · OGG — max 500 MB
                  </p>
                  <button style={{
                    padding: '8px 20px', borderRadius: 'var(--radius-md)',
                    border: '1.5px solid var(--pt-slate-200)',
                    background: 'var(--surface-card)',
                    fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-600)',
                    cursor: 'pointer',
                  }}>Browse files</button>
                </>
              )}
            </div>

            <AnimatePresence>
              {error && (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  style={{
                    background: 'var(--pt-rose-50)', border: '1px solid var(--pt-rose-100)',
                    borderRadius: 'var(--radius-md)', padding: '10px 14px',
                    fontSize: 13, color: 'var(--pt-rose-600)', marginBottom: 16,
                  }}>{error}</motion.div>
              )}
            </AnimatePresence>

            <button
              onClick={handleProcess}
              disabled={!file || step !== 'idle'}
              className="pt-btn-primary"
              style={{ width: '100%', fontSize: 15, padding: '14px 24px' }}
            >
              <Sparkles size={17} /> Generate Transcript & Notes <ArrowRight size={17} />
            </button>
          </motion.div>

          {/* ── Right: info panel ── */}
          <motion.div
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.15 }}
            className="upload-sidebar"
          >
            {/* Hero image */}
            <div style={{
              borderRadius: 'var(--radius-lg)',
              overflow: 'hidden',
              marginBottom: 20,
              height: 160,
              position: 'relative',
            }}>
              <img
                src="https://images.unsplash.com/photo-1557804506-669a67965ba0?w=400&q=70&auto=format&fit=crop"
                alt="Audio recording"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <div style={{
                position: 'absolute', inset: 0,
                background: 'linear-gradient(135deg, rgba(12,17,23,0.5) 0%, rgba(12,17,23,0.1) 100%)',
              }} />
              <div style={{ position: 'absolute', bottom: 14, left: 16 }}>
                <p style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: '#fff' }}>
                  From audio to insights
                </p>
                <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>powered by Whisper + Llama</p>
              </div>
            </div>

            {/* Steps */}
            <div className="pt-card" style={{ padding: '20px 22px' }}>
              <p style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--pt-slate-400)', marginBottom: 18 }}>
                How it works
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {STEPS_INFO.map(({ n, label, desc }) => (
                  <div key={n} style={{ display: 'flex', gap: 14 }}>
                    <span style={{
                      fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700,
                      color: 'var(--pt-amber-500)',
                      flexShrink: 0, paddingTop: 2,
                    }}>{n}</span>
                    <div>
                      <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--pt-slate-800)', marginBottom: 2 }}>{label}</p>
                      <p style={{ fontSize: 12, color: 'var(--pt-slate-400)', lineHeight: 1.5 }}>{desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Tip */}
            <div style={{
              marginTop: 16, padding: '14px 18px',
              background: 'var(--pt-amber-50)',
              border: '1px solid var(--pt-amber-200)',
              borderRadius: 'var(--radius-md)',
              fontSize: 12, color: 'var(--pt-amber-700)', lineHeight: 1.6,
            }}>
              <strong>Tip:</strong> For best results, use clear audio with minimal background noise. Mono or stereo both work.
            </div>
          </motion.div>
        </div>
      </main>

      <Footer />
    </div>
  )
}