import { useState } from 'react'
import { Chip } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { CLASSIFICATIONS, PREVIEW_PRESETS, hasActiveFilters } from './filtering'
import { effectivePreviewText } from '@lib/phrases'
import { FilterPanel } from './FilterPanel'
import { GROUP_OPTIONS, SORT_OPTIONS } from './grouping'
import type { GroupBy, SortBy } from '@lib/store'

/** Filtros (abertos pelo ícone da busca), tamanho da prévia e textos salvos. Os chips alternam ao clicar. */
export function FilterChips({ resultCount }: { resultCount: number }) {
  const filters = useStore((s) => s.filters)
  const setFilters = useStore((s) => s.setFilters)
  const clearFilters = useStore((s) => s.clearFilters)
  const previewSize = useStore((s) => s.previewSize)
  const customPreviewTexts = useStore((s) => s.customPreviewTexts)
  const dailyPhrase = useStore((s) => s.dailyPhrase)
  const searchQuery = useStore((s) => s.searchQuery)
  const supportsTextIds = useStore((s) => s.supportsTextIds)
  const previewText = useStore((s) => s.previewText)
  const [checking, setChecking] = useState(false)
  const [panel, setPanel] = useState(false)
  const groupBy = useStore((s) => s.groupBy)
  const sortBy = useStore((s) => s.sortBy)
  const extraActive = filters.formats.length + filters.tagIds.length + (filters.folder ? 1 : 0)

  // Lê o cmap de cada fonte no núcleo; pode levar alguns segundos em bibliotecas grandes.
  const toggleSupports = async () => {
    if (supportsTextIds) { useStore.setState({ supportsTextIds: null }); return }
    setChecking(true)
    try {
      const ids = await invokeSafe<number[]>(COMMANDS.faces_supporting_text, { text: effectivePreviewText(previewText, dailyPhrase) })
      useStore.setState({ supportsTextIds: new Set(ids) })
    } finally { setChecking(false) }
  }

  const saveSmart = async () => {
    const name = window.prompt('Nome da coleção inteligente')?.trim()
    if (!name) return
    const id = await invokeSafe<number>(COMMANDS.save_smart_collection, {
      id: null, name, color: '#e87d1a', rules: { query: searchQuery, filters },
    }).catch((err) => { window.alert(String(err)); return null })
    if (id == null) return
    await useStore.getState().refreshCollections()
    useStore.getState().applySmartCollection(id)
  }

  const onTextChoice = (value: string) => {
    const st = useStore.getState()
    if (value.startsWith('t:')) st.setPreviewText(value.slice(2))
    else if (value === 'save') st.setCustomPreviewTexts([previewText, ...customPreviewTexts].slice(0, 20))
    else if (value === 'remove') st.setCustomPreviewTexts(customPreviewTexts.filter((t) => t !== previewText))
  }

  const toggleClass = (value: string) =>
    setFilters({
      classification: filters.classification.includes(value)
        ? filters.classification.filter((c) => c !== value)
        : [...filters.classification, value],
    })

  const chip = (label: string, on: boolean, onClick: () => void, title?: string) => (
    <Chip key={label} size="sm" label={label} variant={on ? 'selected' : 'default'} aria-pressed={on} onClick={onClick} title={title} />
  )

  return (
    <>
    <div className="lib-filters" role="toolbar" aria-label="Filtros da biblioteca">
      {CLASSIFICATIONS.map((c) => chip(c.label, filters.classification.includes(c.value), () => toggleClass(c.value)))}
      <span className="lib-filters__sep" aria-hidden="true" />
      {chip('Variável', filters.variableOnly, () => setFilters({ variableOnly: !filters.variableOnly }))}
      {chip('★ Favoritas', filters.favoritesOnly, () => setFilters({ favoritesOnly: !filters.favoritesOnly }))}
      {chip('● Ativas', filters.activeOnly, () => setFilters({ activeOnly: !filters.activeOnly }))}
      {chip('Livre comercial', filters.commercialOnly, () => setFilters({ commercialOnly: !filters.commercialOnly }), 'Só fontes com licença que permite uso comercial')}
      {chip('Com acentos e ç', filters.ptBrOnly, () => setFilters({ ptBrOnly: !filters.ptBrOnly }), 'Só fontes com ÁÃÇÉÊÕ…')}
      {chip(checking ? 'Verificando…' : 'Suporta meu texto', supportsTextIds !== null, () => { if (!checking) toggleSupports().catch(console.error) },
        'Só fontes que têm todos os caracteres do texto de prévia')}
      {chip('Itálico', filters.italic === true, () => setFilters({ italic: filters.italic === true ? null : true }))}
      <span className="lib-filters__sep" aria-hidden="true" />
      <label className="lib-filters__range">
        Peso ≥ {filters.weightRange[0]}
        <input
          type="range" min={100} max={900} step={100} value={filters.weightRange[0]}
          onChange={(e) => setFilters({ weightRange: [Number(e.target.value), filters.weightRange[1]] })}
          aria-label="Peso mínimo"
        />
      </label>
      <label className="lib-filters__range">
        Largura
        <select
          value={`${filters.widthRange[0]}-${filters.widthRange[1]}`}
          onChange={(e) => {
            const [min, max] = e.target.value.split('-').map(Number)
            setFilters({ widthRange: [min, max] })
          }}
          aria-label="Largura"
        >
          <option value="50-200">Todas</option>
          <option value="50-87">Condensada</option>
          <option value="100-100">Normal</option>
          <option value="112-200">Expandida</option>
        </select>
      </label>
      <span className="lib-filters__sep" aria-hidden="true" />
      <Chip size="sm" variant={panel || extraActive ? 'selected' : 'default'} aria-expanded={panel} onClick={() => setPanel(!panel)}
        label={extraActive ? `Mais filtros (${extraActive})` : 'Mais filtros'} />
      {hasActiveFilters(filters) && chip('Limpar', false, clearFilters)}
      {(hasActiveFilters(filters) || searchQuery.trim()) && chip('Salvar como coleção inteligente', false, saveSmart)}
      <span className="lib-filters__spacer" />
      <label className="lib-filters__range">
        Agrupar
        <select aria-label="Agrupar por" value={groupBy} onChange={(e) => useStore.getState().setGroupBy(e.target.value as GroupBy)}>
          {GROUP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <label className="lib-filters__range">
        Ordenar
        <select aria-label="Ordenar por" value={sortBy} onChange={(e) => useStore.getState().setSortBy(e.target.value as SortBy)}>
          {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <span className="lib-filters__range" aria-live="polite">{resultCount.toLocaleString('pt-BR')} famílias</span>
      <label className="lib-filters__range">
        Tamanho {previewSize}pt
        <input type="range" min={8} max={300} value={previewSize} aria-label="Tamanho da prévia"
          onChange={(e) => useStore.getState().setPreviewSize(Number(e.target.value))} />
      </label>
      <select aria-label="Textos de exemplo salvos" value="" onChange={(e) => onTextChoice(e.target.value)}>
        <option value="">Aa ▾</option>
        <optgroup label="Prontos">
          <option value="t:">Frase do dia</option>
          {PREVIEW_PRESETS.map((p) => <option key={p.label} value={`t:${p.text}`}>{p.label}</option>)}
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
    </div>
    {panel && <FilterPanel />}
    </>
  )
}
