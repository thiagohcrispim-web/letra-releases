import { describe, expect, it } from 'vitest'
import { buildQueue, issuesByPath } from './health'

describe('issuesByPath', () => {
  it('marca cada caminho com o tipo de aviso', () => {
    const r = issuesByPath({
      duplicates: [{ items: [{ path: 'a.ttf' }, { path: 'b.ttf' }] }],
      conflicts: [{ items: [{ path: 'c.otf' }] }],
      corrupt: [{ path: 'd.ttf' }],
      missing: [],
    })
    expect(r).toEqual({ 'a.ttf': 'duplicate', 'b.ttf': 'duplicate', 'c.otf': 'conflict', 'd.ttf': 'corrupt' })
  })
})

describe('buildQueue', () => {
  it('monta um aviso por problema, com a ação que nunca apaga', () => {
    const q = buildQueue({
      duplicates: [{ key: 'h', items: [{ fileId: 1, path: 'C:\\A\\Play.ttf', mtime: 0, size: 1 }, { fileId: 2, path: 'C:/B/Play.ttf', mtime: 0, size: 1 }] }],
      conflicts: [{ key: 'Brandon-Bold', items: [{ faceId: 3, path: 'x.otf', version: '1.0', mtime: 0 }, { faceId: 4, path: 'y.otf', version: '2.0', mtime: 0 }] }],
      corrupt: [],
      missing: [{ faceId: 5, fullName: 'Gotham Book', path: 'E:/g.otf', collections: 0 }],
    })
    expect(q.map((i) => i.kind)).toEqual(['duplicate', 'conflict', 'missing'])
    expect(q[0].title).toBe('Play')
    expect(q[0].action).toEqual({ label: 'Esconder a cópia antiga', command: 'ignore_duplicate_file', args: { fileId: 2 } })
    expect(q[0].files[0].inUse).toBe(true)
    expect(q[2].action).toBeUndefined()
  })
})
