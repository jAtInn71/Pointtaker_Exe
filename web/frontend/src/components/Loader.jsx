import { motion, AnimatePresence } from 'framer-motion'

export default function Loader({ text = 'Loading...' }) {
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 120,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(246, 249, 251, 0.78)',
          backdropFilter: 'blur(6px)',
          WebkitBackdropFilter: 'blur(6px)',
        }}
      >
        <motion.div
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          style={{
            minWidth: 260,
            maxWidth: 360,
            padding: '20px 24px',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--pt-slate-200)',
            background: 'var(--surface-card)',
            boxShadow: 'var(--shadow-md)',
            textAlign: 'center',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'center', gap: 7, marginBottom: 12 }}>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: i === 1 ? 'var(--pt-amber-400)' : 'var(--pt-slate-300)',
                  animation: 'bounce-dot 1.2s ease-in-out infinite',
                  animationDelay: `${i * 0.15}s`,
                }}
              />
            ))}
          </div>

          <p style={{ fontSize: 13, color: 'var(--pt-slate-600)', fontWeight: 600 }}>{text}</p>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}
