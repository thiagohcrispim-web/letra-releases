import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  LayoutDashboard, Search, Layers, Zap,
  Wrench, Settings, ChevronLeft, ChevronRight, Sun, Moon, Monitor,
  Type, Activity, GitCompare, Maximize2, Sparkles, X
} from 'lucide-react'
import { Button } from '@components/Button'
import { useStore, type Collection } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { CommandPalette } from './CommandPalette'
import { Onboarding, ONBOARDING_KEY } from './Onboarding'
import { UpdateNotice } from './UpdateNotice'
import { FamilyPanel } from '@features/library/FamilyPanel'
import { PREVIEW_PRESETS } from '@features/library/filtering'
import './layout.css'

const NAV_ITEMS = [
  { path: '/', label: 'Biblioteca', icon: LayoutDashboard, shortcut: '1' },
  { path: '/preview', label: 'Prévia', icon: Maximize2, shortcut: 'P' },
  { path: '/collections', label: 'Coleções', icon: Layers, shortcut: '2' },
  { path: '/activation', label: 'Ativação', icon: Zap, shortcut: '3' },
  { path: '/health', label: 'Saúde', icon: Activity, shortcut: '4' },
  { path: '/online', label: 'Online', icon: GitCompare, shortcut: '5' },
  { path: '/studio', label: 'Studio', icon: Type, shortcut: 'E' },
  { path: '/converter', label: 'Converter', icon: Wrench, shortcut: '6' },
  { path: '/settings', label: 'Ajustes', icon: Settings, shortcut: ',' },
] as const


