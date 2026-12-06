/** Textos da aba MCP: nomes dos clientes e das ferramentas em português. */

export const CLIENTS: Record<string, { name: string; how: string }> = {
  'claude-desktop': { name: 'Claude Desktop', how: 'Grava o Letra na configuração do app. Depois feche e abra o Claude Desktop.' },
  'claude-code': { name: 'Claude Code', how: 'Roda “claude mcp add” para você. Vale em todos os projetos.' },
  codex: { name: 'Codex', how: 'Acrescenta o Letra no config.toml do Codex. Reinicie o Codex.' },
  gemini: { name: 'Gemini CLI', how: 'Grava o Letra no settings.json do Gemini CLI. Reinicie o Gemini.' },
}

/** O que cada ferramenta faz, para o registro e para a lista “O que a IA pode fazer”. */
export const TOOLS: Record<string, string> = {
  library_summary: 'Ver o resumo da biblioteca',
  library_search: 'Buscar fontes',
  font_info: 'Ler a Font Info',
  font_characters: 'Ver caracteres e recursos OpenType',
  glyph_outlines: 'Ler o desenho de glifos',
  fonts_supporting_text: 'Ver quais fontes têm todos os caracteres de um texto',
  library_health: 'Ver a saúde da biblioteca',
  propose_font_copy: 'Propor uma cópia com nomes, métricas ou glifos novos',
  convert_font: 'Propor uma conversão (WOFF2, WOFF, OTF/TTF)',
  proposal_status: 'Ver se você aprovou',
  kerning_pairs: 'Ler kerning e espaçamento',
  missing_glyphs: 'Ver letras com acento que faltam',
  propose_organize: 'Propor coleções, tags e favoritos',
}

export const toolLabel = (t: string) => TOOLS[t] ?? t

/** Exemplos de pedido para a pessoa copiar e colar na IA. */
export const EXAMPLES = [
  'Quais fontes sans da minha biblioteca têm todos os acentos do português?',
  'Compare a altura-x e o peso das minhas fontes serif para texto longo.',
  'Essa fonte tem versalete e números old-style? (diga o nome)',
  'Tem fonte duplicada ou com erro na minha biblioteca?',
  'Crie uma cópia da Inter chamada “Inter Livro” com entrelinha maior.',
  'Gere a Lora em WOFF2 para o site.',
  'Ajuste o kerning de AV, To e Ta na minha fonte de título e componha o ã e o õ que faltam.',
  'Crie a coleção “Cliente X” com as sans que têm todos os acentos e marque com a tag títulos.',
]
