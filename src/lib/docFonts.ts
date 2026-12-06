/** Fontes de um documento (Fase 10): tipos e regras sem interface, para testar. */
import { norm, type CatalogItem } from '@lib/catalog'

export interface DocFace { id: number; family: string; subfamily: string; active: boolean }
export interface DocFont { name: string; status: 'active' | 'in_library' | 'missing'; faces: DocFace[] }
export interface DocReport { fileName: string; format: string; confidence: 'alta' | 'media'; fonts: DocFont[] }

/** Extensões que o Letra sabe ler. */
export const DOC_EXTS = ['pdf', 'ai', 'eps', 'psd', 'psb', 'idml', 'indd', 'indt']

/** Evento da janela que abre a folha de um documento (detail = caminho). */
export const OPEN_DOCUMENT = 'letra:open-document'

export function isDocument(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return DOC_EXTS.includes(ext)
}

export function openDocument(path: string) {
  window.dispatchEvent(new CustomEvent<string>(OPEN_DOCUMENT, { detail: path }))
}

/** Sufixos de fabricante que não fazem parte do nome da família (ArialMT, TimesNewRomanPSMT, MyriadPro). */
const VENDOR = /(PSMT|MT|PS|Std|LTStd|Pro|OT|W\d+)$/

/** Família provável a partir do nome PostScript: "OpenSans-BoldItalic" → "Open Sans". */
export function guessFamily(ps: string): string {
  const base = ps.split('-')[0].replace(VENDOR, '') || ps.split('-')[0]
  return base.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim()
}

export interface MissingGroup { family: string; names: string[]; google: CatalogItem | null }

/** Fontes que faltam, agrupadas por família, com a família do Google Fonts quando existe. */
export function groupMissing(fonts: DocFont[], catalog: CatalogItem[]): MissingGroup[] {
  const byNorm = new Map(catalog.map((c) => [norm(c.family).replace(/\s+/g, ''), c]))
  const groups = new Map<string, MissingGroup>()
  for (const f of fonts.filter((x) => x.status === 'missing')) {
    const family = guessFamily(f.name)
    const key = norm(family).replace(/\s+/g, '')
    const g = groups.get(key) ?? { family, names: [], google: byNorm.get(key) ?? null }
    g.names.push(f.name)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => Number(!!b.google) - Number(!!a.google) || a.family.localeCompare(b.family, 'pt-BR'))
}

/** Uma face por fonte do documento, para "Ativar todas". */
export function facesToActivate(fonts: DocFont[]): number[] {
  return [...new Set(fonts.filter((f) => f.status === 'in_library').map((f) => f.faces[0]?.id).filter((id): id is number => id != null))]
}
