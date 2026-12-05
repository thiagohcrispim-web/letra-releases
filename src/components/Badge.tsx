import { clsx } from 'clsx'

/** Cor de cada formato; o texto sempre diz o formato (a cor só ajuda a bater o olho). */
const FORMAT_TONE: Record<string, string> = {
  OTF: 'otf',
  TTF: 'ttf',
  TTC: 'ttf',
  OTC: 'otf',
  WOFF: 'web',
  WOFF2: 'web',
  'Type 1': 'legacy',
  Variável: 'var',
}

export function FormatBadge({ format, className }: { format: string; className?: string }) {
  const tone = FORMAT_TONE[format] ?? 'neutral'
  const title = format === 'Variável' ? 'Fonte variável (eixos ajustáveis)'
    : format === 'Type 1' ? 'Type 1 (PostScript antigo): a Adobe não aceita mais desde 2023'
    : `Arquivo ${format}`
  return <span className={clsx('fmt-badge', `fmt-badge--${tone}`, className)} title={title}>{format}</span>
}
