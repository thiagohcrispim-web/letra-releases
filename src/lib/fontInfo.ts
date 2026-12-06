/** Textos do painel "+ Info": nomes em português para o que vem cru de dentro da fonte. */

/** Recursos OpenType com nome em português; os demais (ssXX, cvXX…) aparecem pela tag. */
export const FEATURE_LABEL: Record<string, string> = {
  liga: 'Ligaduras', dlig: 'Ligaduras discricionárias', calt: 'Alternativas contextuais', salt: 'Alternativas estilísticas',
  swsh: 'Floreios', smcp: 'Versaletes', c2sc: 'Maiúsculas em versalete', onum: 'Números old-style', lnum: 'Números alinhados',
  tnum: 'Números tabulares', pnum: 'Números proporcionais', frac: 'Frações', zero: 'Zero cortado', sups: 'Sobrescrito', subs: 'Subscrito',
  case: 'Formas para maiúsculas', ordn: 'Ordinais', kern: 'Kerning',
}

/** Nome do recurso: traduzido, "Conjunto estilístico N" para ssXX, "Variante de caractere N" para cvXX, ou a própria tag. */
export function featureLabel(tag: string): string {
  if (FEATURE_LABEL[tag]) return FEATURE_LABEL[tag]
  const ss = /^ss(\d\d)$/.exec(tag)
  if (ss) return `Conjunto estilístico ${Number(ss[1])}`
  const cv = /^cv(\d\d)$/.exec(tag)
  if (cv) return `Variante de caractere ${Number(cv[1])}`
  return tag
}

const WEIGHTS: Array<[number, string]> = [[100, 'Thin'], [200, 'ExtraLight'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'SemiBold'], [700, 'Bold'], [800, 'ExtraBold'], [900, 'Black']]
/** "700 Bold": o nome do peso mais próximo. */
export function weightLabel(w: number): string {
  const [, name] = WEIGHTS.reduce((a, b) => (Math.abs(b[0] - w) < Math.abs(a[0] - w) ? b : a))
  return `${w} ${name}`
}

/** Largura em % (100 = normal). */
export function widthLabel(w: number): string {
  if (w <= 75) return `Condensada (${w}%)`
  if (w < 100) return `Um pouco condensada (${w}%)`
  if (w === 100) return 'Normal'
  if (w <= 125) return `Um pouco expandida (${w}%)`
  return `Expandida (${w}%)`
}

/** O que o campo fsType (OS/2) permite: embutir em PDF e usar na web. */
export function embeddingLabel(fsType: number | null): { text: string; ok: boolean } {
  if (fsType == null) return { text: 'Não informado pela fonte', ok: true }
  const notes: string[] = []
  if (fsType & 0x100) notes.push('sem subconjunto')
  if (fsType & 0x200) notes.push('só bitmap')
  const extra = notes.length ? ` (${notes.join(', ')})` : ''
  if (fsType & 0x8) return { text: `Pode embutir e editar${extra}`, ok: true }
  if (fsType & 0x4) return { text: `Pode embutir só para ver e imprimir${extra}`, ok: true }
  if (fsType & 0x2) return { text: 'Não pode embutir: confira a licença antes de mandar PDF ou usar na web', ok: false }
  return { text: `Pode embutir livremente${extra}`, ok: true }
}

/** Só links da web abrem no navegador (nunca caminhos ou outros esquemas vindos da fonte). */
export function webUrl(raw: string | null | undefined): string | null {
  const s = raw?.trim()
  if (!s) return null
  const withScheme = /^www\./i.test(s) ? `https://${s}` : s
  try {
    const u = new URL(withScheme)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch { return null }
}

/** 1.234.567 bytes → "1,2 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
}
