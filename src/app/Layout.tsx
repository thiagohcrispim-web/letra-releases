import { markHintSeen } from '@lib/hints'
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, Globe, Grid, List, Maximize2, Plus, Search, Settings, SlidersHorizontal, Wand2, X } from 'lucide-react'
import { useStore, type Collection } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { CommandPalette } from './CommandPalette'
import { UpdateNotice } from './UpdateNotice'
import { FamilyPanel } from '@features/library/FamilyPanel'
import { Tabs } from './Tabs'
import { AutoCollections } from './AutoCollections'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { DocumentFonts } from '@features/activation/DocumentFonts'
import { isDocument, OPEN_DOCUMENT } from '@lib/docFonts'
import { FontFinder } from '@features/finder/FontFinder'
import { openIdentify } from '@features/finder/IdentifyFont'
import { StatusBar, isOver } from './StatusBar'
import { isImage, openImage, OPEN_IMAGE } from '@lib/imageLetters'
import './layout.css'

const VIEWS = [
  { mode: 'list', icon: List, label: 'Lista' },
  { mode: 'grid', icon: Grid, label: 'Grade' },
  { mode: 'poster', icon: Maximize2, label: 'Pôster' },
] as const

/** Casca do app: lateral preta em sanfona, busca com filtros e o painel da fonte à direita. */
/** Folha de um documento solto na janela (PDF, AI, PSD, IDML, INDD) ou aberto pelo Ctrl+K. */
function DocumentDrop() {
  const [path, setPath] = useState<string | null>(null)
  useEffect(() => {
    const onOpen = (e: Event) => setPath((e as CustomEvent<string>).detail)
    window.addEventListener(OPEN_DOCUMENT, onOpen)
    let unlisten: (() => void) | undefined
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return
      const doc = event.payload.paths.find(isDocument)
      if (doc) setPath(doc)
    }).then((fn) => { unlisten = fn }).catch(() => {})
    return () => { window.removeEventListener(OPEN_DOCUMENT, onOpen); unlisten?.() }
  }, [])
  return path ? <DocumentFonts path={path} onClose={() => setPath(null)} /> : null
}

/** Achar fonte por imagem: colar um print (Ctrl+V), soltar uma imagem na janela ou Ctrl+K. */
function ImageDrop({ studio }: { studio: boolean }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    const onOpen = (e: Event) => setSrc((e as CustomEvent<string>).detail)
    window.addEventListener(OPEN_IMAGE, onOpen)
    const onPaste = (e: ClipboardEvent) => {
      // O Studio usa o Ctrl+V para colar SVG; campos de texto colam texto.
      const t = e.target as HTMLElement | null
      if (studio || t?.closest('input, textarea, [contenteditable="true"]')) return
      const file = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))?.getAsFile()
      if (!file) return
      e.preventDefault()
      const reader = new FileReader()
      reader.onload = () => { if (typeof reader.result === 'string') openImage(reader.result) }
      reader.readAsDataURL(file)
    }
    window.addEventListener('paste', onPaste)
    let unlisten: (() => void) | undefined
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return
      const img = event.payload.paths.find(isImage)
      if (!img) return
      // Solta no botão "Identificar fonte" ou com a tela de upload aberta: vai para o upload.
      if (document.querySelector('.idf') || isOver(document.querySelector('[data-identify-drop]'), event.payload.position)) {
        openIdentify(img)
        return
      }
      invokeSafe<string>(COMMANDS.read_image_file, { path: img }).then(openImage).catch(console.error)
    }).then((fn) => { unlisten = fn }).catch(() => {})
    return () => { window.removeEventListener(OPEN_IMAGE, onOpen); window.removeEventListener('paste', onPaste); unlisten?.() }
  }, [studio])
  return src ? <FontFinder src={src} onClose={() => setSrc(null)} /> : null
}

