import { useVirtualizer } from '@tanstack/react-virtual'
import { useRef, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Filter, ChevronDown, ChevronRight, Eye, Grid, List, Maximize2 } from 'lucide-react'
import { clsx } from 'clsx'
import { Button, Chip, Toggle, Select } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'

const CLASSIFICATIONS = [
  { value: 'serif', label: 'Serif' },
  { value: 'sans', label: 'Sans' },
  { value: 'script', label: 'Script' },
  { value: 'display', label: 'Display' },
  { value: 'mono', label: 'Mono' },
  { value: 'handwriting', label: 'Manuscrita' },
]

export function Library() {
  const navigate = useNavigate()
  const {
    families,
    searchQuery,
    setSearchQuery,
    filters,
    setFilters,
    clearFilters,
    viewMode,
    setViewMode,
    selectedFaceIds,
    toggleFaceSelection,
    activeFaceIds,
    toggleFaceActivation,
    pinnedFaceIds,
    favoriteFaceIds,
    toggleFavorite,
    activating,
  } = useStore()
  const [adding, setAdding] = useState(false)

  const listRef = useRef<HTMLDivElement>(null)
  const filteredFamilies = useMemo(() => {
    let result = families
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      result = result.filter((f) => f.family.toLowerCase().includes(q))
    }
    if (filters.classification.length) {
      result = result.filter((f) => f.faces.some((face) => filters.classification.includes(face.classification || '')))
    }
    if (filters.variableOnly) {
      result = result.filter((f) => f.hasVariable)
    }
    if (filters.activeOnly) {
      result = result.filter((f) => f.activeCount > 0)
    }
    if (filters.favoritesOnly) {
      result = result.filter((f) => f.favoriteCount > 0)
    }
    return result
  }, [families, searchQuery, filters])

  const rowHeight = viewMode === 'list' ? 56 : viewMode === 'grid' ? 104 : 168
  const rowVirtualizer = useVirtualizer({ count: filteredFamilies.length, getScrollElement: () => listRef.current, estimateSize: () => rowHeight, overscan: 10 })
  const addFolder = async () => {
    if (adding) return
    setAdding(true)
    try {
      const path = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
      if (path) await invokeSafe(COMMANDS.add_folder, { path, watch: true })
    } finally { setAdding(false) }
  }

  const hasActiveFilters = filters.classification.length > 0 || filters.variableOnly || filters.activeOnly || filters.favoritesOnly

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-bg-elevated/50 sticky top-[56px] z-10">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle" size={18} aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtrar famílias…"
            className="w-full pl-10 pr-4 py-2 bg-bg border border-border rounded-lg text-sm transition-fast focus:border-accent focus:ring-2 focus:ring-accent-muted"
            aria-label="Filtrar famílias"
          />
        </div>

        <div className="flex items-center gap-2">
          <Select
            placeholder="Classificação"
            options={CLASSIFICATIONS}
            value={filters.classification.join(',')}
            onChange={(e) => setFilters({ classification: e.target.value ? e.target.value.split(',') : [] })}
            className="w-40"
          />

          <Toggle
            checked={filters.variableOnly}
            onChange={(checked) => setFilters({ variableOnly: checked })}
            label="Variável"
            size="sm"
          />

          <Toggle
            checked={filters.activeOnly}
            onChange={(checked) => setFilters({ activeOnly: checked })}
            label="Ativas"
            size="sm"
          />

          <Toggle
            checked={filters.favoritesOnly}
            onChange={(checked) => setFilters({ favoritesOnly: checked })}
            label="★"
            size="sm"
            aria-label="Apenas favoritas"
          />

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpar filtros
            </Button>
          )}

          <div className="w-px h-6 bg-border mx-1" aria-hidden="true" />

          <div className="flex rounded-md bg-bg border border-border" role="group" aria-label="Modo de visualização">
            {[
              { mode: 'list' as const, icon: List, label: 'Lista' },
              { mode: 'grid' as const, icon: Grid, label: 'Grade' },
              { mode: 'poster' as const, icon: Maximize2, label: 'Pôster' },
            ].map(({ mode, icon: Icon, label }) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={clsx(
                  'p-2 rounded-md transition-fast',
                  viewMode === mode ? 'bg-accent-muted text-accent' : 'text-muted hover:text-fg hover:bg-bg-hover'
                )}
                aria-pressed={viewMode === mode}
                aria-label={label}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Lista Virtualizada */}
      <div
        ref={listRef}
        className="flex-1 overflow-auto"
        role="list"
        aria-label="Famílias de fontes"
      >
        <div style={{ height: rowVirtualizer.getTotalSize() }}>
          {rowVirtualizer.getVirtualItems().map((virtualRow) => (
            <FamilyRow
              key={filteredFamilies[virtualRow.index].family}
              family={filteredFamilies[virtualRow.index]}
              viewMode={viewMode}
              onPreview={() => navigate('/preview')}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: `${virtualRow.size}px`, transform: `translateY(${virtualRow.start}px)` }}
            />
          ))}
        </div>
      </div>

      {/* Estado vazio */}
      {filteredFamilies.length === 0 && (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-subtle mb-4" aria-hidden="true">
            <path d="M4 7V4h16v3" />
            <path d="M9 20h6" />
            <path d="M12 4v16" />
            <path d="M8 12h8" />
          </svg>
          <h3 className="text-lg font-medium text-fg mb-1">Nenhuma fonte encontrada</h3>
          <p className="text-sm text-muted mb-4">
            {searchQuery || hasActiveFilters ? 'Tente ajustar sua busca ou filtros' : 'Arraste uma pasta de fontes aqui para começar'}
          </p>
          {(!searchQuery && !hasActiveFilters) && (
            <Button variant="primary" onClick={addFolder} disabled={adding}>{adding ? 'Adicionando…' : 'Adicionar pasta'}</Button>
          )}
        </div>
      )}
    </div>
  )
}

