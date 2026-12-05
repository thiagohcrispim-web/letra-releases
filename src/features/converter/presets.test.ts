import { describe, expect, it } from 'vitest'
import { PRESETS, expectedFiles, savedPercent, size } from './presets'

describe('presets do Conversor', () => {
  it('Para o site gera o kit web (2 arquivos por estilo)', () => {
    expect(expectedFiles(12, PRESETS[0].options!)).toBe(24)
  })
  it('Para o cliente gera OTF e TTF', () => {
    expect(PRESETS[1].options!.formats).toEqual(['otf', 'ttf'])
    expect(expectedFiles(3, PRESETS[1].options!)).toBe(6)
  })
  it('mostra tamanhos e economia', () => {
    expect(size(3.2 * 1024 * 1024)).toBe('3,2 MB')
    expect(size(640 * 1024)).toBe('640 KB')
    expect(savedPercent(3200, 640)).toBe(80)
    expect(savedPercent(100, 200)).toBe(0)
  })
})
