import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { Sun } from 'lucide-react'
import { Toggle } from '../components/Toggle'
import { Layout } from './Layout'
import { Library } from '../features/library/Library'

// Renderiza os componentes reais: type-check e testes do store não detectam
// filhos inválidos de elementos HTML vazios, como input.
describe('renderização inicial', () => {
  it('renderiza o ícone do tema ao lado do input, sem passar children para ele', () => {
    const html = renderToStaticMarkup(<Toggle aria-label="Tema escuro" checked={false}><Sun size={18} /></Toggle>)
    expect(html).toContain('<input')
    expect(html).toContain('<svg')
    expect(html).toContain('aria-label="Tema escuro"')
  })

  it('renderiza o shell e a biblioteca vazia sem derrubar a janela', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/"><Layout /><Library /></StaticRouter>)
    expect(html).toContain('Buscar fontes')
    expect(html).toContain('Nenhuma fonte encontrada')
  })
})
