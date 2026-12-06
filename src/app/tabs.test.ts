import { describe, expect, it } from 'vitest'
import { tabOf } from './Tabs'

describe('tabOf', () => {
  it('liga cada caminho à sua aba', () => {
    expect(tabOf('/')).toBe('/')
    expect(tabOf('/preview')).toBe('/')
    expect(tabOf('/online')).toBe('/')
    expect(tabOf('/converter')).toBe('/converter')
    expect(tabOf('/health')).toBe('/health')
    expect(tabOf('/studio')).toBe('/studio')
    expect(tabOf('/mcp')).toBe('/mcp')
  })
})
