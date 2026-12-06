import { invokeSafe, COMMANDS } from '@lib/tauri'

/**
 * Pergunta sim/não com a caixa nativa do Windows. Sempre use com await: na webview do Tauri o
 * `window.confirm` pode responder "sim" sem mostrar nada. Fora do app (testes), cai no confirm do navegador.
 */
export async function ask(message: string, okLabel = 'OK'): Promise<boolean> {
  if (!('__TAURI_INTERNALS__' in window)) return window.confirm(message)
  try { return await invokeSafe<boolean>(COMMANDS.confirm_dialog, { message, okLabel }) } catch { return false }
}
