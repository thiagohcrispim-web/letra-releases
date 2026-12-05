import { Outlet, NavLink, useLocation } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  LayoutDashboard, Search, Layers, ToggleRight, Database, Zap,
  Wrench, Settings, ChevronLeft, ChevronRight, Sun, Moon, Monitor,
  Type, Box, Heart, Activity, GitCompare, Maximize2, Plus
} from 'lucide-react'
import { Button } from '@components/Button'
import { Toggle } from '@components/Toggle'
import { useStore } from '@lib/store'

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

const TOOLS = [
  { path: '/studio', label: 'Studio', icon: Type, description: 'Editor de glifos (E)' },
  { path: '/converter', label: 'Converter', icon: Wrench, description: 'Conversão em lote (Ctrl+Shift+E)' },
  { path: '/health', label: 'Saúde', icon: Activity, description: 'Duplicadas, conflitos, corrompidas' },
] as const

export function Layout() {
  const {
    sidebarCollapsed,
    toggleSidebar,
    theme,
    setTheme,
    activeFaceIds,
    families,
    setRightPanel,
    rightPanelOpen,
    rightPanelTab,
    activationError,
    searchQuery,
    setSearchQuery,
  } = useStore()
  const location = useLocation()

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

        {/* Ferramentas */}
        <div className={clsx('space-y-1', sidebarCollapsed && 'hidden')}>
          <p className="px-3 py-1 text-xs font-semibold text-subtle uppercase tracking-wide">Ferramentas</p>
          {TOOLS.map((tool) => {
            const isActive = location.pathname === tool.path
            const Icon = tool.icon
            return (
              <NavLink
                key={tool.path}
                to={tool.path}
                className={clsx(
                  'flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-fast',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
                  isActive ? 'bg-accent-muted text-accent' : 'text-fg-muted hover:bg-bg-hover hover:text-fg'
                )}
                title={tool.description}
              >
                <Icon size={18} aria-hidden="true" />
                <span className="truncate">{tool.label}</span>
              </NavLink>
            )
          })}
        </div>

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
        <header className="flex items-center justify-between h-[56px] px-4 border-b border-border bg-bg-elevated/80 backdrop-blur-sm sticky top-0 z-20">
          <div className="flex-1 max-w-2xl">
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Buscar fontes… (Ctrl+F)"
              className="w-full px-4 py-2 pl-10 bg-bg hover:bg-bg-elevated border border-border rounded-lg text-base transition-fast focus:border-accent focus:ring-2 focus:ring-accent-muted"
              aria-label="Buscar fontes"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="flex items-center gap-2 ml-4">
            <Toggle
              checked={theme === 'dark'}
              onChange={handleThemeToggle}
              size="sm"
              aria-label={theme === 'dark' ? 'Tema claro' : theme === 'light' ? 'Tema do sistema' : 'Tema escuro'}
            >
              <ThemeIcon size={18} />
            </Toggle>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRightPanel(!rightPanelOpen)}
              aria-label={rightPanelOpen ? 'Fechar painel lateral' : 'Abrir painel lateral'}
              aria-expanded={rightPanelOpen}
            >
              <ToggleRight size={18} />
            </Button>

            <Button variant="outline" size="sm" className="hidden sm:flex">
              Paleta de comandos <kbd className="px-1.5 py-0.5 ml-1 text-xs bg-bg-active rounded">Ctrl+K</kbd>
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
            {rightPanelOpen && (
              <div className="flex h-full flex-col">
                <div className="flex items-center justify-between px-4 py-3 border-b border-border">
                  <h2 className="font-semibold text-fg">Detalhes</h2>
                  <Button variant="ghost" size="sm" onClick={() => setRightPanel(false)} aria-label="Fechar painel">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </Button>
                </div>
                <div role="tablist" className="flex border-b border-border px-2" aria-label="Abas do painel">
                  {[
                    { id: 'glyphs', label: 'Glifos', icon: Box },
                    { id: 'opentype', label: 'OpenType', icon: Zap },
                    { id: 'info', label: 'Info', icon: Type },
                    { id: 'studio', label: 'Studio', icon: Wrench },
                  ].map((tab) => {
                    const Icon = tab.icon
                    const isActive = rightPanelTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={`${tab.id}-panel`}
                        id={`${tab.id}-tab`}
                        onClick={() => setRightPanel(true, tab.id as any)}
                        className={clsx(
                          'flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-t-md transition-fast',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
                          isActive ? 'text-accent bg-bg-elevated border-b-2 border-accent -mb-px' : 'text-muted hover:text-fg hover:bg-bg-hover'
                        )}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>{tab.label}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="flex-1 p-4 overflow-y-auto" role="tabpanel" aria-labelledby={`${rightPanelTab}-tab`}>
                  {rightPanelTab === 'glyphs' && <GlyphsPanel />}
                  {rightPanelTab === 'opentype' && <OpenTypePanel />}
                  {rightPanelTab === 'info' && <InfoPanel />}
                  {rightPanelTab === 'studio' && <StudioPanel />}
                </div>
              </div>
            )}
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

function GlyphsPanel() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Selecione uma fonte para ver os glifos</p>
      <div className="grid grid-cols-8 gap-1" role="list" aria-label="Mapa de glifos">
        {Array.from({ length: 64 }).map((_, i) => (
          <button
            key={i}
            className="aspect-square bg-bg border border-border rounded hover:bg-bg-hover transition-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={`Glifo ${i + 1}`}
          >
            <span className="text-xs text-subtle">U+{i.toString(16).toUpperCase().padStart(4, '0')}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function OpenTypePanel() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Selecione uma fonte para ver recursos OpenType</p>
      <div className="space-y-2">
        {['liga', 'calt', 'dlig', 'ss01', 'ss02', 'smcp', 'onum', 'tnum'].map((feat) => (
          <label key={feat} className="flex items-center justify-between">
            <span className="text-sm font-mono text-fg">{feat}</span>
            <Toggle size="sm" checked={false} onChange={() => {}} />
          </label>
        ))}
      </div>
    </div>
  )
}

function InfoPanel() {
  const { families, selectedFaceIds } = useStore()
  const face = families.flatMap((family) => family.faces).find((item) => item.id === selectedFaceIds[0])
  if (!face) return <p className="text-sm text-muted">Selecione uma fonte para ver detalhes</p>
  return (
    <div className="space-y-3 text-sm">
      <dl className="space-y-2">
        {[
          ['Família', face.family], ['Estilo', face.subfamily], ['Designer', face.designer || '—'],
          ['Foundry', face.foundry || '—'], ['Versão', face.version || '—'], ['Licença', face.license || '—'],
          ['Formato', face.format], ['Caminho', face.filePath],
          ['Origem', face.source || 'Local'], ['Licença', face.licenseHint || face.license || '—'],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between">
            <dt className="text-muted">{label}</dt>
            <dd className="text-fg font-mono truncate max-w-[200px] text-right">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function StudioPanel() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Abra uma fonte no Studio para editar glifos</p>
      <Button variant="primary" className="w-full">Abrir no Studio (E)</Button>
    </div>
  )
}
