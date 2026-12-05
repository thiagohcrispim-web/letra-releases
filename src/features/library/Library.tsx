import { useVirtualizer } from '@tanstack/react-virtual'
import { useNavigate } from 'react-router-dom'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type KeyboardEvent, type DragEvent } from 'react'
import { Pin, Star, FolderPlus, X } from 'lucide-react'
import { Button } from '@components'
import { useStore, type FamilyGroup } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { FilterChips } from './FilterChips'
import { PreviewText } from './PreviewText'
import { filterFamilies, hasActiveFilters, representativeFace } from './filtering'
import './library.css'

const CARD_MIN = 220
const GRID_ROW = 188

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
  const previewSize = useStore((s) => s.previewSize)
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
    () => filterFamilies(families, { query: searchQuery, ftsIds, filters, activeIds: activeFaceIds, favoriteIds: favoriteFaceIds, onlyFaceIds }),
    [families, searchQuery, ftsIds, filters, activeFaceIds, favoriteFaceIds, onlyFaceIds]
  )
  const order = useMemo(() => filtered.map((f) => f.family), [filtered])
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

  const columns = viewMode === 'grid' ? Math.max(1, Math.floor((width - 32) / CARD_MIN)) : 1
  const rowCount = Math.ceil(filtered.length / columns)
  const posterHeight = Math.round(Math.min(previewSize, 300) * 1.3 + 64)
  const rowHeight = viewMode === 'list' ? 64 : viewMode === 'grid' ? GRID_ROW : posterHeight

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: viewMode === 'list' ? 12 : 4,
  })
  // A altura muda com o modo e com o tamanho da prévia.
  useEffect(() => { virtualizer.measure() }, [rowHeight, columns, virtualizer])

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
  const openMenu = (family: FamilyGroup, e: MouseEvent) => {
    e.preventDefault()
    const ids = selectedSet.has(family.family) ? selectedFaceIds() : family.faces.map((f) => f.id)
    setMenu({ x: e.clientX, y: e.clientY, ids })
  }
  const sendToConverter = (ids: number[]) => {
    useStore.setState({ converterFaceIds: ids })
    setMenu(null)
    navigate('/converter')
  }

  const addToCollection = async (collectionId: number) => {
    const ids = selectedFaceIds()
    await Promise.all(ids.map((faceId) => invokeSafe(COMMANDS.add_face_to_collection, { collectionId, faceId })))
    await useStore.getState().refreshCollections()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!selectedFamilies.length || (e.target as HTMLElement).closest('input, select, textarea')) return
    if (e.key === ' ') {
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
          <div className="lib-menu" role="menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
            <button type="button" role="menuitem" onClick={() => sendToConverter(menu.ids)}>
              Converter para… <span className="muted">({menu.ids.length} {menu.ids.length === 1 ? 'estilo' : 'estilos'})</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { setFacesActive(menu.ids, true); setMenu(null) }}>Ativar</button>
            <button type="button" role="menuitem" onClick={() => { setFacesActive(menu.ids, false); setMenu(null) }}>Desativar</button>
          </div>
        </div>
      )}
      <FilterChips resultCount={filtered.length} />

      {(activeCollection || activeSmart) && (
        <div className="lib-selection" role="status">
          <span className="side-item__dot" style={{ background: (activeCollection ?? activeSmart)!.color }} aria-hidden="true" />
          <span>Mostrando {activeSmart ? 'a coleção inteligente' : 'a coleção'} <strong>{(activeCollection ?? activeSmart)!.name}</strong></span>
          <button type="button" className="lib-icon" aria-label="Mostrar a biblioteca inteira"
            onClick={() => activeSmart ? useStore.getState().applySmartCollection(null) : useStore.getState().showCollection(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {selectedFamilies.length > 1 && (
        <SelectionBar
          collections={collections}
          onAddToCollection={(id) => addToCollection(id).catch(console.error)}
          count={selectedFamilies.length}
          onActivate={(active) => setFacesActive(selectedFaceIds(), active)}
          onFavorite={() => setFavorites(selectedFaceIds(), true).catch(console.error)}
          onClear={() => useStore.setState({ selectedFamilies: [] })}
        />
      )}

      {filtered.length === 0 ? (
        <div className="lib-empty">
          <h3>{families.length === 0 ? 'Nenhuma fonte ainda' : 'Nada encontrado'}</h3>
          <p>{families.length === 0 ? 'Adicione uma pasta de fontes para começar. A indexação roda em segundo plano.' : 'Tente outra busca ou limpe os filtros.'}</p>
          {families.length === 0 && <Button variant="primary" leftIcon={<FolderPlus size={16} />} onClick={() => addFolder().catch(console.error)}>Adicionar pasta</Button>}
          {families.length > 0 && filtering && <Button variant="ghost" onClick={() => { useStore.getState().clearFilters(); useStore.getState().setSearchQuery('') }}>Limpar busca e filtros</Button>}
        </div>
      ) : (
        <div ref={scrollRef} className="lib-scroll" tabIndex={0} onKeyDown={onKeyDown}
          role={viewMode === 'grid' ? 'grid' : 'listbox'} aria-multiselectable="true" aria-label="Famílias de fontes">
          <div className="lib-canvas" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((row) => {
              const style = { top: 0, height: row.size, transform: `translateY(${row.start}px)` }
              if (viewMode === 'grid') {
                const items = filtered.slice(row.index * columns, row.index * columns + columns)
                return (
                  <div key={row.key} className="lib-grid-row" role="row" style={{ ...style, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                    {items.map((family) => (
                      <FamilyCard key={family.family} family={family} selected={selectedSet.has(family.family)}
                        onClick={(e) => onItemClick(family.family, e)} onDragStart={(e) => onDragStart(family, e)} onContextMenu={(e) => openMenu(family, e)} />
                    ))}
                  </div>
                )
              }
              const family = filtered[row.index]
              return (
                <FamilyRow key={family.family} family={family} poster={viewMode === 'poster'} style={style}
                  text={previewText} size={viewMode === 'poster' ? Math.min(previewSize, 300) : Math.min(previewSize, 34)}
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

function SelectionBar({ count, collections, onAddToCollection, onActivate, onFavorite, onClear }: {
  count: number
  collections: Array<{ id: number; name: string }>
  onAddToCollection: (id: number) => void
  onActivate: (active: boolean) => void
  onFavorite: () => void
  onClear: () => void
}) {
  return (
    <div className="lib-selection" role="region" aria-label="Ações em lote">
      <strong>{count} famílias selecionadas</strong>
      <Button size="sm" variant="primary" onClick={() => onActivate(true)}>Ativar</Button>
      <Button size="sm" variant="secondary" onClick={() => onActivate(false)}>Desativar</Button>
      <Button size="sm" variant="ghost" leftIcon={<Star size={14} />} onClick={onFavorite}>Favoritar (F)</Button>
      {collections.length > 0 && (
        <select aria-label="Adicionar à coleção" value="" onChange={(e) => e.target.value && onAddToCollection(Number(e.target.value))}>
          <option value="">Adicionar à coleção…</option>
          {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <Button size="sm" variant="ghost" onClick={onClear}>Limpar seleção</Button>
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
  return (
    <button type="button" className="act-switch" role="switch" aria-checked={st.allActive}
      data-partial={st.activeCount > 0 && !st.allActive} disabled={st.busy}
      aria-label={st.allActive ? `Desativar ${family.family}` : `Ativar ${family.family}`}
      onClick={(e) => { e.stopPropagation(); useStore.getState().setFacesActive(st.ids, !st.allActive) }} />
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
  const meta = (
    <div className="lib-row__meta">
      <div className="lib-row__name">
        <span>{family.family}</span>
        {family.hasVariable && <span className="lib-badge lib-badge--accent">VAR</span>}
        {family.formats.map((fmt) => <span key={fmt} className="lib-badge">{fmt}</span>)}
        {st.pinned && <Pin size={12} aria-label="Fixada" style={{ color: 'var(--color-accent)', flexShrink: 0 }} />}
      </div>
      <div className="lib-row__sub">
        <span>{family.faceCount} {family.faceCount === 1 ? 'estilo' : 'estilos'}</span>
        {st.activeCount > 0 && <span className="lib-row__active">● {st.activeCount} {st.activeCount === 1 ? 'ativa' : 'ativas'}</span>}
      </div>
    </div>
  )
  return (
    <div className={poster ? 'lib-row lib-row--poster' : 'lib-row'} style={style} role="option" aria-selected={selected} onClick={onClick}
      draggable onDragStart={onDragStart} onContextMenu={onContextMenu}>
      {poster ? (
        <>
          <div className="lib-row__meta">
            <ActivationSwitch family={family} />
            {meta}
            <span style={{ flex: 1 }} />
            <FavoriteButton family={family} />
          </div>
          <div className="lib-row__preview"><PreviewText faceId={rep.id} text={text} size={size} /></div>
        </>
      ) : (
        <>
          <ActivationSwitch family={family} />
          {meta}
          <div className="lib-row__preview"><PreviewText faceId={rep.id} text={text} size={size} /></div>
          <div className="lib-row__actions"><FavoriteButton family={family} /></div>
        </>
      )}
    </div>
  )
}

function FamilyCard({ family, selected, onClick, onDragStart, onContextMenu }: {
  family: FamilyGroup; selected: boolean; onClick: (e: MouseEvent) => void; onDragStart: (e: DragEvent) => void; onContextMenu: (e: MouseEvent) => void
}) {
  const rep = representativeFace(family)
  return (
    <div className="lib-card" role="gridcell" aria-selected={selected} onClick={onClick} draggable onDragStart={onDragStart} onContextMenu={onContextMenu}>
      <div className="lib-card__aa"><PreviewText faceId={rep.id} text="Aa" size={64} /></div>
      <div className="lib-card__foot">
        <strong title={family.family}>{family.family}</strong>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <FavoriteButton family={family} />
          <ActivationSwitch family={family} />
        </span>
      </div>
    </div>
  )
}
