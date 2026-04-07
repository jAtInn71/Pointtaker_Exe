import { useState, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { AnimatePresence } from 'framer-motion'
import Loader from './components/Loader'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Dashboard from './pages/Dashboard'
import Upload from './pages/Upload'
import MeetingDetail from './pages/MeetingDetail'
import MeetingBot from './pages/MeetingBot'

function ProtectedRoute({ user, children }) {
  if (!user) return <Navigate to="/login" replace />
  return children
}

export default function App() {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Check current session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user || null)
      setLoading(false)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null)
    })

    return () => subscription.unsubscribe()
  }, [])

  if (loading) {
    return <Loader text="Loading PointTaker..." />
  }

  return (
    <BrowserRouter>
      <AnimatePresence mode="wait">
        <Routes>
          <Route path="/login" element={user ? <Navigate to="/dashboard" /> : <Login />} />
          <Route path="/signup" element={user ? <Navigate to="/dashboard" /> : <Signup />} />
          <Route path="/dashboard" element={
            <ProtectedRoute user={user}><Dashboard user={user} /></ProtectedRoute>
          } />
          <Route path="/upload" element={
            <ProtectedRoute user={user}><Upload user={user} /></ProtectedRoute>
          } />
          <Route path="/meeting/:id" element={
            <ProtectedRoute user={user}><MeetingDetail user={user} /></ProtectedRoute>
          } />
          <Route path="/bot" element={
            <ProtectedRoute user={user}><MeetingBot user={user} /></ProtectedRoute>
          } />
          <Route path="*" element={<Navigate to={user ? '/dashboard' : '/login'} />} />
        </Routes>
      </AnimatePresence>
    </BrowserRouter>
  )
}
