import { describe, expect, it } from 'vitest'
import { issuesByPath } from './health'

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
