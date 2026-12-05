import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { FirstRun } from './FirstRun'

describe('primeira abertura', () => {
  it('começa nas boas-vindas, com o aviso de que nada é alterado', () => {
    const html = renderToStaticMarkup(<FirstRun onDone={() => {}} />)
    expect(html).toContain('Suas fontes, organizadas e prontas para usar.')
    expect(html).toContain('Começar')
    expect(html).toContain('Nunca move, renomeia ou apaga nada')
  })
})
