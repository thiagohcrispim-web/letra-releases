/** Propostas das IAs (fase M2): tipos e textos para a interface. */
import type { FontInfoData } from '@lib/fontInfoEdit'

export interface GlyphEditPayload { unicode: number | null; glyph_id: string; path_data: string; advance_width: number }
export interface Proposal {
  id: number
  created_at: string
  client: string
  kind: 'copy' | 'convert'
  face_id: number
  title: string
  payload: {
    summary?: string
    format?: string
    formats?: string[]
    changes?: { names?: Record<string, unknown>; metrics?: Record<string, unknown> }
    glyph_edits?: GlyphEditPayload[]
  }
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'failed'
  result: string
}

const NAME_LABEL: Record<string, string> = {
  family: 'Família', style: 'Estilo', fullName: 'Nome completo', postscript: 'Nome PostScript', version: 'Versão',
  description: 'Descrição', designer: 'Designer', designerUrl: 'Site do designer', manufacturer: 'Fabricante',
  manufacturerUrl: 'Site do fabricante', license: 'Licença', licenseUrl: 'Link da licença', copyright: 'Copyright', trademark: 'Marca', uniqueId: 'ID único',
}
const METRIC_LABEL: Record<string, string> = {
  upm: 'Unidades por em', ascent: 'Ascendente', descent: 'Descendente', capHeight: 'Altura das maiúsculas', xHeight: 'Altura-x',
  lineGap: 'Entrelinha extra', weight: 'Peso', width: 'Largura', italicAngle: 'Ângulo do itálico',
  underlinePosition: 'Posição do sublinhado', underlineThickness: 'Espessura do sublinhado', strikeoutPosition: 'Posição do tachado', strikeoutSize: 'Espessura do tachado',
}

export interface ChangeRow { label: string; before: string; after: string; warn?: boolean }

/** Linhas "antes → depois" dos nomes e métricas de uma proposta. */
export function changeRows(p: Proposal, info: FontInfoData | null): ChangeRow[] {
  const rows: ChangeRow[] = []
  const names = p.payload.changes?.names ?? {}
  for (const [k, v] of Object.entries(names)) {
    rows.push({ label: NAME_LABEL[k] ?? k, before: String((info?.names as unknown as Record<string, unknown>)?.[k] ?? '—'), after: String(v ?? '') || '(vazio)' })
  }
  const metrics = p.payload.changes?.metrics ?? {}
  for (const [k, v] of Object.entries(metrics)) {
    rows.push({ label: METRIC_LABEL[k] ?? k, before: String((info?.metrics as unknown as Record<string, unknown>)?.[k] ?? '—'), after: String(v),
      warn: ['upm', 'ascent', 'descent', 'lineGap'].includes(k) })
  }
  return rows
}

/** A cópia vai ter o mesmo nome da original? (conflito no InDesign se as duas estiverem ativas) */
export function keepsSameName(p: Proposal): boolean {
  return p.kind === 'copy' && !p.payload.changes?.names?.family && !p.payload.changes?.names?.postscript
}

export const STATUS_LABEL: Record<Proposal['status'], string> = {
  pending: 'Esperando você', approved: 'Aprovada', rejected: 'Recusada', expired: 'Expirou', failed: 'Falhou',
}

/** Arquivos gerados de uma proposta aprovada. */
export function resultFiles(p: Proposal): string[] {
  try { return (JSON.parse(p.result) as { files?: string[] }).files ?? [] } catch { return [] }
}
