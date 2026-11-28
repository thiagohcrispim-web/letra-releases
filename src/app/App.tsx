import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Layout } from './Layout'
import { Library } from '@features/library/Library'
import { Preview } from '@features/preview/Preview'
import { Collections } from '@features/collections/Collections'
import { Activation } from '@features/activation/Activation'
import { Health } from '@features/health/Health'
import { Online } from '@features/online/Online'
import { Studio } from '@features/studio/Studio'
import { Converter } from '@features/converter/Converter'
import { Settings } from '@features/settings/Settings'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'

function AppRoutes() {
  const { theme, setTheme } = useStore()

  useEffect(() => {
    const applyTheme = () => {
      const root = document.documentElement
      if (theme === 'system') {
        root.removeAttribute('data-theme')
      } else {
        root.setAttribute('data-theme', theme)
      }
    }
    applyTheme()

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = () => {
      if (theme === 'system') applyTheme()
    }
    mediaQuery.addEventListener('change', handler)
    return () => mediaQuery.removeEventListener('change', handler)
  }, [theme])

  useEffect(() => {
    invokeSafe<string>(COMMANDS.get_version).then((v) => {
      console.log(`Letra v${v} loaded`)
    }).catch(console.error)
  }, [])

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Library />} />
          <Route path="preview" element={<Preview />} />
          <Route path="collections" element={<Collections />} />
          <Route path="activation" element={<Activation />} />
          <Route path="health" element={<Health />} />
          <Route path="online" element={<Online />} />
          <Route path="studio" element={<Studio />} />
          <Route path="converter" element={<Converter />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export function App() {
  return <AppRoutes />
}