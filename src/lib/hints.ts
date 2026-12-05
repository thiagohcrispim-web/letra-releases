/**
 * Dicas pontuais (no lugar de um tutorial): uma por vez, na ordem abaixo, e cada
 * uma some para sempre quando a pessoa clica em "Entendi" ou faz o que ela ensina.
 */
export const HINTS = [
  { id: 'preview-edit', text: 'Clique em qualquer texto de exemplo para escrever o seu. Em branco, volta a frase do dia.' },
  { id: 'context-menu', text: 'Clique com o botão direito numa fonte para ver todas as ações: comparar, converter, coleções…' },
  { id: 'collections-drag', text: 'Arraste fontes para uma coleção na lateral. A bolinha verde ativa a coleção inteira.' },
] as const

export type HintId = (typeof HINTS)[number]['id']
const KEY = 'letra.hints.v1'
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

function seen(storage: Storage): string[] {
  try { return JSON.parse(storage.getItem(KEY) ?? '[]') as string[] } catch { return [] }
}

/** A próxima dica que ainda não foi vista, ou null. */
export function nextHint(storage: Storage = localStorage) {
  const done = seen(storage)
  return HINTS.find((h) => !done.includes(h.id)) ?? null
}

export function markHintSeen(id: HintId, storage: Storage = localStorage) {
  const done = seen(storage)
  if (done.includes(id)) return
  try { storage.setItem(KEY, JSON.stringify([...done, id])) } catch { /* sem disco: mostra de novo depois */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('letra-hints'))
}
