import { useEffect, useState } from 'react'
import { FirstRun, ONBOARDING_KEY } from './FirstRun/FirstRun'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Layout } from './Layout'
import { Library } from '@features/library/Library'
import { Preview } from '@features/preview/Preview'
import { Collections } from '@features/collections/Collections'
import { Activation } from '@features/activation/Activation'
import { Health } from '@features/health/Health'
import { Online } from '@features/online/Online'
import { StudioView } from './StudioView'
import { Converter } from '@features/converter/Converter'
import { Settings } from '@features/settings/Settings'
import { useStore, type IndexingStatus } from '@lib/store'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import { groupIndexedFaces, type IndexedFace } from '@lib/library'
import type { Folder } from '@lib/store'
import { refreshHealthIssues } from '@lib/health'
import { LIBRARY_CHANGED } from '@lib/trash'
import { runFirstAutoCollections } from '@lib/autoCollections'
import { FontInfoPage } from '@features/fontinfo/FontInfoPage'
import { McpPage } from '@features/mcp/McpPage'

// Carregamentos podem se sobrepor (fim da indexação + ativação): só o mais recente vale.
let loadSeq = 0
async function loadLibrary() {
  const seq = ++loadSeq
  const [rows, folders, entries] = await Promise.all([
    invokeSafe<IndexedFace[]>(COMMANDS.list_library_faces),
    invokeSafe<Folder[]>(COMMANDS.list_folders),
    invokeSafe<Array<{ face_id: number; active: boolean; pinned: boolean }>>(COMMANDS.list_activation_entries),
    useStore.getState().refreshCollections(),
    useStore.getState().refreshTags(),
  ])
  if (seq !== loadSeq) return
  refreshHealthIssues()
  const active = new Set(entries.filter((entry) => entry.active).map((entry) => entry.face_id))
  const grouped = groupIndexedFaces(rows, active)
  useStore.setState({ folders, families: grouped.families, favoriteFaceIds: grouped.favorites,
    activeFaceIds: active, pinnedFaceIds: new Set(entries.filter((entry) => entry.pinned).map((entry) => entry.face_id)) })
  runFirstAutoCollections().catch(console.error)
}

function AppRoutes() {
  const theme = useStore((s) => s.theme)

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
    const unlisteners: Array<() => void> = []
    loadLibrary().catch((error) => useStore.setState({ activationError: String(error) }))
    // Recarrega quando a indexação termina e quando o núcleo restaura as fontes fixadas.
    createEventListener<IndexingStatus>('indexing-progress', (event) => {
      useStore.setState({ indexing: event.payload })
      if (!event.payload.running) {
        loadLibrary().catch(console.error)
        // Fonte por imagem já usada: guarda o desenho das fontes novas, em segundo plano.
        invokeSafe<{ done: number; total: number; building: boolean }>(COMMANDS.shapes_status).then((s) => {
          if (s.done > 0 && s.done < s.total && !s.building) return invokeSafe(COMMANDS.shapes_build)
        }).catch(console.error)
      }
    }).then((fn) => unlisteners.push(fn)).catch(console.error)
    const onChanged = () => { loadLibrary().catch(console.error) }
    window.addEventListener(LIBRARY_CHANGED, onChanged)
    unlisteners.push(() => window.removeEventListener(LIBRARY_CHANGED, onChanged))
    // Sync (Fase 12): chegou coleção/tag/favorito de outro PC.
    createEventListener<{ received: number }>('sync-changed', (event) => {
      if (event.payload.received > 0) loadLibrary().catch(console.error)
    }).then((fn) => unlisteners.push(fn)).catch(console.error)
    createEventListener('activation-changed', () => {
      loadLibrary().catch(console.error)
    }).then((fn) => unlisteners.push(fn)).catch(console.error)
    invokeSafe<string>(COMMANDS.get_version).then((v) => {
      console.log(`Letra v${v} loaded`)
    }).catch(console.error)
    return () => unlisteners.forEach((fn) => fn())
  }, [])

  // Primeira abertura em tela cheia antes da interface; 'loading' evita piscar a biblioteca.
  const [firstRun, setFirstRun] = useState<'loading' | 'yes' | 'no'>('loading')
  useEffect(() => {
    invokeSafe<Record<string, string>>(COMMANDS.get_settings)
      .then((s) => setFirstRun(s[ONBOARDING_KEY] === 'true' ? 'no' : 'yes'))
      .catch(() => setFirstRun('no'))
  }, [])
  if (firstRun === 'loading') return null
  if (firstRun === 'yes') return <FirstRun onDone={() => setFirstRun('no')} />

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
          <Route path="converter" element={<Converter />} />
          <Route path="settings" element={<Settings />} />
          <Route path="font-info" element={<FontInfoPage />} />
          <Route path="mcp" element={<McpPage />} />
        </Route>
        <Route path="/studio" element={<StudioView />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export function App() {
  return <AppRoutes />
}
