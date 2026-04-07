import { useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDropzone } from 'react-dropzone'
import { supabase } from '../lib/supabase'
import { transcribeAudio, generateNotes } from '../lib/api'
import { motion, AnimatePresence } from 'framer-motion'
import Navbar from '../components/Navbar'
import Loader from '../components/Loader'
import { Upload as UploadIcon, FileAudio, X, Sparkles } from 'lucide-react'

export default function Upload({ user }) {
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [step, setStep] = useState('idle') // idle | uploading | transcribing | generating | done
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const navigate = useNavigate()

  const onDrop = useCallback((accepted) => {
    if (accepted.length > 0) {
      setFile(accepted[0])
      setError('')
      // Auto-generate title from filename
      const name = accepted[0].name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ')
      setTitle(name || 'Meeting ' + new Date().toLocaleDateString())
    }
  }, [])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'audio/*': ['.mp3', '.wav', '.m4a', '.ogg', '.webm'],
      'video/*': ['.mp4', '.webm', '.mov'],
    },
    maxFiles: 1,
    maxSize: 500 * 1024 * 1024, // 500MB
  })

  const formatSize = (bytes) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }

  const handleProcess = async () => {
    if (!file) return
    setError('')

    try {
      // Step 1: Transcribe
      setStep('transcribing')
      setProgress('Transcribing audio with Whisper AI...')

      const session = await supabase.auth.getSession()
      const token = session.data?.session?.access_token || ''

      const transcription = await transcribeAudio(file, token)

      if (!transcription.segments || transcription.segments.length === 0) {
        throw new Error('No speech detected in the audio')
      }

      // Step 2: Generate Notes
      setStep('generating')
      setProgress('Generating AI notes...')

      const notes = await generateNotes(
        transcription.full_text,
        transcription.segments,
        token
      )

      // Step 3: Save to Supabase
      setStep('uploading')
      setProgress('Saving meeting...')

      const { data: meeting, error: dbError } = await supabase
        .from('meetings')
        .insert({
          user_id: user.id,
          title: title || 'Untitled Meeting',
          transcript: transcription.segments,
          notes: notes,
          word_count: transcription.word_count || 0,
          status: 'completed',
        })
        .select()
        .single()

      if (dbError) throw new Error(dbError.message)

      setStep('done')
      // Navigate to meeting detail
      setTimeout(() => navigate(`/meeting/${meeting.id}`), 500)

    } catch (err) {
      setError(err.message || 'Something went wrong')
      setStep('idle')
    }
  }

  const loaderTexts = {
    transcribing: 'Transcribing audio with Whisper AI...',
    generating: 'Generating intelligent meeting notes...',
    uploading: 'Saving your meeting...',
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={user} />

      <AnimatePresence>
        {step !== 'idle' && step !== 'done' && (
          <Loader text={loaderTexts[step] || progress} />
        )}
      </AnimatePresence>

      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <h1 className="text-2xl font-bold text-slate-800 mb-2">Upload Meeting</h1>
          <p className="text-slate-500 text-sm mb-8">Upload an audio or video file to generate transcript and AI notes</p>

          {/* Title */}
          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-700 mb-2">Meeting Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Weekly Standup, Client Call..."
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all"
            />
          </div>

          {/* Dropzone */}
          <div
            {...getRootProps()}
            className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all ${
              isDragActive
                ? 'border-blue-500 bg-blue-50'
                : file
                ? 'border-green-300 bg-green-50'
                : 'border-slate-300 bg-white hover:border-blue-400 hover:bg-blue-50/50'
            }`}
          >
            <input {...getInputProps()} />

            {file ? (
              <div className="flex items-center justify-center gap-4">
                <div className="w-14 h-14 rounded-xl bg-green-100 flex items-center justify-center">
                  <FileAudio size={28} className="text-green-600" />
                </div>
                <div className="text-left">
                  <p className="font-semibold text-slate-800 text-sm">{file.name}</p>
                  <p className="text-slate-500 text-xs mt-0.5">{formatSize(file.size)}</p>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); setFile(null) }}
                  className="p-2 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition-all"
                >
                  <X size={18} />
                </button>
              </div>
            ) : (
              <>
                <UploadIcon size={40} className="mx-auto text-slate-400 mb-4" />
                <p className="font-semibold text-slate-700">
                  {isDragActive ? 'Drop your file here' : 'Drag & drop audio or video file'}
                </p>
                <p className="text-slate-400 text-sm mt-2">MP3, WAV, MP4, WebM, M4A, OGG (max 500MB)</p>
                <button className="mt-4 px-5 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg text-sm font-medium text-slate-700 transition-all">
                  Browse Files
                </button>
              </>
            )}
          </div>

          {/* Error */}
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-4 bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-xl"
            >
              {error}
            </motion.div>
          )}

          {/* Process Button */}
          <button
            onClick={handleProcess}
            disabled={!file || step !== 'idle'}
            className="w-full mt-6 flex items-center justify-center gap-2 py-4 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-lg shadow-blue-200 transition-all disabled:opacity-40 disabled:cursor-not-allowed text-base"
          >
            <Sparkles size={20} />
            Generate Transcript & Notes
          </button>

          {/* Info */}
          <div className="mt-6 bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-700">
            <strong>How it works:</strong>
            <ol className="mt-2 space-y-1 list-decimal list-inside text-blue-600">
              <li>Upload your meeting audio or video</li>
              <li>Whisper AI transcribes every word</li>
              <li>Llama 3.3 70B generates smart notes, action items & summaries</li>
            </ol>
          </div>
        </motion.div>
      </div>
    </div>
  )
}
