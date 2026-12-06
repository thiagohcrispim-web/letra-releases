import { describe, expect, it } from 'vitest'
import { collectionNames, facesWithTag } from './autoCollections'

describe('facesWithTag', () => {
  it('devolve só as faces que têm a tag', () => {
    const m = new Map([[1, [10, 11]], [2, [11]], [3, [12]]])
    expect(facesWithTag(m, 11)).toEqual([1, 2])
    expect(facesWithTag(m, 99)).toEqual([])
  })
})

describe('collectionNames', () => {
  it('só pastas viram coleção, sem repetir as que já existem', () => {
    const items = [
      { name: '01. Serif', count: 3, origin: 'pasta' as const },
      { name: '02. Script', count: 2, origin: 'pasta' as const },
      { name: 'Variável', count: 9, origin: 'conteúdo' as const },
    ]
    expect(collectionNames(items, ['02. script'])).toEqual(['01. Serif'])
  })
})