interface FamilyRowProps {
  family: ReturnType<typeof useStore.getState>['families'][0]
  viewMode: 'list' | 'grid' | 'poster'
  onPreview: () => void
  style: React.CSSProperties
}

function FamilyRow({ family, viewMode, onPreview, style }: FamilyRowProps) {
  const {
    activeFaceIds,
    toggleFaceActivation,
    pinnedFaceIds,
    favoriteFaceIds,
    toggleFavorite,
    activating,
    selectedFaceIds,
    toggleFaceSelection,
    toggleCompare,
    compareFaceIds,
    setPosterMode,
  } = useStore()
  const toggleFamilyActivation = async () => {
    const isFullyActive = family.faces.every((face) => activeFaceIds.has(face.id))
    await invokeSafe(isFullyActive ? COMMANDS.deactivate_family : COMMANDS.activate_family, {
      faces: family.faces.map((face) => [face.id, face.filePath]),
    })
    useStore.getState().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces))
  }

  const isActive = family.activeCount > 0 && family.activeCount === family.faceCount
  const isPartiallyActive = family.activeCount > 0 && family.activeCount < family.faceCount
  const isPinned = family.faces.some((f) => pinnedFaceIds.has(f.id))
  const isFavorite = family.faces.some((f) => favoriteFaceIds.has(f.id))
  const isSelected = family.faces.some((f) => selectedFaceIds.includes(f.id))
  const isActivating = family.faces.some((f) => activating.has(f.id))

  return (
    <div
      style={style}
      className={clsx(
        'flex gap-3 px-4 py-2 border-b border-border/50',
        viewMode === 'list' ? 'items-center' : 'items-start',
        viewMode === 'poster' && 'bg-bg-elevated/30',
        'hover:bg-bg-hover transition-fast',
        isSelected && 'bg-accent-muted/50'
      )}
      role="listitem"
    >
      <input
        type="checkbox"
        checked={isSelected}
        onChange={() => toggleFaceSelection(family.faces[0].id)}
        className="w-4 h-4 accent-accent"
        aria-label={`Selecionar família ${family.family}`}
      />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 truncate">
          <span className="font-medium text-fg truncate">{family.family}</span>
          {family.hasVariable && <Chip variant="accent" size="sm" label="VAR" />}
          {family.formats.map((fmt) => (
            <Chip key={fmt} variant="outline" size="sm" label={fmt} />
          ))}
        </div>
        <div className="flex items-center gap-3 text-sm text-muted mt-0.5">
          <span>{family.faceCount} estilos</span>
          {family.activeCount > 0 && (
            <span className="flex items-center gap-1 text-success">
              <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden="true" />
              {family.activeCount} ativas
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onPreview} aria-label={`Abrir prévia de ${family.family}`}>
          <Eye size={16} />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => { toggleCompare(family.faces[0].id); onPreview() }} aria-label={`Comparar ${family.family}`} aria-pressed={compareFaceIds.includes(family.faces[0].id)}>
          <ChevronRight size={16} />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => { setPosterMode(family.faces[0].id); onPreview() }} aria-label={`Abrir pôster de ${family.family}`}>
          <Maximize2 size={16} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => toggleFavorite(family.faces[0].id).catch(console.error)}
          aria-label={isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
          aria-pressed={isFavorite}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill={isFavorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
        </Button>

        <Button
          variant={isActive || isPartiallyActive ? 'primary' : 'ghost'}
          size="sm"
          onClick={() => toggleFamilyActivation().catch(console.error)}
          disabled={isActivating}
          aria-label={isActive ? 'Desativar família' : 'Ativar família'}
          aria-pressed={isActive || isPartiallyActive}
        >
          {isActivating ? (
            <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
            </svg>
          )}
        </Button>

        {isPinned && (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent" aria-label="Fixada">
  <title>Fixada - ativa ao iniciar</title>
            <path d="M12 17v5M9 12h6M9 12a9 9 0 0 1 6 0M12 23a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" />
          </svg>
        )}
      </div>
    </div>
  )
}
