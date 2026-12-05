import { useEffect, useRef } from 'react'
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  LayoutDashboard, Search, Layers, Zap,
  Wrench, Settings, ChevronLeft, ChevronRight, Sun, Moon, Monitor,
  Type, Activity, GitCompare, Maximize2
} from 'lucide-react'
import { Button } from '@components/Button'
import { useStore } from '@lib/store'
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

  // Ctrl+F, ou começar a digitar fora de um campo, leva para a busca da Biblioteca.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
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

        {/* Coleções na sidebar (resumido) */}
        {!sidebarCollapsed && (
          <div className="space-y-1">
            <div className="flex items-center justify-between px-3 py-1">
              <p className="text-xs font-semibold text-subtle uppercase tracking-wide">Coleções</p>
                <NavLink to="/collections" className="text-xs text-accent hover:underline" title="Gerenciar coleções">
                  + Nova
                </NavLink>
            </div>
            <nav className="px-2 space-y-0.5 max-h-40 overflow-y-auto">
              {/* Coleções seriam renderizadas aqui dinamicamente */}
              <div className="px-3 py-2 text-center text-sm text-subtle">
                Arraste fontes para criar coleções
              </div>
            </nav>
          </div>
        )}

        {/* Footer da Sidebar */}
        <div className="p-3 border-t border-border">
          <div className="flex items-center gap-2 text-xs text-subtle">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-success" aria-hidden="true" />
              {activeCount} ativas
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
              {totalFonts} fontes
            </span>
          </div>
        </div>
      </aside>

      {/* Área Principal */}
      <main className="flex-1 flex flex-col overflow-hidden min-w-0">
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
              placeholder="Texto de prévia"
              aria-label="Texto de prévia"
            />
            <select
              aria-label="Predefinições de texto"
              value=""
              onChange={(e) => e.target.value && setPreviewText(e.target.value)}
            >
              <option value="">Aa ▾</option>
              {PREVIEW_PRESETS.map((p) => <option key={p.label} value={p.text}>{p.label}</option>)}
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

        {/* Footer/Barra Inferior */}
        <footer className="flex items-center justify-between h-[40px] px-4 border-t border-border bg-bg-elevated/80 backdrop-blur-sm">
          <div className="flex items-center gap-4 text-sm text-muted">
            <span>{activeCount} fontes ativas</span>
            <span>·</span>
            <span>{totalFonts} fontes indexadas</span>
            <span>·</span>
            <span>indexado</span>
          </div>
          <div className="flex items-center gap-2">
            {activeCount > 0 && (
              <Button variant="danger" size="sm" onClick={() => {}}>Desativar tudo</Button>
            )}
          </div>
        </footer>
      </main>
    </div>
  )
}
