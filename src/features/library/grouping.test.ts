import { describe, expect, it } from 'vitest'
import type { FamilyGroup, FontFace, LibraryFilters } from '@lib/store'
import { buildRows, groupFamilies, sortFamilies } from './grouping'
import { displayFormat, filterFamilies } from './filtering'

const face = (id: number, over: Partial<FontFace> = {}): FontFace => ({
  id, fileId: id, faceIndex: 0, family: `F${id}`, subfamily: 'Regular', fullName: `F${id}`, postscriptName: `F${id}`,
  weight: 400, width: 100, italic: false, classification: 'sans', isVariable: false, glyphCount: 10, designer: null,
  foundry: null, version: null, license: null, embeddingFlags: null, scripts: [], axes: {}, features: {},
  filePath: `G:\\Fontes\\03. Sans\\F${id}.otf`, fileSize: 1, fileMtime: id, fileHash: String(id), format: 'OTF',
  status: 'ok', active: false, error: null, ...over,
})
const fam = (f: FontFace): FamilyGroup => ({ family: f.family, faces: [f], faceCount: 1, formats: [f.format], hasVariable: f.isVariable, activeCount: 0, favoriteCount: 0 })

const base: LibraryFilters = {
  classification: [], variableOnly: false, activeOnly: false, favoritesOnly: false, ptBrOnly: false, commercialOnly: false,
  supportsText: '', weightRange: [100, 900], widthRange: [50, 200], italic: null, formats: [], tagIds: [], folder: null,
}

// Caminho canônico, como o indexador grava: prefixo longo do Windows.
const a = fam(face(1, { family: 'Alfa', classification: 'serif', format: 'TTF', filePath: '\\\\?\\G:\\Fontes\\01. Serif\\a.ttf' }))
const b = fam(face(2, { family: 'Beta' }))
const c = fam(face(3, { family: 'Gama', format: 'PFB', filePath: 'D:\\Outra\\c.pfb' }))
const ctx = (filters: Partial<LibraryFilters>, faceTags = new Map<number, number[]>()) => ({
  query: '', ftsIds: null, filters: { ...base, ...filters }, activeIds: new Set<number>(), favoriteIds: new Set<number>(), faceTags,
})

describe('filtros novos', () => {
  it('formato, Type 1, pasta e tag', () => {
    expect(displayFormat({ format: 'PFB', isVariable: false })).toBe('Type 1')
    expect(filterFamilies([a, b, c], ctx({ formats: ['OTF'] })).map((f) => f.family)).toEqual(['Beta'])
    expect(filterFamilies([a, b, c], ctx({ folder: 'g:/fontes' })).map((f) => f.family)).toEqual(['Alfa', 'Beta'])
    expect(filterFamilies([a, b, c], ctx({ tagIds: [7] }, new Map([[3, [7]]]))).map((f) => f.family)).toEqual(['Gama'])
  })
})

describe('agrupar e ordenar', () => {
  it('agrupa por tipo e pela pasta de primeiro nível', () => {
    const byType = groupFamilies([a, b, c], 'classification', { folders: [], tags: [], faceTags: new Map() })
    expect(byType.map((s) => [s.label, s.families.length])).toEqual([['Sans', 2], ['Serif', 1]])
    const byFolder = groupFamilies([a, b, c], 'folder', { folders: [{ id: 1, path: 'G:\\Fontes', addedAt: '', watch: true }], tags: [], faceTags: new Map() })
    expect(byFolder.map((s) => s.label)).toEqual(['01. Serif', '03. Sans', 'Outras pastas'])
  })

  it('família com duas tags aparece nos dois grupos, mas uma vez na navegação', () => {
    const tags = [{ id: 1, name: 'Logo', color: null, count: 1, auto: false }, { id: 2, name: 'Título', color: null, count: 1, auto: false }]
    const sections = groupFamilies([a, b], 'tag', { folders: [], tags, faceTags: new Map([[1, [1, 2]]]) })
    expect(sections.map((s) => s.label)).toEqual(['Logo', 'Título', 'Sem tag'])
    const { rows, order } = buildRows(sections, 1, new Set(['Título']))
    expect(rows.filter((r) => r.kind === 'header')).toHaveLength(3)
    expect(order).toEqual(['Alfa', 'Beta'])
  })

  it('ordena por mais recentes', () => {
    expect(sortFamilies([a, b, c], 'recent').map((f) => f.family)).toEqual(['Gama', 'Beta', 'Alfa'])
  })
})