export function Layout() {
  const {
    sidebarCollapsed,
    toggleSidebar,
    theme,
    setTheme,
    activeFaceIds,
    families,
    rightPanelOpen,
    activationError,
    searchQuery,
    setSearchQuery,
    previewText,
    setPreviewText,
    previewSize,
    setPreviewSize,
  } = useStore()
  const location = useLocation()
  const navigate = useNavigate()
  const searchRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef<HTMLInputElement>(null)
  const customPreviewTexts = useStore((s) => s.customPreviewTexts)
  const onPresetChoice = (value: string) => {
    const { setCustomPreviewTexts } = useStore.getState()
    if (value.startsWith('t:')) setPreviewText(value.slice(2))
    else if (value === 'save') setCustomPreviewTexts([previewText, ...customPreviewTexts].slice(0, 20))
    else if (value === 'remove') setCustomPreviewTexts(customPreviewTexts.filter((t) => t !== previewText))
  }
  // Apresentação só na primeira abertura (a chave fica nas configurações do banco).
  const [showOnboarding, setShowOnboarding] = useState(false)
  useEffect(() => {
    invokeSafe<Record<string, string>>(COMMANDS.get_settings)
      .then((s) => { if (s[ONBOARDING_KEY] !== 'true') setShowOnboarding(true) })
      .catch(() => {})
  }, [])

  // Ctrl+F, ou começar a digitar fora de um campo, leva para a busca da Biblioteca.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        // Busca unificada: Biblioteca · Google · Fontsource (+ atalho para o DaFont).
        e.preventDefault()
        const q = useStore.getState().searchQuery
        navigate(`/online?tab=all&q=${encodeURIComponent(q)}`)
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 't') {
        // Ctrl+T: editar o texto de prévia de todas as fontes.
        e.preventDefault()
        previewRef.current?.focus()
        previewRef.current?.select()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        if (location.pathname !== '/') navigate('/')
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && /\p{L}|\p{N}/u.test(e.key) && location.pathname === '/') {
        searchRef.current?.focus()
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        handleThemeToggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const activeCount = activeFaceIds.size
  const totalFonts = families.reduce((sum, f) => sum + f.faceCount, 0)

  const handleThemeToggle = () => {
    const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light'
    setTheme(next)
  }

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor

  return (
    <div className="flex h-screen bg-bg overflow-hidden">
      <a href="#conteudo" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('conteudo')?.focus() }}>Pular para o conteúdo</a>
      {/* Sidebar */}
      <aside
        className={clsx(
          'flex flex-col bg-bg-elevated border-r border-border transition-all duration-200',
          'relative z-10',
          sidebarCollapsed ? 'w-[64px]' : 'w-[280px]'
        )}
        aria-label="Navegação principal"
      >
        {/* Header da Sidebar */}
        <div className={clsx('flex items-center justify-between h-[56px] px-3 border-b border-border', 'transition-all duration-200')}>
          {!sidebarCollapsed && (
            <NavLink to="/" className="flex items-center gap-2 font-semibold text-lg text-fg" aria-label="Letra - Início">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent">
                <path d="M4 7V4h16v3" />
                <path d="M9 20h6" />
                <path d="M12 4v16" />
                <path d="M8 12h8" />
              </svg>
              <span>Letra</span>
            </NavLink>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
            className={clsx('flex-shrink-0', sidebarCollapsed && 'ml-auto')}
          >
            {sidebarCollapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </Button>
        </div>

        {/* Navegação Principal */}
        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-1" role="navigation" aria-label="Módulos principais">
          {NAV_ITEMS.map((item) => {
            const isActive = location.pathname === item.path || (item.path !== '/' && location.pathname.startsWith(item.path))
            const Icon = item.icon
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive: active }) => clsx(
                  'flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-fast',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
                  active
                    ? 'bg-accent-muted text-accent'
                    : 'text-fg-muted hover:bg-bg-hover hover:text-fg',
                  sidebarCollapsed && 'justify-center px-2'
                )}
                title={sidebarCollapsed ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon size={18} aria-hidden="true" />
                {!sidebarCollapsed && (
                  <>
                    <span className="truncate">{item.label}</span>
                    <kbd className="ml-auto px-1.5 py-0.5 text-xs text-subtle bg-bg-active rounded">{item.shortcut}</kbd>
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="border-t border-border pt-3 px-2" aria-hidden="true" />

        {!sidebarCollapsed && <SidebarCollections />}

      </aside>

      {/* Área Principal */}
      <main id="conteudo" tabIndex={-1} className="flex-1 flex flex-col overflow-hidden min-w-0 outline-none">
        {/* Header Superior */}
        <header className="app-header">
          <div className="app-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value)
                if (location.pathname !== '/') navigate('/')
              }}
              placeholder="Buscar fontes, designers, tags… (Ctrl+F)"
              aria-label="Buscar fontes"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="app-preview-controls">
            <input
              className="app-preview-text"
              value={previewText}
              onChange={(e) => setPreviewText(e.target.value)}
              ref={previewRef}
              placeholder="Texto de prévia (vazio = nome da fonte)"
              aria-label="Texto de prévia para todas as fontes (Ctrl+T)"
              title="Vale para todas as fontes. Ctrl+T para editar."
            />
            <select
              aria-label="Textos de prévia salvos"
              value=""
              onChange={(e) => onPresetChoice(e.target.value)}
            >
              <option value="">Aa ▾</option>
              <optgroup label="Prontos">
                {PREVIEW_PRESETS.map((p) => <option key={p.label} value={`t:${p.text}`}>{p.label}</option>)}
                <option value="t:">Nome da fonte</option>
              </optgroup>
              {customPreviewTexts.length > 0 && (
                <optgroup label="Meus textos">
                  {customPreviewTexts.map((t) => <option key={t} value={`t:${t}`}>{t.length > 40 ? `${t.slice(0, 40)}…` : t}</option>)}
                </optgroup>
              )}
              <optgroup label="Ações">
                {previewText.trim() && !customPreviewTexts.includes(previewText) && <option value="save">Salvar este texto</option>}
                {customPreviewTexts.includes(previewText) && <option value="remove">Remover este texto dos salvos</option>}
              </optgroup>
            </select>
            <label className="app-size">
              <span>{previewSize}pt</span>
              <input type="range" min={8} max={300} value={previewSize}
                onChange={(e) => setPreviewSize(Number(e.target.value))} aria-label="Tamanho da prévia" />
            </label>
            <Button variant="ghost" size="sm" onClick={handleThemeToggle}
              aria-label={`Tema: ${theme === 'dark' ? 'escuro' : theme === 'light' ? 'claro' : 'do sistema'} (Ctrl+Shift+L)`}
              title="Alternar tema (Ctrl+Shift+L)">
              <ThemeIcon size={18} />
            </Button>
          </div>
        </header>

        {/* Conteúdo */}
        <div className="flex-1 flex overflow-hidden relative">
          {activationError && <p role="alert" className="p-3 text-danger">{activationError}</p>}
          <div className="flex-1 min-w-0 overflow-hidden">
            <Outlet />
          </div>

          {/* Painel Lateral Direito */}
          <aside
            className={clsx(
              'fixed right-0 top-[56px] bottom-[40px] bg-bg-elevated border-l border-border shadow-lg transition-transform duration-200 z-30',
              'overflow-y-auto',
              rightPanelOpen ? 'translate-x-0' : 'translate-x-full',
              'w-[360px]'
            )}
            aria-label="Painel de detalhes"
          >
            {rightPanelOpen && <FamilyPanel />}
          </aside>
        </div>

        <StatusBar activeCount={activeCount} totalFonts={totalFonts} />
        <AdobeHint />
        <CommandPalette />
        <UpdateNotice />
        {showOnboarding && <Onboarding onClose={() => setShowOnboarding(false)} />}
      </main>
    </div>
  )
}

/** Coleções na barra lateral: clicar filtra a Biblioteca, soltar fontes adiciona, o interruptor ativa tudo. */
function SidebarCollections() {
  const collections = useStore((s) => s.collections)
  const smartCollections = useStore((s) => s.smartCollections)
  const activeCollectionId = useStore((s) => s.activeCollectionId)
  const activeSmartCollectionId = useStore((s) => s.activeSmartCollectionId)
  const activeFaceIds = useStore((s) => s.activeFaceIds)
  const navigate = useNavigate()
  const [dropId, setDropId] = useState<number | null>(null)
  const { showCollection, applySmartCollection, refreshCollections } = useStore.getState()

  const onDrop = async (collection: Collection, e: DragEvent) => {
    e.preventDefault()
    setDropId(null)
    const raw = e.dataTransfer.getData('application/x-letra-faces')
    if (!raw) return
    const ids = JSON.parse(raw) as number[]
    await Promise.all(ids.map((faceId) => invokeSafe(COMMANDS.add_face_to_collection, { collectionId: collection.id, faceId })))
    await refreshCollections()
  }

  const toggleCollection = async (collection: Collection, active: boolean) => {
    // Comando do núcleo: resolve os caminhos no banco e avisa o Windows uma vez só.
    await invokeSafe(active ? COMMANDS.activate_collection : COMMANDS.deactivate_collection, { collectionId: collection.id })
      .catch((err) => useStore.setState({ activationError: String(err) }))
    useStore.getState().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces))
    if (active) useStore.getState().checkAdobe()
  }

  return (
    <div className="side-section">
      <div className="side-section__title">
        <span>Coleções</span>
        <button type="button" onClick={() => navigate('/collections')}>+ Nova</button>
      </div>
      <div className="side-list">
        {collections.length === 0 && <p className="side-item" style={{ cursor: 'default' }}>Arraste fontes para uma coleção</p>}
        {collections.map((c) => {
          const allActive = c.faceIds.length > 0 && c.faceIds.every((id) => activeFaceIds.has(id))
          return (
            <div key={c.id} className="side-item" role="button" tabIndex={0}
              aria-current={activeCollectionId === c.id}
              data-drop={dropId === c.id}
              onClick={() => { showCollection(activeCollectionId === c.id ? null : c.id); navigate('/') }}
              onKeyDown={(e) => e.key === 'Enter' && showCollection(c.id)}
              onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-letra-faces')) { e.preventDefault(); setDropId(c.id) } }}
              onDragLeave={() => setDropId(null)}
              onDrop={(e) => onDrop(c, e).catch(console.error)}>
              <span className="side-item__dot" style={{ background: c.color }} aria-hidden="true" />
              <span className="side-item__name">{c.name}</span>
              <span className="side-item__count">{c.faceIds.length}</span>
              <button type="button" className="act-switch" role="switch" aria-checked={allActive}
                disabled={c.faceIds.length === 0}
                aria-label={allActive ? `Desativar coleção ${c.name}` : `Ativar coleção ${c.name}`}
                onClick={(e) => { e.stopPropagation(); toggleCollection(c, !allActive) }} />
            </div>
          )
        })}
        {smartCollections.map((c) => (
          <div key={`smart-${c.id}`} className="side-item" role="button" tabIndex={0}
            aria-current={activeSmartCollectionId === c.id}
            title="Coleção inteligente: atualiza sozinha"
            onClick={() => { applySmartCollection(activeSmartCollectionId === c.id ? null : c.id); navigate('/') }}
            onKeyDown={(e) => e.key === 'Enter' && applySmartCollection(c.id)}>
            <Sparkles size={12} style={{ color: c.color, flexShrink: 0 }} aria-hidden="true" />
            <span className="side-item__name">{c.name}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Barra inferior: fontes ativas, total, progresso da indexação e "Desativar tudo". */
function StatusBar({ activeCount, totalFonts }: { activeCount: number; totalFonts: number }) {
  const indexing = useStore((s) => s.indexing)
  const [busy, setBusy] = useState(false)
  const running = indexing?.running ?? false
  const pct = running && indexing && indexing.total_files > 0 ? Math.round((indexing.processed_files / indexing.total_files) * 100) : 0

  const deactivateAll = async () => {
    setBusy(true)
    try {
      await invokeSafe(COMMANDS.deactivate_all)
    } catch (err) {
      useStore.setState({ activationError: String(err) })
    } finally {
      useStore.getState().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces).catch(() => []))
      setBusy(false)
    }
  }

  return (
    <footer className="app-footer">
      <span>{activeCount.toLocaleString('pt-BR')} {activeCount === 1 ? 'ativa' : 'ativas'}</span>
      <span aria-hidden="true">·</span>
      <span>{totalFonts.toLocaleString('pt-BR')} fontes</span>
      <span aria-hidden="true">·</span>
      {running ? (
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }} aria-live="polite">
          Indexando {indexing!.processed_files.toLocaleString('pt-BR')} de {indexing!.total_files.toLocaleString('pt-BR')}
          <span className="app-footer__progress" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
        </span>
      ) : (
        <span>indexado</span>
      )}
      <span className="app-footer__spacer" />
      {activeCount > 0 && (
        <Button variant="danger" size="sm" disabled={busy} onClick={deactivateAll}
          title="Fontes fixadas voltam na próxima abertura">
          {busy ? 'Desativando…' : 'Desativar tudo'}
        </Button>
      )}
    </footer>
  )
}

/** Dica discreta quando Photoshop, Illustrator ou InDesign estão abertos. */
function AdobeHint() {
  const apps = useStore((s) => s.adobeHint)
  if (!apps?.length) return null
  const close = () => useStore.setState({ adobeHint: null })
  return (
    <div className="app-toast" role="status">
      <div style={{ flex: 1 }}>
        <p style={{ margin: 0 }}><strong>{apps.join(', ')}</strong> {apps.length === 1 ? 'está aberto' : 'estão abertos'}.</p>
        <p style={{ margin: '4px 0 0', color: 'var(--color-fg-muted)' }}>Alguns apps da Adobe só enxergam fontes novas depois de reabrir.</p>
        <button type="button" style={{ marginTop: 6, color: 'var(--color-accent)', padding: 0 }}
          onClick={() => { invokeSafe(COMMANDS.set_setting, { key: 'show_adobe_warning', value: 'false' }).catch(console.error); close() }}>
          Não mostrar mais
        </button>
      </div>
      <button type="button" aria-label="Fechar aviso" onClick={close}><X size={16} /></button>
    </div>
  )
}
