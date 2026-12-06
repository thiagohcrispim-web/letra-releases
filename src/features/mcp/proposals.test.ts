import { describe, expect, it } from 'vitest'
import { changeRows, keepsSameName, resultFiles, type Proposal } from './proposals'

const p = (over: Partial<Proposal['payload']> = {}): Proposal => ({
  id: 1, created_at: '', client: 'claude-desktop', kind: 'copy', face_id: 3, title: 'Inter Livro', status: 'pending', result: '',
  payload: { summary: 'x', changes: { names: { family: 'Inter Livro' }, metrics: { lineGap: 120 } }, ...over },
})

describe('propostas', () => {
  it('mostra antes e depois e marca métricas sensíveis', () => {
    const info = { names: { family: 'Inter' }, metrics: { lineGap: 0 } } as never
    const rows = changeRows(p(), info)
    expect(rows).toEqual([
      { label: 'Família', before: 'Inter', after: 'Inter Livro' },
      { label: 'Entrelinha extra', before: '0', after: '120', warn: true },
    ])
  })
  it('avisa quando a cópia mantém o nome', () => {
    expect(keepsSameName(p())).toBe(false)
    expect(keepsSameName(p({ changes: { metrics: { lineGap: 1 } } }))).toBe(true)
  })
  it('lê os arquivos gerados', () => {
    expect(resultFiles({ ...p(), result: '{"files":["C:/a.otf"]}' })).toEqual(['C:/a.otf'])
    expect(resultFiles({ ...p(), result: 'Recusada' })).toEqual([])
  })
})
