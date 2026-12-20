import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppShell } from '@/components/AppShell'
import { ToastProvider, Empty, Button } from '@/components/ui'
import { useAuth } from '@/hooks/useAuth'
import { isConfigured } from '@/lib/supabase'

import Home from '@/pages/Home'
import ReadHistory from '@/pages/ReadHistory'
import Explore from '@/pages/Explore'
import Journeys from '@/pages/Journeys'
import JourneyDetail from '@/pages/JourneyDetail'
import Library from '@/pages/Library'
import PlaylistDetail from '@/pages/PlaylistDetail'
import SeriesDetail from '@/pages/SeriesDetail'
import IssueDetail from '@/pages/IssueDetail'
import CharacterDetail from '@/pages/CharacterDetail'
import BookDetail from '@/pages/BookDetail'
import ArcDetail from '@/pages/ArcDetail'
import Settings from '@/pages/Settings'
import ImportOrder from '@/pages/ImportOrder'
import Auth from '@/pages/Auth'

/** Views that read or write user data require a session. */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const loc = useLocation()
  if (loading) {
    return (
      <div className="px-4 py-10 lg:px-8">
        <div className="skeleton h-7 w-48 rounded" />
        <div className="skeleton mt-4 h-40 w-full rounded-xl" />
      </div>
    )
  }
  if (!user) return <Navigate to="/signin" replace state={{ from: loc.pathname }} />
  return <>{children}</>
}

function NotConfigured() {
  return (
    <Empty
      title="Storyline is not configured"
      body={
        <>
          This build has no Supabase URL or publishable key, so there is nothing to
          read from. Set <code className="text-ink-2">VITE_SUPABASE_URL</code> and{' '}
          <code className="text-ink-2">VITE_SUPABASE_PUBLISHABLE_KEY</code> and rebuild.
        </>
      }
    />
  )
}

export default function App() {
  if (!isConfigured) {
    return <div className="min-h-dvh"><NotConfigured /></div>
  }
  return (
    <ToastProvider>
      <Routes>
        <Route path="/signin" element={<Auth />} />
        <Route
          path="*"
          element={
            <AppShell>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/explore" element={<Explore />} />
                <Route path="/journeys" element={<Journeys />} />
                <Route path="/journeys/:slug" element={<JourneyDetail />} />
                <Route path="/series/:slug" element={<SeriesDetail />} />
                <Route path="/issue/:id" element={<IssueDetail />} />
                <Route path="/character/:slug" element={<CharacterDetail />} />
                <Route path="/book/:key" element={<BookDetail />} />
                <Route path="/arc/:slug" element={<ArcDetail />} />
                <Route path="/history" element={<RequireAuth><ReadHistory /></RequireAuth>} />
                <Route path="/library" element={<RequireAuth><Library /></RequireAuth>} />
                {import.meta.env.DEV ? <Route path="/library-preview" element={<Library preview />} /> : null}
                <Route path="/playlist/:id" element={<RequireAuth><PlaylistDetail /></RequireAuth>} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/import" element={<RequireAuth><ImportOrder /></RequireAuth>} />
                {/* Dev-only, like /library-preview: the matcher reads public catalog
                    tables, so the whole review screen can be exercised without an
                    account. Saving still needs one and the page already says so. */}
                {import.meta.env.DEV ? <Route path="/import-preview" element={<ImportOrder />} /> : null}
                <Route
                  path="*"
                  element={
                    <Empty
                      title="Page not found"
                      body="That link does not go anywhere in Storyline."
                      action={<Button onClick={() => { window.location.href = '/' }}>Back to Home</Button>}
                    />
                  }
                />
              </Routes>
            </AppShell>
          }
        />
      </Routes>
    </ToastProvider>
  )
}
