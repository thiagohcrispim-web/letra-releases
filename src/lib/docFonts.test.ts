import { describe, expect, it } from 'vitest'
import { facesToActivate, groupMissing, guessFamily, isDocument, type DocFont } from './docFonts'

describe('fontes do documento', () => {
  it('adivinha a família pelo nome PostScript', () => {
    expect(guessFamily('OpenSans-BoldItalic')).toBe('Open Sans')
    expect(guessFamily('ArialMT')).toBe('Arial')
    expect(guessFamily('MyriadPro-Regular')).toBe('Myriad')
    expect(guessFamily('Klavika-Light')).toBe('Klavika')
    expect(guessFamily('IBMPlexSans-Bold')).toBe('IBM Plex Sans')
  })

  it('reconhece documentos', () => {
    expect(isDocument('C:/x/Peça Final.PSD')).toBe(true)
    expect(isDocument('C:/x/fonte.otf')).toBe(false)
  })

  it('agrupa as que faltam e acha no Google Fonts', () => {
    const fonts: DocFont[] = [
      { name: 'OpenSans-Bold', status: 'missing', faces: [] },
      { name: 'OpenSans-Regular', status: 'missing', faces: [] },
      { name: 'Klavika-Light', status: 'missing', faces: [] },
      { name: 'Inter-Bold', status: 'in_library', faces: [{ id: 4, family: 'Inter', subfamily: 'Bold', active: false }] },
      { name: 'Inter Bold', status: 'in_library', faces: [{ id: 4, family: 'Inter', subfamily: 'Bold', active: false }] },
    ]
    const g = groupMissing(fonts, [{ id: 'open-sans', family: 'Open Sans', category: 'sans-serif', variants: [], previewUrl: null }])
    expect(g[0]).toMatchObject({ family: 'Open Sans', names: ['OpenSans-Bold', 'OpenSans-Regular'] })
    expect(g[0].google?.id).toBe('open-sans')
    expect(g[1]).toMatchObject({ family: 'Klavika', google: null })
    expect(facesToActivate(fonts)).toEqual([4])
  })
})