export function Layout() {
  const theme = useStore((s) => s.theme)
  const rightPanelOpen = useStore((s) => s.rightPanelOpen)
  const activationError = useStore((s) => s.activationError)
  const searchQuery = useStore((s) => s.searchQuery)
  const accentsOnly = useStore((s) => s.filters.ptBrOnly)
  const filtersOpen = useStore((s) => s.filtersOpen)
  const viewMode = useStore((s) => s.viewMode)
  const location = useLocation()
  const navigate = useNavigate()
  const searchRef = useRef<HTMLInputElement>(null)
  const onLibrary = location.pathname === '/'
  const converterOpen = useStore((s) => s.converterOpen)
  useEffect(() => {
    if (!converterOpen) return
    useStore.setState({ converterOpen: false })
    navigate('/converter')
  }, [converterOpen, navigate])

  const handleThemeToggle = () => {
    const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light'
    useStore.getState().setTheme(next)
  }

  // Atalhos globais: Ctrl+F busca, Ctrl+Shift+F busca também online, Ctrl+T edita a prévia, Ctrl+Shift+L tema.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        navigate(`/online?tab=all&q=${encodeURIComponent(useStore.getState().searchQuery)}`)
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 't') {
        // A prévia é editada direto na lista: foca o primeiro texto de exemplo visível.
        e.preventDefault()
        if (!onLibrary) navigate('/')
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLInputElement>('.lib-pv')
          input?.focus()
          input?.select()
        })
      } else if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        if (!onLibrary) navigate('/')
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (!typing && !mod && !e.altKey && e.key.length === 1 && /\p{L}|\p{N}/u.test(e.key) && onLibrary) {
        searchRef.current?.focus()
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        handleThemeToggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="app">
      <a href="#conteudo" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('conteudo')?.focus() }}>Pular para o conteúdo</a>
      <Sidebar />

      <main id="conteudo" tabIndex={-1} className="app-main">
        <header className="app-header">
          <Tabs />
          <span className="app-header__spacer" />
          {onLibrary && (
            <>
              <button type="button" className="app-link" onClick={() => navigate(`/online?tab=all&q=${encodeURIComponent(searchQuery)}`)}>
                <Globe size={15} aria-hidden="true" /> Online
              </button>
              <div className="app-views" role="group" aria-label="Modo de visualização">
                {VIEWS.map(({ mode, icon: Icon, label }) => (
                  <button key={mode} type="button" aria-pressed={viewMode === mode} aria-label={label} title={label} onClick={() => useStore.getState().setViewMode(mode)}>
                    <Icon size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </>
          )}
          {(onLibrary || location.pathname === '/online') && (
            <div className="app-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={searchQuery}
                onChange={(event) => {
                  useStore.getState().setSearchQuery(event.target.value)
                  if (!onLibrary) navigate('/')
                }}
                placeholder="Buscar no Gerenciador"
                aria-label="Buscar fontes (Ctrl+F)"
                autoComplete="off"
                spellCheck={false}
              />
              {!searchQuery && <span className="num" aria-hidden="true">Ctrl F</span>}
              <button type="button" className="app-search__filter app-search__cedilla tip" data-tip="Só fontes com acentos e ç (ÁÃÇÉÊÕ…)"
                aria-label="Só fontes com acentos e ç" aria-pressed={accentsOnly}
                onClick={() => { useStore.getState().setFilters({ ptBrOnly: !accentsOnly }); if (!onLibrary) navigate('/') }}>
                Ç
              </button>
              <button type="button" className="app-search__filter tip" data-tip="Filtros" aria-label="Filtros" aria-pressed={filtersOpen}
                onClick={() => { useStore.setState({ filtersOpen: !filtersOpen }); if (!onLibrary) navigate('/') }}>
                <SlidersHorizontal size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </header>

        <div className="app-body">
          <div className="app-content">
            {activationError && (
              <p role="alert" className="app-error">
                {activationError}
                <button type="button" aria-label="Fechar aviso" onClick={() => useStore.setState({ activationError: null })}><X size={14} /></button>
              </p>
            )}
            <Outlet />
          </div>
          {rightPanelOpen && onLibrary && (
            <aside className="app-panel" aria-label="Painel da fonte">
              <FamilyPanel />
            </aside>
          )}
        </div>
        {!location.pathname.startsWith('/studio') && <StatusBar />}

        <AdobeHint />
        <CommandPalette />
        <DocumentDrop />
        <ImageDrop studio={location.pathname.startsWith('/studio')} />
        <UpdateNotice />
      </main>
    </div>
  )
}

/** Lateral preta: Biblioteca e Coleções em sanfona (abrir uma recolhe a outra), Descobrir e o rodapé. */
function Sidebar() {
  const expanded = useStore((s) => s.collectionsExpanded)
  const collections = useStore((s) => s.collections)
  const navigate = useNavigate()
  const setExpanded = (value: boolean) => useStore.setState({ collectionsExpanded: value })

  return (
    <nav className="side" aria-label="Navegação principal">
      <button type="button" className="side-logo" onClick={() => navigate('/')} aria-label="Letra - Início">Letra<span className="side-logo__dot">.</span></button>

      <button type="button" className="side-head" aria-expanded={!expanded} onClick={() => setExpanded(false)}>
        <span>Biblioteca</span>
        <ChevronRight size={12} className="side-chev" aria-hidden="true" />
      </button>
      {!expanded && <LibraryItems />}

      <button type="button" className="side-head side-head--gap" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span>Coleções</span>
        <span className="side-head__end">{collections.length}<ChevronRight size={12} className="side-chev" aria-hidden="true" /></span>
      </button>
      {expanded ? <AllCollections /> : (
        <div className="side-group">
          {collections.slice(0, 3).map((c) => <CollectionItem key={c.id} collection={c} />)}
          {collections.length === 0 && <p className="side-note">Arraste fontes para uma coleção</p>}
          {collections.length === 0 && <CollectionActions />}
        </div>
      )}

      {!expanded && <span className="side-spacer" />}

      <SideFooter />
    </nav>
  )
}

function SideItem({ label, count, current, onClick, children }: {
  label: string; count?: ReactNode; current: boolean; onClick: () => void; children?: ReactNode
}) {
  return (
    <button type="button" className="side-item" aria-current={current ? 'page' : undefined} onClick={onClick}>
      {children}
      <span className="side-item__name">{label}</span>
      {count !== undefined && <span className="side-item__count">{count}</span>}
    </button>
  )
}

/** Todas, Ativas, Favoritas e Recentes: atalhos para filtros da Biblioteca. */
function LibraryItems() {
  const families = useStore((s) => s.families)
  const filters = useStore((s) => s.filters)
  const sortBy = useStore((s) => s.sortBy)
  const activeCount = useStore((s) => s.activeFaceIds.size)
  const favoriteCount = useStore((s) => s.favoriteFaceIds.size)
  const activeCollectionId = useStore((s) => s.activeCollectionId)
  const activeSmartId = useStore((s) => s.activeSmartCollectionId)
  const location = useLocation()
  const navigate = useNavigate()
  const onLibrary = location.pathname === '/'
  const noCollection = activeCollectionId === null && activeSmartId === null
  const [busy, setBusy] = useState(false)

  const show = (patch: { activeOnly?: boolean; favoritesOnly?: boolean }, recent = false) => {
    const st = useStore.getState()
    st.showCollection(null)
    st.applySmartCollection(null)
    st.setFilters({ activeOnly: false, favoritesOnly: false, ...patch })
    if (recent) st.setSortBy('recent')
    else if (st.sortBy === 'recent') st.setSortBy('name')
    navigate('/')
  }

  const deactivateAll = async () => {
    setBusy(true)
    try { await invokeSafe(COMMANDS.deactivate_all) } catch (err) { useStore.setState({ activationError: String(err) }) }
    useStore.getState().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces).catch(() => []))
    setBusy(false)
  }

  const plain = onLibrary && noCollection && !filters.activeOnly && !filters.favoritesOnly
  return (
    <div className="side-group">
      <SideItem label="Todas" count={families.length.toLocaleString('pt-BR')} current={plain && sortBy !== 'recent'} onClick={() => show({})} />
      <div className="side-row">
        <SideItem label="Ativas" count={activeCount.toLocaleString('pt-BR')} current={onLibrary && noCollection && filters.activeOnly} onClick={() => show({ activeOnly: true })} />
        {activeCount > 0 && (
          <button type="button" className="side-row__action tip tip--right" data-tip="Desativar todas" aria-label="Desativar todas as fontes"
            disabled={busy} onClick={() => deactivateAll().catch(console.error)}><X size={14} /></button>
        )}
      </div>
      <SideItem label="Favoritas" count={favoriteCount.toLocaleString('pt-BR')} current={onLibrary && noCollection && filters.favoritesOnly} onClick={() => show({ favoritesOnly: true })} />
      <SideItem label="Recentes" current={plain && sortBy === 'recent'} onClick={() => show({}, true)} />
    </div>
  )
}

/** Coleções abertas: busca, inteligentes e todas em ordem alfabética. */
function AllCollections() {
  const collections = useStore((s) => s.collections)
  const smart = useStore((s) => s.smartCollections)
  const activeSmartId = useStore((s) => s.activeSmartCollectionId)
  const location = useLocation()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const q = query.trim().toLocaleLowerCase('pt-BR')
  const match = (name: string) => !q || name.toLocaleLowerCase('pt-BR').includes(q)
  const sorted = useMemo(() => [...collections].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [collections])
  const smartShown = smart.filter((c) => match(c.name))
  const manualShown = sorted.filter((c) => match(c.name))

  return (
    <div className="side-collections">
      <label className="side-search">
        <Search size={14} aria-hidden="true" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar coleção" aria-label="Buscar coleção" autoFocus />
      </label>
      <div className="side-collections__list">
        {smartShown.length > 0 && <div className="side-sub">Inteligentes</div>}
        {smartShown.map((c) => (
          <SideItem key={`s${c.id}`} label={c.name} count="auto" current={location.pathname === '/' && activeSmartId === c.id}
            onClick={() => { useStore.getState().applySmartCollection(activeSmartId === c.id ? null : c.id); navigate('/') }}>
            <span className="side-dot" aria-hidden="true" />
          </SideItem>
        ))}
        {manualShown.length > 0 && <div className="side-sub">Todas · A–Z</div>}
        {manualShown.map((c) => <CollectionItem key={c.id} collection={c} />)}
        {smartShown.length + manualShown.length === 0 && <p className="side-note">{q ? 'Nenhuma coleção com esse nome' : 'Nenhuma coleção ainda'}</p>}
      </div>
      <CollectionActions />
    </div>
  )
}

/** + Nova coleção (em destaque) e + Coleções automáticas (pelas pastas numeradas). */
function CollectionActions() {
  const navigate = useNavigate()
  const [auto, setAuto] = useState(false)
  return (
    <div className="side-actions">
      <button type="button" className="side-new" onClick={() => navigate('/collections')}>
        <span className="side-new__plus" aria-hidden="true"><Plus size={14} strokeWidth={2.25} /></span> Nova coleção
      </button>
      <button type="button" className="side-item side-item--muted" onClick={() => setAuto(true)}>
        <Wand2 size={14} aria-hidden="true" /> Coleções automáticas
      </button>
      {auto && <AutoCollections onClose={() => setAuto(false)} />}
    </div>
  )
}

/** Coleção na lateral: clicar filtra a Biblioteca, a bolinha ativa tudo, soltar fontes adiciona. */
function CollectionItem({ collection: c }: { collection: Collection }) {
  const activeCollectionId = useStore((s) => s.activeCollectionId)
  const allActive = useStore((s) => c.faceIds.length > 0 && c.faceIds.every((id) => s.activeFaceIds.has(id)))
  const location = useLocation()
  const navigate = useNavigate()
  const [drop, setDrop] = useState(false)

  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDrop(false)
    markHintSeen('collections-drag')
    const raw = e.dataTransfer.getData('application/x-letra-faces')
    if (!raw) return
    const ids = JSON.parse(raw) as number[]
    await Promise.all(ids.map((faceId) => invokeSafe(COMMANDS.add_face_to_collection, { collectionId: c.id, faceId })))
    await useStore.getState().refreshCollections()
  }

  const toggle = async () => {
    // Comando do núcleo: resolve os caminhos no banco e avisa o Windows uma vez só.
    await invokeSafe(allActive ? COMMANDS.deactivate_collection : COMMANDS.activate_collection, { collectionId: c.id })
      .catch((err) => useStore.setState({ activationError: String(err) }))
    useStore.getState().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces))
    if (!allActive) useStore.getState().checkAdobe()
  }

  return (
    <div className="side-row" data-drop={drop}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-letra-faces')) { e.preventDefault(); setDrop(true) } }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => onDrop(e).catch(console.error)}>
      <button type="button" className="side-dot-btn tip tip--right" data-tip={allActive ? 'Desativar coleção' : 'Ativar coleção'}
        role="switch" aria-checked={allActive} disabled={c.faceIds.length === 0}
        aria-label={allActive ? `Desativar coleção ${c.name}` : `Ativar coleção ${c.name}`}
        onClick={() => toggle().catch(console.error)}>
        <span className="side-dot" data-on={allActive} aria-hidden="true" />
      </button>
      <SideItem label={c.name} count={c.faceIds.length.toLocaleString('pt-BR')} current={location.pathname === '/' && activeCollectionId === c.id}
        onClick={() => { useStore.getState().showCollection(activeCollectionId === c.id ? null : c.id); navigate('/') }} />
    </div>
  )
}

