import { describe, expect, it } from 'vitest'
import { embeddingLabel, featureLabel, sizeLabel, webUrl, weightLabel, widthLabel } from './fontInfo'

describe('fontInfo', () => {
  it('traduz recursos e conjuntos estilísticos', () => {
    expect(featureLabel('liga')).toBe('Ligaduras')
    expect(featureLabel('ss03')).toBe('Conjunto estilístico 3')
    expect(featureLabel('cv11')).toBe('Variante de caractere 11')
    expect(featureLabel('xyzw')).toBe('xyzw')
  })
  it('nomeia peso e largura', () => {
    expect(weightLabel(700)).toBe('700 Bold')
    expect(weightLabel(350)).toBe('350 Light')
    expect(widthLabel(100)).toBe('Normal')
    expect(widthLabel(75)).toBe('Condensada (75%)')
  })
  it('lê a permissão de embutir', () => {
    expect(embeddingLabel(0)).toEqual({ text: 'Pode embutir livremente', ok: true })
    expect(embeddingLabel(2).ok).toBe(false)
    expect(embeddingLabel(4).text).toContain('ver e imprimir')
    expect(embeddingLabel(8 | 0x100).text).toBe('Pode embutir e editar (sem subconjunto)')
  })
  it('só aceita links da web', () => {
    expect(webUrl('www.exemplo.com')).toBe('https://www.exemplo.com/')
    expect(webUrl('https://scripts.sil.org/OFL')).toBe('https://scripts.sil.org/OFL')
    expect(webUrl('file:///C:/x.exe')).toBeNull()
    expect(webUrl('C:\Windows')).toBeNull()
    expect(webUrl('')).toBeNull()
  })
  it('formata tamanho', () => {
    expect(sizeLabel(500)).toBe('500 B')
    expect(sizeLabel(2048)).toBe('2 KB')
  })
})
