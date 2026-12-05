/** Frases do dia a dia do designer: uma nova a cada abertura do Letra. */
export const DAILY_PHRASES = [
  'O cliente pediu para aumentar o logo',
  'Pode deixar mais moderno, mas sem mudar nada',
  'arte_final_v7_agora_vai.pdf',
  'Só um ajustezinho rápido antes de imprimir',
  'Manda em PDF, PNG e no tamanho do story',
  'Ótima tipografia é invisível',
  'Briefing aprovado, prazo para ontem',
  'Kerning é a arte de olhar bem de perto',
  'E se a gente testar outra fonte?',
] as const

const KEY = 'letra.phrase.v1'

/** Avança uma frase por abertura (nunca repete a anterior). */
export function nextDailyPhrase(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): string {
  const last = Number(storage?.getItem(KEY) ?? -1)
  const index = Number.isInteger(last) && last >= 0 ? (last + 1) % DAILY_PHRASES.length : Math.floor(Math.random() * DAILY_PHRASES.length)
  try { storage?.setItem(KEY, String(index)) } catch { /* sem espaço: só não guarda */ }
  return DAILY_PHRASES[index]
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Texto de prévia em uso: o digitado, ou a frase do dia quando está em branco. */
export function effectivePreviewText(previewText: string, dailyPhrase: string): string {
  return previewText.trim() ? previewText : dailyPhrase
}
