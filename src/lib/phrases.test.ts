import { describe, expect, it } from 'vitest'
import { DAILY_PHRASES, effectivePreviewText, nextDailyPhrase } from './phrases'

function memory() {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
}

describe('frase do dia', () => {
  it('tem 9 frases e troca a cada abertura', () => {
    expect(DAILY_PHRASES).toHaveLength(9)
    const s = memory()
    const seen = Array.from({ length: 9 }, () => nextDailyPhrase(s))
    expect(new Set(seen).size).toBe(9)
    expect(nextDailyPhrase(s)).toBe(seen[0])
  })

  it('texto em branco volta para a frase do dia', () => {
    expect(effectivePreviewText('', 'Frase')).toBe('Frase')
    expect(effectivePreviewText('   ', 'Frase')).toBe('Frase')
    expect(effectivePreviewText('Meu texto', 'Frase')).toBe('Meu texto')
  })
})
