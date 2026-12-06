import { useVirtualizer } from '@tanstack/react-virtual'
import { useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type MouseEvent, type KeyboardEvent, type DragEvent } from 'react'
import { Pin, Star, FolderPlus, X, ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@components'
import { useStore, type FamilyGroup } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { moveFacesToTrash } from '@lib/trash'
import { FontInfo } from './FontInfo'
import { FilterChips } from './FilterChips'
import { PreviewText } from './PreviewText'
import { displayFormat, filterFamilies, hasActiveFilters, representativeFace } from './filtering'
import { buildRows, groupFamilies, sortFamilies } from './grouping'
import { TagPicker } from './TagPicker'
import { EmptyState } from '@components/EmptyState'
import { WindowsBadge } from './WindowsBadge'
import { SearchX } from 'lucide-react'
import { useFocusTrap } from '@lib/useFocusTrap'
import { effectivePreviewText } from '@lib/phrases'
import { AlsoOnline } from './AlsoOnline'
import { Hint } from '@components/Hint'
import { markHintSeen } from '@lib/hints'
import { HEALTH_LABEL, familyTone } from '@lib/health'
import { CollectionTools, fontCss } from '@features/collections/CollectionTools'
import './library.css'

const CARD_MIN = 220
const GRID_ROW = 188
const HEADER_ROW = 40
const LIST_ROW = 92

/** Espera a pessoa parar de digitar antes de consultar o índice. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export function Library() {
  const families = useStore((s) => s.families)
  const searchQuery = useStore((s) => s.searchQuery)
  const filters = useStore((s) => s.filters)
  const viewMode = useStore((s) => s.viewMode)
  const previewText = useStore((s) => s.previewText)
  const dailyPhrase = useStore((s) => s.dailyPhrase)
  const filtersOpen = useStore((s) => s.filtersOpen)
  const previewSize = useStore((s) => s.previewSize)
  const groupBy = useStore((s) => s.groupBy)
  const sortBy = useStore((s) => s.sortBy)
  const collapsedGroups = useStore((s) => s.collapsedGroups)
  const folders = useStore((s) => s.folders)
  const tags = useStore((s) => s.tags)
  const faceTags = useStore((s) => s.faceTags)
  const activeFaceIds = useStore((s) => s.activeFaceIds)
  const favoriteFaceIds = useStore((s) => s.favoriteFaceIds)
  const selectedFamilies = useStore((s) => s.selectedFamilies)
  const collections = useStore((s) => s.collections)
  const activeCollectionId = useStore((s) => s.activeCollectionId)
  const smartCollections = useStore((s) => s.smartCollections)
  const activeSmartCollectionId = useStore((s) => s.activeSmartCollectionId)
  const activeCollection = collections.find((c) => c.id === activeCollectionId) ?? null
  const activeSmart = smartCollections.find((c) => c.id === activeSmartCollectionId) ?? null
  const supportsTextIds = useStore((s) => s.supportsTextIds)
  const onlyFaceIds = useMemo(() => {
    const coll = activeCollection ? new Set(activeCollection.faceIds) : null
    if (!supportsTextIds) return coll
    return coll ? new Set([...coll].filter((id) => supportsTextIds.has(id))) : supportsTextIds
  }, [activeCollection, supportsTextIds])

  // Busca no índice FTS (designer, foundry, PostScript, tags). O nome da família é filtrado aqui mesmo.
  const query = useDebounced(searchQuery.trim(), 120)
  const [ftsIds, setFtsIds] = useState<Set<number> | null>(null)
  useEffect(() => {
    if (!query) { setFtsIds(null); return }
    let alive = true
    invokeSafe<number[]>(COMMANDS.search_face_ids, { query })
      .then((ids) => alive && setFtsIds(new Set(ids)))
      .catch(() => alive && setFtsIds(new Set()))
    return () => { alive = false }
  }, [query])

  const filtered = useMemo(
    () => sortFamilies(filterFamilies(families, { query: searchQuery, ftsIds, filters, activeIds: activeFaceIds, favoriteIds: favoriteFaceIds, onlyFaceIds, faceTags }), sortBy),
    [families, searchQuery, ftsIds, filters, activeFaceIds, favoriteFaceIds, onlyFaceIds, faceTags, sortBy]
  )
  const sections = useMemo(() => groupFamilies(filtered, groupBy, { folders, tags, faceTags }), [filtered, groupBy, folders, tags, faceTags])
  const selectedSet = useMemo(() => new Set(selectedFamilies), [selectedFamilies])

  // Largura do contêiner define quantas colunas a grade tem (o contêiner só existe com resultados).
  const isEmpty = filtered.length === 0
  const scrollRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [isEmpty])

  // Velocidade da roda (Ajustes): lenta e rápida escalam o passo; normal deixa o navegador rolar.
  const scrollSpeed = useStore((s) => s.scrollSpeed)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || scrollSpeed === 'normal') return
    const factor = scrollSpeed === 'slow' ? 0.5 : 2
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.deltaY === 0) return
      e.preventDefault()
      el.scrollTop += e.deltaY * (e.deltaMode === 1 ? 40 : 1) * factor
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [isEmpty, scrollSpeed])

  const columns = viewMode === 'grid' ? Math.max(1, Math.floor((width - 32) / CARD_MIN)) : 1
  const collapsedSet = useMemo(() => new Set(collapsedGroups), [collapsedGroups])
  const { rows, order, rowOf } = useMemo(() => buildRows(sections, columns, collapsedSet), [sections, columns, collapsedSet])
  const posterHeight = Math.round(Math.min(previewSize, 300) * 1.3 + 64)
  const rowHeight = viewMode === 'list' ? LIST_ROW : viewMode === 'grid' ? GRID_ROW : posterHeight

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.kind === 'header' ? HEADER_ROW : rowHeight),
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: viewMode === 'list' ? 12 : 4,
  })
  // A altura muda com o modo e com o tamanho da prévia.
  useEffect(() => { virtualizer.measure() }, [rowHeight, columns, rows, virtualizer])

  const { selectFamily, setPanelFamily, setFacesActive, setFavorites } = useStore.getState()

  const onItemClick = (family: string, e: MouseEvent) => {
    const mode = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single'
    selectFamily(family, mode, order)
    if (mode === 'single') setPanelFamily(family)
  }

  const navigate = useNavigate()
  const selectedFaceIds = () =>
    filtered.filter((f) => selectedSet.has(f.family)).flatMap((f) => f.faces.map((face) => face.id))

  // Arrastar leva a família (ou a seleção inteira, se ela fizer parte) para uma coleção da barra lateral.
  const onDragStart = (family: FamilyGroup, e: DragEvent) => {
    const ids = selectedSet.has(family.family) ? selectedFaceIds() : family.faces.map((f) => f.id)
    e.dataTransfer.setData('application/x-letra-faces', JSON.stringify(ids))
    e.dataTransfer.effectAllowed = 'copy'
  }

  // Clique direito: menu com "Converter para…" (a família, ou a seleção se ela fizer parte).
  const [menu, setMenu] = useState<{ x: number; y: number; ids: number[] } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  // Faces abertas no seletor de tags (null = fechado).
  const [tagIds, setTagIds] = useState<number[] | null>(null)
  const [infoId, setInfoId] = useState<number | null>(null)
  const [subOpen, setSubOpen] = useState(false)
  const closeMenu = useCallback(() => { setMenu(null); setSubOpen(false) }, [])
  useFocusTrap(menuRef, menu !== null, closeMenu)
  const openMenu = (family: FamilyGroup, e: MouseEvent) => {
    e.preventDefault()
    const ids = selectedSet.has(family.family) ? selectedFaceIds() : family.faces.map((f) => f.id)
    setSubOpen(false)
    setMenu({ x: e.clientX, y: e.clientY, ids })
    markHintSeen('context-menu')
  }
  const openInStudio = (ids: number[]) => {
    const family = filtered.find((f) => f.faces.some((face) => ids.includes(face.id)))
    if (family) setPanelFamily(family.family)
    setMenu(null)
    navigate('/studio')
  }
  // Comparar: uma face por família (a representativa), até 6.
  const compareFamilies = (ids: number[]) => {
    const reps = filtered.filter((f) => f.faces.some((face) => ids.includes(face.id))).map((f) => representativeFace(f).id).slice(0, 6)
    useStore.setState({ compareFaceIds: reps })
    setMenu(null)
    navigate('/preview?tab=compare')
  }
  const sendToConverter = (ids: number[]) => {
    useStore.setState({ converterFaceIds: ids, converterOpen: true })
    setMenu(null)
  }

  const addToCollection = (collectionId: number) => addIdsToCollection(selectedFaceIds(), collectionId)
  const addIdsToCollection = async (ids: number[], collectionId: number) => {
    await Promise.all(ids.map((faceId) => invokeSafe(COMMANDS.add_face_to_collection, { collectionId, faceId })))
    await useStore.getState().refreshCollections()
  }

  // Setas movem a seleção (Shift estende); Home/End vão ao início/fim; Enter abre a prévia.
  const moveSelection = (e: KeyboardEvent) => {
    const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: columns > 1 ? 1 : 0, ArrowLeft: columns > 1 ? -1 : 0, PageDown: columns * 8, PageUp: -columns * 8 }[e.key]
    const current = selectedFamilies.length ? order.indexOf(selectedFamilies[selectedFamilies.length - 1]) : -1
    let next: number
    if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = order.length - 1
    else if (step === undefined || step === 0) return false
    else next = current < 0 ? 0 : Math.min(order.length - 1, Math.max(0, current + step))
    e.preventDefault()
    const family = order[next]
    if (!family) return true
    selectFamily(family, e.shiftKey ? 'range' : 'single', order)
    if (!e.shiftKey) setPanelFamily(family)
    virtualizer.scrollToIndex(rowOf.get(family) ?? 0, { align: 'auto' })
    return true
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea')) return
    if (moveSelection(e)) return
    if (!selectedFamilies.length) return
    if (e.key === 'Enter') {
      e.preventDefault()
      setPanelFamily(selectedFamilies[selectedFamilies.length - 1])
      navigate('/preview')
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      // Menu de contexto pelo teclado, ancorado no canto da lista.
      e.preventDefault()
      const box = scrollRef.current?.getBoundingClientRect()
      setMenu({ x: (box?.left ?? 0) + 24, y: (box?.top ?? 0) + 24, ids: selectedFaceIds() })
    } else if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey) {
      // T: tags das selecionadas.
      e.preventDefault()
      setTagIds(selectedFaceIds())
    } else if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey) {
      // I: + Info da primeira selecionada.
      e.preventDefault()
      const [first] = selectedFaceIds()
      if (first != null) setInfoId(first)
    } else if (e.key === ' ') {
      // Espaço: ativa as selecionadas; se todas já estão ativas, desativa.
      e.preventDefault()
      const ids = selectedFaceIds()
      setFacesActive(ids, !ids.every((id) => activeFaceIds.has(id)))
    } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) {
      // F: favorita as selecionadas; se todas já são favoritas, desfaz.
      e.preventDefault()
      const ids = selectedFaceIds()
      setFavorites(ids, !ids.every((id) => favoriteFaceIds.has(id))).catch(console.error)
    } else if (e.key === 'Escape') {
      useStore.setState({ selectedFamilies: [] })
    }
  }

  const addFolder = async () => {
    const path = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
    if (path) await invokeSafe(COMMANDS.add_folder, { path, watch: true })
  }

  const filtering = Boolean(searchQuery.trim()) || hasActiveFilters(filters)

  return (
    <div className="lib">
      {menu && (
        <div className="lib-menu-backdrop" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null) }}>
          <div ref={menuRef} className="lib-menu" role="menu" aria-label="Ações das fontes selecionadas" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              // Setas percorrem os itens do menu.
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              e.preventDefault()
              const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
              const i = items.indexOf(document.activeElement as HTMLElement)
              items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
            }}>
            {(() => {
              const allOn = menu.ids.every((id) => activeFaceIds.has(id))
              const allPinned = menu.ids.every((id) => useStore.getState().pinnedFaceIds.has(id))
              const allFav = menu.ids.every((id) => favoriteFaceIds.has(id))
              const item = (label: ReactNode, run: () => void, key?: string, extra?: Partial<React.ButtonHTMLAttributes<HTMLButtonElement>>) => (
                <button type="button" role="menuitem" onClick={run} {...extra}>
                  <span className="lib-menu__label">{label}</span>{key && <span className="num">{key}</span>}
                </button>
              )
              return (
                <>
                  {item(allOn ? 'Desativar' : 'Ativar', () => { setFacesActive(menu.ids, !allOn); setMenu(null) }, 'Espaço')}
                  {item(allPinned ? 'Desafixar' : 'Fixar', () => {
                    menu.ids.filter((id) => useStore.getState().pinnedFaceIds.has(id) === allPinned).forEach((id) => useStore.getState().togglePin(id).catch(console.error))
                    setMenu(null)
                  }, undefined, { title: 'Fixada volta ativa quando o Letra abre' })}
                  <span className="lib-menu__sep" aria-hidden="true" />
                  {item(allFav ? 'Tirar dos favoritos' : 'Favoritar', () => { setFavorites(menu.ids, !allFav).catch(console.error); setMenu(null) }, 'F')}
                  {item('Tags…', () => { setTagIds(menu.ids); setMenu(null) }, 'T')}
                  {collections.length > 0 && (
                    <div className="lib-menu__sub" onMouseEnter={() => setSubOpen(true)} onMouseLeave={() => setSubOpen(false)}>
                      {item('Adicionar à coleção', () => setSubOpen((o) => !o), '›', { 'aria-haspopup': 'menu', 'aria-expanded': subOpen })}
                      {subOpen && (
                        <div className="lib-menu lib-menu--sub" role="menu" aria-label="Coleções" ref={fitSubmenu}>
                          {collections.map((c) => item(c.name, () => { addIdsToCollection(menu.ids, c.id).catch(console.error); setMenu(null) }))}
                        </div>
                      )}
                    </div>
                  )}
                  <span className="lib-menu__sep" aria-hidden="true" />
                  {item('Comparar', () => compareFamilies(menu.ids))}
                  {item('Converter…', () => sendToConverter(menu.ids), `${menu.ids.length}`)}
                  {item('Abrir no Studio', () => openInStudio(menu.ids))}
                  {menu.ids.length === 1 && item('+ Info', () => { setInfoId(menu.ids[0]); setMenu(null) }, 'I')}
                  {menu.ids.length === 1 && item('Copiar CSS', () => {
                    const face = families.flatMap((f) => f.faces).find((f) => f.id === menu.ids[0])
                    if (face) navigator.clipboard.writeText(fontCss(face)).catch(console.error)
                    setMenu(null)
                  }, undefined, { title: 'font-family, font-weight e font-style desta fonte' })}
                  {item('Mostrar na pasta', () => { invokeSafe(COMMANDS.show_face_in_folder, { faceId: menu.ids[0] }).catch(console.error); setMenu(null) })}
                  <span className="lib-menu__sep" aria-hidden="true" />
                  {item('Mover para a Lixeira…', () => {
                    const ids = menu.ids
                    setMenu(null)
                    moveFacesToTrash(ids, ids.length === 1 ? 'esta fonte' : `${ids.length} fontes`).catch((e) => window.alert(String(e)))
                  }, undefined, { className: 'lib-menu__danger' })}
                </>
              )
            })()}
          </div>
        </div>
      )}
      {families.length > 0 && <Hint />}
      {searchQuery.trim().length >= 2 && <AlsoOnline query={searchQuery} />}
      {tagIds && <TagPicker faceIds={tagIds} onClose={() => setTagIds(null)} />}
      {infoId != null && <FontInfo faceId={infoId} onClose={() => setInfoId(null)} />}
      {filtersOpen && <FilterChips resultCount={filtered.length} />}

      {families.length > 0 && <ViewTitle
        name={(activeCollection ?? activeSmart)?.name ?? (filters.activeOnly ? 'Ativas' : filters.favoritesOnly ? 'Favoritas' : sortBy === 'recent' ? 'Recentes' : 'Todas')}
        count={filtered.length}
        active={activeFaceIds.size}
        onClear={(activeCollection || activeSmart) ? () => (activeSmart ? useStore.getState().applySmartCollection(null) : useStore.getState().showCollection(null)) : undefined}
        tools={(activeCollection ?? activeSmart) ? <CollectionTools name={(activeCollection ?? activeSmart)!.name} families={filtered} /> : undefined}
      />}

      {selectedFamilies.length > 1 && (
        <SelectionBar
          onCompare={() => compareFamilies(selectedFaceIds())}
          onConvert={() => sendToConverter(selectedFaceIds())}
          collections={collections}
          onAddToCollection={(id) => addToCollection(id).catch(console.error)}
          count={selectedFamilies.length}
          onActivate={(active) => setFacesActive(selectedFaceIds(), active)}
          onFavorite={() => setFavorites(selectedFaceIds(), true).catch(console.error)}
          onTags={() => setTagIds(selectedFaceIds())}
          onClear={() => useStore.setState({ selectedFamilies: [] })}
        />
      )}

      {filtered.length === 0 ? (
        families.length === 0 ? (
          <EmptyState icon={<FolderPlus size={24} />} title="Nenhuma fonte ainda"
            actions={<Button variant="primary" size="lg" leftIcon={<FolderPlus size={16} />} onClick={() => addFolder().catch(console.error)}>Adicionar fontes</Button>}>
            Adicione uma pasta de fontes para começar. A indexação roda em segundo plano e você pode usar o app enquanto isso.
          </EmptyState>
        ) : (
          <EmptyState icon={<SearchX size={24} />} title="Nada encontrado"
            actions={filtering && <Button variant="ghost" onClick={() => { useStore.getState().clearFilters(); useStore.getState().setSearchQuery('') }}>Limpar busca e filtros</Button>}>
            Nenhuma família combina com a busca ou os filtros atuais.
          </EmptyState>
        )
      ) : (
        <div ref={scrollRef} className="lib-scroll" tabIndex={0} onKeyDown={onKeyDown}
          role={viewMode === 'grid' ? 'grid' : 'listbox'} aria-multiselectable="true" aria-label="Famílias de fontes">
          <div className="lib-canvas" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((v) => {
              const row = rows[v.index]
              const style = { top: 0, height: v.size, transform: `translateY(${v.start}px)` }
              if (row.kind === 'header') {
                const groupKey = row.key.slice(2)
                return (
                  <button key={v.key} type="button" className="lib-group" style={style} aria-expanded={!row.collapsed}
                    onClick={() => useStore.getState().toggleGroup(groupKey)}>
                    {row.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                    <span className="lib-group__label">{row.label}</span>
                    <span className="lib-group__count">{row.count.toLocaleString('pt-BR')} {row.count === 1 ? 'família' : 'famílias'}</span>
                  </button>
                )
              }
              if (viewMode === 'grid') {
                return (
                  <div key={v.key} className="lib-grid-row" role="row" style={{ ...style, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                    {row.families.map((family) => (
                      <FamilyCard key={family.family} family={family} selected={selectedSet.has(family.family)}
                        onClick={(e) => onItemClick(family.family, e)} onDragStart={(e) => onDragStart(family, e)} onContextMenu={(e) => openMenu(family, e)} />
                    ))}
                  </div>
                )
              }
              const family = row.families[0]
              return (
                <FamilyRow key={v.key} family={family} poster={viewMode === 'poster'} style={style}
                  text={effectivePreviewText(previewText, dailyPhrase)} size={viewMode === 'poster' ? Math.min(previewSize, 300) : Math.min(previewSize, 34)}
                  selected={selectedSet.has(family.family)} onClick={(e) => onItemClick(family.family, e)}
                  onDragStart={(e) => onDragStart(family, e)} onContextMenu={(e) => openMenu(family, e)} />
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function SelectionBar({ count, collections, onAddToCollection, onActivate, onFavorite, onTags, onCompare, onConvert, onClear }: {
  onTags: () => void
  onCompare: () => void
  onConvert: () => void
  count: number
  collections: Array<{ id: number; name: string }>
  onAddToCollection: (id: number) => void
  onActivate: (active: boolean) => void
  onFavorite: () => void
  onClear: () => void
}) {
  return (
    <div className="lib-selbar" role="toolbar" aria-label="Ações das famílias selecionadas">
      <span className="lib-selbar__count">{count} selecionadas</span>
      <button type="button" className="lib-selbar__primary" onClick={() => onActivate(true)}>Ativar</button>
      <button type="button" onClick={() => onActivate(false)}>Desativar</button>
      <button type="button" onClick={onCompare} title="Até 6 lado a lado">Comparar</button>
      {collections.length > 0 && (
        <select aria-label="Adicionar à coleção" value="" onChange={(e) => e.target.value && onAddToCollection(Number(e.target.value))}>
          <option value="">Coleção…</option>
          {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <button type="button" onClick={onTags} title="Tags (T)">Tags</button>
      <button type="button" onClick={onFavorite} title="Favoritar (F)" aria-label="Favoritar (F)"><Star size={14} /></button>
      <button type="button" onClick={onConvert}>Converter…</button>
      <button type="button" className="lib-selbar__close" aria-label="Limpar seleção" onClick={onClear}><X size={14} /></button>
    </div>
  )
}

/** Estado de ativação/fixação/favorito de uma família, lido do store. */
function useFamilyState(family: FamilyGroup) {
  const activeFaceIds = useStore((s) => s.activeFaceIds)
  const pinnedFaceIds = useStore((s) => s.pinnedFaceIds)
  const favoriteFaceIds = useStore((s) => s.favoriteFaceIds)
  const activating = useStore((s) => s.activating)
  const ids = family.faces.map((f) => f.id)
  const activeCount = ids.filter((id) => activeFaceIds.has(id)).length
  return {
    ids,
    activeCount,
    allActive: activeCount === ids.length,
    pinned: ids.some((id) => pinnedFaceIds.has(id)),
    favorite: ids.some((id) => favoriteFaceIds.has(id)),
    busy: ids.some((id) => activating.has(id)),
  }
}

function ActivationSwitch({ family }: { family: FamilyGroup }) {
  const st = useFamilyState(family)
  if (family.faces.every((f) => f.system)) return <WindowsBadge />
  return (
    <button type="button" className="act-switch" role="switch" aria-checked={st.allActive}
      data-partial={st.activeCount > 0 && !st.allActive} disabled={st.busy}
      aria-label={st.allActive ? `Desativar ${family.family}` : `Ativar ${family.family}`}
      onClick={(e) => { e.stopPropagation(); useStore.getState().setFacesActive(st.ids, !st.allActive) }} />
  )
}

function useFamilyTone(family: FamilyGroup) {
  const issues = useStore((s) => s.healthIssues)
  return familyTone(family.faces.map((f) => issues[f.filePath]))
}

/** Selos de formato da família (OTF, TTF, Variável…), cada um com sua cor. */
function FamilyBadges({ family }: { family: FamilyGroup }) {
  const formats = [...new Set(family.faces.map(displayFormat))]
  const issues = useStore((s) => s.healthIssues)
  const navigate = useNavigate()
  const issue = family.faces.map((f) => issues[f.filePath]).find(Boolean)
  const label = [...(family.hasVariable ? ['VAR'] : []), ...formats].join(' · ')
  return (
    <>
      {issue && (
        <button type="button" className="health-dot" title={`${HEALTH_LABEL[issue].title}. Clique para ver na aba Saúde.`}
          onClick={(e) => { e.stopPropagation(); navigate('/health') }}>
          {HEALTH_LABEL[issue].label.toLowerCase()}
        </button>
      )}
      <span className="num" title="Formato">{label}</span>
    </>
  )
}

function FavoriteButton({ family }: { family: FamilyGroup }) {
  const st = useFamilyState(family)
  return (
    <button type="button" className="lib-icon" aria-pressed={st.favorite}
      aria-label={st.favorite ? `Remover ${family.family} dos favoritos` : `Favoritar ${family.family}`}
      onClick={(e) => { e.stopPropagation(); useStore.getState().setFavorites(st.ids, !st.favorite).catch(console.error) }}>
      <Star size={16} fill={st.favorite ? 'currentColor' : 'none'} />
    </button>
  )
}

interface RowProps {
  family: FamilyGroup
  poster: boolean
  style: React.CSSProperties
  text: string
  size: number
  selected: boolean
  onClick: (e: MouseEvent) => void
  onDragStart: (e: DragEvent) => void
  onContextMenu: (e: MouseEvent) => void
}

function FamilyRow({ family, poster, style, text, size, selected, onClick, onDragStart, onContextMenu }: RowProps) {
  const st = useFamilyState(family)
  const rep = representativeFace(family)
  const tone = useFamilyTone(family)
  const cls = ['lib-row', poster && 'lib-row--poster', tone && `lib-row--${tone}`].filter(Boolean).join(' ')
  return (
    <div className={cls} style={style} role="option" aria-selected={selected} onClick={onClick}
      draggable onDragStart={onDragStart} onContextMenu={onContextMenu}>
      <div className="lib-row__main">
        <div className="lib-row__name">
          <span>{family.family}</span>
          <FamilyBadges family={family} />
          {st.pinned && <Pin size={12} aria-label="Fixada" style={{ color: 'var(--color-accent)', flexShrink: 0 }} />}
          <span className="lib-row__sub">
            <span className="num">{family.faceCount}</span> {family.faceCount === 1 ? 'estilo' : 'estilos'}
            {st.activeCount > 0 && !st.allActive && <> · {st.activeCount} {st.activeCount === 1 ? 'ativa' : 'ativas'}</>}
          </span>
        </div>
        <div className="lib-row__preview"><PreviewText faceId={rep.id} text={text} size={size} editable /></div>
      </div>
      <div className="lib-row__actions">
        <FavoriteButton family={family} />
        <ActivationSwitch family={family} />
      </div>
    </div>
  )
}

function FamilyCard({ family, selected, onClick, onDragStart, onContextMenu }: {
  family: FamilyGroup; selected: boolean; onClick: (e: MouseEvent) => void; onDragStart: (e: DragEvent) => void; onContextMenu: (e: MouseEvent) => void
}) {
  const rep = representativeFace(family)
  const tone = useFamilyTone(family)
  return (
    <div className={tone ? `lib-card lib-card--${tone}` : 'lib-card'} role="gridcell" aria-selected={selected} onClick={onClick} draggable onDragStart={onDragStart} onContextMenu={onContextMenu}>
      <div className="lib-card__aa"><PreviewText faceId={rep.id} text="Aa" size={64} /></div>
      <div className="lib-card__foot">
        <span className="lib-card__name">
          <strong title={family.family}>{family.family}</strong>
          <FamilyBadges family={family} />
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <FavoriteButton family={family} />
          <ActivationSwitch family={family} />
        </span>
      </div>
    </div>
  )
}

/** Título da vista atual (Todas, Ativas, uma coleção…) com os números em mono. */
function ViewTitle({ name, count, active, onClear, tools }: { name: string; count: number; active: number; onClear?: () => void; tools?: ReactNode }) {
  return (
    <div className="lib-title">
      <h1>{name}</h1>
      <span className="num">{count.toLocaleString('pt-BR')} {count === 1 ? 'família' : 'famílias'} · {active.toLocaleString('pt-BR')} ativas</span>
      {onClear && (
        <button type="button" className="lib-title__clear" aria-label="Voltar para a biblioteca inteira" onClick={onClear}><X size={14} /></button>
      )}
      {tools}
    </div>
  )
}

/** Submenu perto da borda de baixo: sobe o quanto falta para caber na janela. */
function fitSubmenu(el: HTMLDivElement | null) {
  if (!el) return
  const over = el.getBoundingClientRect().bottom - (window.innerHeight - 8)
  if (over > 0) el.style.top = `${-6 - over}px`
}
