/** Font Info editável: o que veio do arquivo, o que mudou e a limpeza de metadados. */

export interface FontInfoNames {
  family: string; style: string; fullName: string; postscript: string; version: string; description: string
  designer: string; designerUrl: string; manufacturer: string; manufacturerUrl: string
  license: string; licenseUrl: string; copyright: string; trademark: string; uniqueId: string
}
export interface FontInfoMetrics {
  upm: number; ascent: number; descent: number; capHeight: number; xHeight: number; lineGap: number
  weight: number; width: number; italicAngle: number
  underlinePosition: number; underlineThickness: number; strikeoutPosition: number; strikeoutSize: number
}
export interface FontInfoData {
  names: FontInfoNames
  panose: number[]
  metrics: FontInfoMetrics
  embedding: number | null
  isCff: boolean
  isVariable: boolean
}
export interface FontInfoChanges {
  names?: Partial<FontInfoNames>
  metrics?: Partial<FontInfoMetrics>
  panose?: number[]
  embedding?: number
}

/** Só os campos que a pessoa mudou (o sidecar aplica só esses). */
export function diffFontInfo(before: FontInfoData, after: FontInfoData): FontInfoChanges {
  const out: FontInfoChanges = {}
  const names: Partial<FontInfoNames> = {}
  for (const k of Object.keys(after.names) as (keyof FontInfoNames)[]) {
    if ((after.names[k] ?? '').trim() !== (before.names[k] ?? '').trim()) names[k] = after.names[k].trim()
  }
  if (Object.keys(names).length) out.names = names
  const metrics: Partial<FontInfoMetrics> = {}
  for (const k of Object.keys(after.metrics) as (keyof FontInfoMetrics)[]) {
    if (Number(after.metrics[k]) !== Number(before.metrics[k])) metrics[k] = Number(after.metrics[k])
  }
  if (Object.keys(metrics).length) out.metrics = metrics
  if (after.panose.join() !== before.panose.join()) out.panose = after.panose.map(Number)
  if (after.embedding != null && after.embedding !== before.embedding) out.embedding = after.embedding
  return out
}

export const hasChanges = (c: FontInfoChanges) => Object.keys(c).length > 0

/** "Version 1.000 | w-rip DC20190215" → "Version 1.000": tira o que a ferramenta anotou depois do número. */
export function cleanVersion(v: string): string {
  return v.split(/\s*[|;]\s*/)[0].trim()
}

/** Remover metadados: some o que não é crédito. Copyright, licença, marca e designer ficam sempre. */
export function metadataCleanup(info: FontInfoData): FontInfoChanges {
  const names: Partial<FontInfoNames> = {}
  for (const k of ['description', 'designerUrl', 'manufacturerUrl', 'uniqueId'] as const) if (info.names[k]) names[k] = ''
  const v = cleanVersion(info.names.version)
  if (v !== info.names.version) names.version = v
  return Object.keys(names).length ? { names } : {}
}

/** Lista legível do que a limpeza vai tirar (para a confirmação). */
export function cleanupSummary(info: FontInfoData): string[] {
  const label: Record<string, string> = { description: 'descrição', designerUrl: 'site do designer', manufacturerUrl: 'site do fabricante', uniqueId: 'ID único' }
  const c = metadataCleanup(info).names ?? {}
  return Object.keys(c).map((k) => (k === 'version' ? `anotação na versão (“${info.names.version}” vira “${c.version}”)` : label[k]))
}

export const WIDTH_CLASSES = ['', 'Ultra condensada', 'Extra condensada', 'Condensada', 'Um pouco condensada', 'Normal', 'Um pouco expandida', 'Expandida', 'Extra expandida', 'Ultra expandida']
export const EMBEDDING_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Livre (instalável)' },
  { value: 8, label: 'Embutir e editar' },
  { value: 4, label: 'Só ver e imprimir' },
  { value: 2, label: 'Proibido embutir' },
]
