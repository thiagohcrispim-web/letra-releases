import { describe, expect, it } from 'vitest'
import { buildQueue, day, issuesByPath, oldDuplicateCopies, shownPath, familyTone } from './health'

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

describe('cópias duplicadas para a Lixeira', () => {
  const d = (items: Array<[number, number]>) => ({ key: 'k', items: items.map(([fileId, mtime]) => ({ fileId, mtime, path: `C:/F${fileId}/a.ttf`, size: 1 })) })
  it('nunca inclui a cópia mais nova de cada grupo', () => {
    const data = { duplicates: [d([[1, 100], [2, 300], [3, 200]]), d([[4, 50], [5, 50]])] }
    expect(oldDuplicateCopies(data).sort()).toEqual([1, 3, 5])
  })
  it('o aviso oferece só as antigas e mostra a mais nova como usada', () => {
    const [issue] = buildQueue({ duplicates: [d([[1, 100], [2, 300]])], conflicts: [], corrupt: [], missing: [] })
    expect(issue.trashFileIds).toEqual([1])
    expect(issue.files[0].inUse).toBe(true)
    expect(issue.files[0].path).toBe("C:/F2")
  })
})

describe('datas e caminhos da Saúde', () => {
  it('data em nanossegundos, ms ou s dá o mesmo dia', () => {
    const ms = Date.UTC(2021, 3, 30, 12)
    expect(day(ms * 1e6)).toBe(day(ms))
    expect(day(ms / 1000)).toBe(day(ms))
    expect(day(ms)).not.toBe('Invalid Date')
    expect(day(0)).toBe('')
  })
  it('esconde o prefixo do Windows nos caminhos', () => {
    expect(shownPath(String.raw`\\?\G:\Fontes\a.ttf`)).toBe(String.raw`G:\Fontes\a.ttf`)
    expect(shownPath(String.raw`\\?\UNC\srv\x\a.ttf`)).toBe(String.raw`\\srv\x\a.ttf`)
    expect(shownPath(String.raw`C:\a.ttf`)).toBe(String.raw`C:\a.ttf`)
  })
})

describe('familyTone', () => {
  it('vinho vence conflito; sem aviso não pinta', () => {
    expect(familyTone([undefined, 'conflict'])).toBe('conflict')
    expect(familyTone(['conflict', 'corrupt'])).toBe('broken')
    expect(familyTone(['missing'])).toBe('broken')
    expect(familyTone(['duplicate', undefined])).toBeNull()
  })
})