/** Rodapé da lateral: leitura em andamento e Ajustes (os avisos moram na aba Saúde). */
function SideFooter() {
  const indexing = useStore((s) => s.indexing)
  const location = useLocation()
  const navigate = useNavigate()
  const running = indexing?.running ?? false
  const pct = running && indexing && indexing.total_files > 0 ? Math.round((indexing.processed_files / indexing.total_files) * 100) : 0

  return (
    <div className="side-footer">
      {running && (
        <div className="side-progress" aria-live="polite">
          <span>Lendo fontes… <span className="num">{pct}%</span></span>
          <span className="side-progress__bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
        </div>
      )}
      <button type="button" className="side-item side-item--muted" aria-current={location.pathname === '/settings' ? 'page' : undefined} onClick={() => navigate('/settings')}>
        <Settings size={15} aria-hidden="true" /> <span className="side-item__name">Ajustes</span> <span className="kbd" title="Paleta de comandos">Ctrl K</span>
      </button>
    </div>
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
        <button type="button" style={{ marginTop: 6, color: 'var(--color-accent-text)', padding: 0 }}
          onClick={() => { invokeSafe(COMMANDS.set_setting, { key: 'show_adobe_warning', value: 'false' }).catch(console.error); close() }}>
          Não mostrar mais
        </button>
      </div>
      <button type="button" aria-label="Fechar aviso" onClick={close}><X size={16} /></button>
    </div>
  )
}
