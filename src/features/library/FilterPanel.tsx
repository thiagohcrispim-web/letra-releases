import { useMemo, useState } from 'react'
import { Chip } from '@components'
import { useStore } from '@lib/store'
import { displayFormat } from './filtering'

const TAGS_SHOWN = 24

/** Filtros extras: formato, tags (as mais usadas primeiro) e pasta de origem. */
export function FilterPanel() {
  const filters = useStore((s) => s.filters)
  const setFilters = useStore((s) => s.setFilters)
  const families = useStore((s) => s.families)
  const tags = useStore((s) => s.tags)
  const folders = useStore((s) => s.folders)
  const [tagQuery, setTagQuery] = useState('')
  const [allTags, setAllTags] = useState(false)

  // Só os formatos que existem na biblioteca, com a contagem de estilos.
  const formats = useMemo(() => {
    const count = new Map<string, number>()
    for (const fam of families) for (const face of fam.faces) {
      const f = displayFormat(face)
      count.set(f, (count.get(f) ?? 0) + 1)
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1])
  }, [families])

  const q = tagQuery.trim().toLowerCase()
  const sortedTags = useMemo(() => [...tags].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')), [tags])
  const visibleTags = sortedTags.filter((t) => !q || t.name.toLowerCase().includes(q))
  const shownTags = allTags || q ? visibleTags : visibleTags.slice(0, TAGS_SHOWN)

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  return (
    <div className="lib-panel" role="region" aria-label="Mais filtros">
      <div className="lib-panel__row">
        <span className="lib-panel__label">Formato</span>
        {formats.map(([fmt, n]) => (
          <Chip key={fmt} size="sm" label={`${fmt} · ${n.toLocaleString('pt-BR')}`} variant={filters.formats.includes(fmt) ? 'selected' : 'default'}
            aria-pressed={filters.formats.includes(fmt)} onClick={() => setFilters({ formats: toggle(filters.formats, fmt) })} />
        ))}
      </div>

      <div className="lib-panel__row">
        <span className="lib-panel__label">Tags</span>
        {tags.length > 8 && (
          <input className="lib-panel__search" value={tagQuery} placeholder="Buscar tag…" aria-label="Buscar tag" onChange={(e) => setTagQuery(e.target.value)} />
        )}
        {shownTags.map((t) => (
          <Chip key={t.id} size="sm" label={`${t.name} · ${t.count.toLocaleString('pt-BR')}`}
            variant={filters.tagIds.includes(t.id) ? 'selected' : 'default'} aria-pressed={filters.tagIds.includes(t.id)}
            onClick={() => setFilters({ tagIds: toggle(filters.tagIds, t.id) })} />
        ))}
        {!tags.length && <span className="muted">Nenhuma tag ainda: selecione fontes e tecle T, ou gere tags automáticas em Ajustes.</span>}
        {!allTags && !q && visibleTags.length > TAGS_SHOWN && (
          <button type="button" className="lib-panel__more" onClick={() => setAllTags(true)}>+{visibleTags.length - TAGS_SHOWN} tags</button>
        )}
      </div>

      {folders.length > 0 && (
        <div className="lib-panel__row">
          <span className="lib-panel__label">Pasta</span>
          <select aria-label="Filtrar por pasta" value={filters.folder ?? ''} onChange={(e) => setFilters({ folder: e.target.value || null })}>
            <option value="">Todas as pastas</option>
            {folders.map((f) => <option key={f.id} value={f.path}>{f.path}</option>)}
          </select>
        </div>
      )}
    </div>
  )
}
