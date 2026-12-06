import { describe, expect, it } from 'vitest'
import { cleanVersion, cleanupSummary, diffFontInfo, metadataCleanup, type FontInfoData } from './fontInfoEdit'

const base = (): FontInfoData => ({
  names: { family: 'Address Sans', style: 'Black', fullName: 'Address Sans Black', postscript: 'AddressSans-Black',
    version: 'Version 1.000 | w-rip DC20190215', description: 'algo', designer: 'Alejandro Paul', designerUrl: '',
    manufacturer: 'Sudtipos', manufacturerUrl: 'www.sudtipos.com', license: '', licenseUrl: '', copyright: '© 2019', trademark: '', uniqueId: 'x' },
  panose: [2, 0, 10, 0, 0, 0, 0, 0, 0, 0],
  metrics: { upm: 1000, ascent: 883, descent: -282, capHeight: 700, xHeight: 500, lineGap: 58, weight: 900, width: 5,
    italicAngle: 0, underlinePosition: -75, underlineThickness: 50, strikeoutPosition: 300, strikeoutSize: 10 },
  embedding: 0, isCff: true, isVariable: false,
})

describe('Font Info', () => {
  it('manda só o que mudou', () => {
    const a = base(), b = base()
    b.names.family = 'Address Sans Nova '
    b.metrics.lineGap = 100
    b.embedding = 4
    expect(diffFontInfo(a, b)).toEqual({ names: { family: 'Address Sans Nova' }, metrics: { lineGap: 100 }, embedding: 4 })
    expect(diffFontInfo(a, base())).toEqual({})
  })
  it('limpa a anotação da versão', () => {
    expect(cleanVersion('Version 1.000 | w-rip DC20190215')).toBe('Version 1.000')
    expect(cleanVersion('Version 2.1; ttfautohint (v1.8)')).toBe('Version 2.1')
    expect(cleanVersion('1.0')).toBe('1.0')
  })
  it('remover metadados nunca tira créditos', () => {
    const c = metadataCleanup(base())
    expect(c.names).toEqual({ description: '', manufacturerUrl: '', uniqueId: '', version: 'Version 1.000' })
    for (const k of ['copyright', 'license', 'trademark', 'designer', 'manufacturer'] as const) expect(c.names).not.toHaveProperty(k)
    expect(cleanupSummary(base())).toHaveLength(4)
  })
})
