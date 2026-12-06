/** Kerning no Studio (Fase 11): regras sem interface, para testar. */
import type { Glyph } from './svgGlyph'

/** Pares que quase toda fonte precisa ajustar (maiúsculas, maiúscula + minúscula, pontuação). */
export const COMMON_PAIRS: Array<[string, string]> = [
  ['A', 'V'], ['A', 'T'], ['A', 'Y'], ['A', 'W'], ['V', 'A'], ['T', 'A'], ['Y', 'A'], ['W', 'A'], ['L', 'T'], ['L', 'Y'], ['L', 'V'],
  ['T', 'o'], ['T', 'a'], ['T', 'e'], ['T', 'r'], ['T', 'y'], ['V', 'o'], ['V', 'a'], ['V', 'e'], ['Y', 'o'], ['Y', 'a'], ['W', 'o'], ['W', 'a'],
  ['F', 'a'], ['F', 'o'], ['P', 'a'], ['P', 'o'], ['r', 'a'], ['r', 'o'], ['y', 'o'], ['v', 'o'],
  ['P', '.'], ['F', '.'], ['T', '.'], ['V', '.'], ['Y', '.'], ['r', '.'], ['y', '.'], ['T', ','], ['V', ','], ['r', ','],
  ['T', 'ô'], ['V', 'ã'], ['T', 'á'],
]

export const DEFAULT_TEST = 'AVATAR Tô café'

export const pairKey = (left: string, right: string) => `${left}\u0000${right}`

export interface KernPair { left: string; right: string; value: number }

/** Mapas de busca do glifo: pelo caractere e pelo nome (pares lidos podem vir com o nome do glifo). */
export function glyphLookup(glyphs: Glyph[]) {
  const byChar = new Map<string, Glyph>()
  const byName = new Map<string, Glyph>()
  for (const g of glyphs) {
    byName.set(g.name, g)
    if (g.unicode != null && !byChar.has(String.fromCodePoint(g.unicode))) byChar.set(String.fromCodePoint(g.unicode), g)
  }
  return (label: string): Glyph | null => byChar.get(label) ?? byName.get(label) ?? null
}

/** Valor efetivo do par: o ajustado no projeto ou o original da fonte (0 se não tem). */
export function kernValue(base: Map<string, number>, edits: Map<string, number>, left: string, right: string): number {
  const k = pairKey(left, right)
  return edits.get(k) ?? base.get(k) ?? 0
}

export interface Placed { glyph: Glyph; x: number; label: string }

/** Posição de cada glifo numa linha: avanço + kerning do par anterior. Caracteres que a fonte não tem pulam. */
export function layoutText(text: string, find: (label: string) => Glyph | null, kern: (l: string, r: string) => number): { placed: Placed[]; width: number } {
  const placed: Placed[] = []
  let x = 0
  let prev: string | null = null
  for (const ch of [...text]) {
    const g = find(ch)
    if (!g) { prev = null; continue }
    if (prev != null) x += kern(prev, ch)
    placed.push({ glyph: g, x, label: ch })
    x += g.advance
    prev = ch
  }
  return { placed, width: Math.max(x, 1) }
}

/** Arrasto em unidades da fonte vira o valor novo; passos de 5 (Alt = 1 unidade). */
export function dragValue(start: number, deltaUnits: number, fine = false): number {
  const step = fine ? 1 : 5
  return clampKern(Math.round((start + deltaUnits) / step) * step)
}

export const clampKern = (v: number) => Math.max(-2000, Math.min(2000, Math.round(v)))

/**
 * Lista do painel: pares ajustados primeiro, depois os comuns que a fonte tem, depois os da própria fonte.
 * `query` filtra por "AV", "A" ou "V".
 */
export function pairList(base: KernPair[], edits: Map<string, number>, has: (label: string) => boolean, query: string): Array<{ left: string; right: string; section: 'edited' | 'common' | 'font' }> {
  const seen = new Set<string>()
  const out: Array<{ left: string; right: string; section: 'edited' | 'common' | 'font' }> = []
  const q = [...query.trim()]
  const match = (l: string, r: string) => q.length === 0 || (q.length === 1 ? l === q[0] || r === q[0] : l === q[0] && r === q[1])
  const push = (l: string, r: string, section: 'edited' | 'common' | 'font') => {
    const k = pairKey(l, r)
    if (seen.has(k) || !match(l, r)) return
    seen.add(k)
    out.push({ left: l, right: r, section })
  }
  for (const k of edits.keys()) { const [l, r] = k.split('\u0000'); push(l, r, 'edited') }
  for (const [l, r] of COMMON_PAIRS) if (has(l) && has(r)) push(l, r, 'common')
  for (const p of base) push(p.left, p.right, 'font')
  // Par digitado que não está em lista nenhuma: dá para criar.
  if (q.length === 2 && has(q[0]) && has(q[1])) push(q[0], q[1], 'common')
  return out
}
