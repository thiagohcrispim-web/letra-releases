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

describe('M3', () => {
  it('palavras de teste incluem os pares propostos', async () => {
    const { kernWords, kernSpans, organizeRows } = await import('./proposals')
    const pairs = [{ left: 'A', right: 'V', value: -80 }]
    expect(kernWords(pairs)[0]).toBe('AV')
    expect(kernWords([])).toEqual(['AVATAR', 'Tô', 'café'])
    const spans = kernSpans('AVA', pairs, 1000)
    expect(spans[0].em).toBeCloseTo(-0.08)
    expect(spans[1].em).toBe(0)
    expect(organizeRows([{ op: 'add_tag', tag: 'títulos', face_ids: [1, 2] }])[0]).toEqual({ label: 'Pôr a tag', target: 'títulos', count: 2 })
  })
})
