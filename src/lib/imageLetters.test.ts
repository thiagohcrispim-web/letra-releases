import { describe, expect, it } from 'vitest'
import { binarize, components, groupLetters, letterBits, pairLetters, wordPayload, WORD_ROWS } from './imageLetters'

/** Desenha retângulos numa imagem cinza (0 = tinta preta, 255 = fundo). */
function canvas(w: number, h: number, rects: Array<[number, number, number, number]>, ink = 0, bg = 255) {
  const g = new Uint8Array(w * h).fill(bg)
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y * w + x] = ink
  return g
}

describe('letras da imagem', () => {
  // "i" (haste + pingo) e "l", separados.
  const rects: Array<[number, number, number, number]> = [[2, 8, 4, 20], [2, 2, 4, 4], [10, 0, 12, 20]]

  it('separa letras e junta o pingo do i', () => {
    const mask = binarize(canvas(16, 22, rects), 16, 22)
    const letters = groupLetters(components(mask))
    expect(letters).toHaveLength(2)
    expect(letters[0]).toMatchObject({ x0: 2, y0: 2, x1: 4, y1: 20 })
    expect(letters[0].parts).toHaveLength(2)
  })

  it('texto claro em fundo escuro dá o mesmo resultado', () => {
    const mask = binarize(canvas(16, 22, rects, 240, 10), 16, 22)
    expect(groupLetters(components(mask))).toHaveLength(2)
  })

  it('bitmap de um retângulo cheio é todo 1', () => {
    const all = { x0: 0, y0: 0, x1: 19, y1: 19, pixels: Array.from({ length: 400 }, (_, i) => i) }
    expect(letterBits(20, [all], all).every((b) => b === 255)).toBe(true)
  })

  it('casa o texto digitado; acento compara só o corpo', () => {
    // "é": corpo + acento acima; "x" sem par na imagem fica de fora.
    const g = canvas(20, 24, [[2, 10, 9, 22], [4, 2, 7, 5]])
    const letters = groupLetters(components(binarize(g, 20, 24)))
    const { payload, typed } = pairLetters('é x', letters, 20)
    expect(typed).toBe(2)
    expect(payload).toHaveLength(1)
    expect(payload[0].ch).toBe('e')
    expect(payload[0].bbox).toEqual([2, 10, 10, 23])
  })

  it('"Tô": o acento sob a barra do T vai para o o', () => {
    // T: barra larga no topo + haste; o: bloco baixo à direita; acento sobre o o, ainda sob a barra do T.
    const g = canvas(40, 40, [[0, 0, 22, 3], [8, 0, 11, 38], [20, 18, 32, 38], [24, 8, 28, 12]])
    const letters = groupLetters(components(binarize(g, 40, 40)))
    expect(letters).toHaveLength(2)
    expect(letters[1].parts).toHaveLength(2)
    expect(letters[0].parts).toHaveLength(1)
  })

  it('palavra inteira mantém a proporção e só letras conhecidas', () => {
    const g = canvas(64, 20, [[4, 2, 59, 17]])
    const letters = groupLetters(components(binarize(g, 64, 20)))
    const w = wordPayload('Olá!', letters, 64)!
    expect(w.text).toBe('Ola')
    expect(w.width).toBe(112) // 56×16 de tinta → 32 linhas × 112 colunas
    expect(w.bits.length).toBe((112 * WORD_ROWS) / 8)
    expect(w.bits.every((b) => b === 255)).toBe(true)
  })
})
