import { describe, expect, it } from 'vitest'
import { groupIndexedFaces, type IndexedFace } from './library'

describe('groupIndexedFaces', () => {
  it('groups decoded indexed rows and preserves active/favorite state', () => {
    const row: IndexedFace = { id: 7, fileId: 1, faceIndex: 0, family: 'Teste', subfamily: 'Regular', fullName: 'Teste Regular', postscriptName: 'Teste-Regular', weight: 400, width: 100, italic: false, classification: null, isVariable: false, glyphCount: 2, designer: null, foundry: null, version: null, license: null, embeddingFlags: null, scripts: '["latin"]', axesJson: '{}', featuresJson: '{}', filePath: 'x.ttf', fileSize: 1, fileMtime: 1, fileHash: 'x', format: 'TTF', status: 'ok', error: null, favorite: true }
    const result = groupIndexedFaces([row], new Set([7]))
    expect(result.families[0]).toMatchObject({ family: 'Teste', activeCount: 1, favoriteCount: 1 })
    expect(result.families[0].faces[0].scripts).toEqual(['latin'])
    expect(result.favorites.has(7)).toBe(true)
  })
})
