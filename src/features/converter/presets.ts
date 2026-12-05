/** Presets do Conversor: a pergunta é "para quê?", não "qual formato?". */
export type PresetId = 'web' | 'client' | 'custom'

export interface ConvertOptions { formats: string[]; webKit: boolean; subset: string }

export const PRESETS: { id: PresetId; title: string; desc: string; options: ConvertOptions | null }[] = [
  { id: 'web', title: 'Para o site', desc: 'WOFF2 + WOFF, CSS pronto e página de teste. Só latim + acentos.',
    options: { formats: [], webKit: true, subset: 'latin-pt' } },
  { id: 'client', title: 'Para o cliente', desc: 'OTF e TTF numa pasta, prontos para instalar.',
    options: { formats: ['otf', 'ttf'], webKit: false, subset: '' } },
  { id: 'custom', title: 'Personalizado', desc: 'Escolha formatos, subset e onde salvar.', options: null },
]

/** Quantos arquivos saem: cada formato gera um por estilo; o kit web gera dois (WOFF2 + WOFF). */
export function expectedFiles(styles: number, o: ConvertOptions) {
  return styles * (o.formats.length + (o.webKit ? 2 : 0))
}

/** "3,2 MB", "640 KB". */
export function size(n: number) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

/** Quanto ficou menor, em porcentagem inteira (0 quando cresceu). */
export function savedPercent(before: number, after: number) {
  return before > 0 && after < before ? Math.round((1 - after / before) * 100) : 0
}
