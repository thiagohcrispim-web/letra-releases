import { describe, expect, it } from 'vitest'
import { markHintSeen, nextHint } from './hints'

function memory() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
}

describe('dicas pontuais', () => {
  it('mostra uma por vez, na ordem, e para quando todas foram vistas', () => {
    const s = memory()
    expect(nextHint(s)?.id).toBe('preview-edit')
    markHintSeen('preview-edit', s)
    expect(nextHint(s)?.id).toBe('context-menu')
    markHintSeen('collections-drag', s)
    markHintSeen('context-menu', s)
    expect(nextHint(s)).toBeNull()
  })
})
