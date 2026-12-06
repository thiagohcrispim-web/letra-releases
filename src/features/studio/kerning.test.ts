import { describe, expect, it } from 'vitest'
import { dragValue, glyphLookup, kernValue, layoutText, pairKey, pairList } from './kerning'
import type { Glyph } from './svgGlyph'

const g = (name: string, ch: string | null, advance: number): Glyph => ({ name, unicode: ch ? ch.codePointAt(0)! : null, advance, lsb: 0, path: '' })
const glyphs = [g('A', 'A', 600), g('V', 'V', 580), g('o', 'o', 500), g('a.alt', null, 480)]

describe('kerning no Studio', () => {
  it('posiciona com avanço e kerning', () => {
    const find = glyphLookup(glyphs)
    const { placed, width } = layoutText('AVxo', find, (l, r) => (l === 'A' && r === 'V' ? -80 : 0))
    expect(placed.map((p) => [p.label, p.x])).toEqual([['A', 0], ['V', 520], ['o', 1100]])
    expect(width).toBe(1600)
    expect(find('a.alt')?.name).toBe('a.alt')
  })

  it('valor ajustado vence o original', () => {
    const base = new Map([[pairKey('A', 'V'), -60]])
    expect(kernValue(base, new Map(), 'A', 'V')).toBe(-60)
    expect(kernValue(base, new Map([[pairKey('A', 'V'), -90]]), 'A', 'V')).toBe(-90)
    expect(kernValue(base, new Map(), 'V', 'o')).toBe(0)
  })

  it('arrastar anda em passos de 5 (Alt = 1) e tem limite', () => {
    expect(dragValue(-60, -12)).toBe(-70)
    expect(dragValue(-60, -12, true)).toBe(-72)
    expect(dragValue(0, -5000)).toBe(-2000)
  })

  it('lista: ajustados, comuns e os da fonte, com busca', () => {
    const has = (l: string) => ['A', 'V', 'T', 'o'].includes(l)
    const list = pairList([{ left: 'V', right: 'o', value: -30 }, { left: 'A', right: 'V', value: -60 }], new Map([[pairKey('T', 'o'), -50]]), has, '')
    expect(list[0]).toEqual({ left: 'T', right: 'o', section: 'edited' })
    expect(list.filter((p) => p.left === 'A' && p.right === 'V')).toHaveLength(1)
    expect(list.some((p) => p.section === 'font' && p.left === 'V')).toBe(false) // V+o já é comum
    expect(pairList([], new Map(), has, 'AV').map((p) => p.left + p.right)).toEqual(['AV'])
    expect(pairList([], new Map(), has, 'oA').map((p) => p.left + p.right)).toEqual(['oA'])
  })
})
