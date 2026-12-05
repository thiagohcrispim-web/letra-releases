import { invokeSafe, COMMANDS } from '@lib/tauri'

export interface UpdateInfo { version: string; current: string; notes?: string | null }

/** Procura uma versão nova. Retorna null quando já está atualizado. */
export function checkForUpdate(): Promise<UpdateInfo | null> {
  return invokeSafe<UpdateInfo | null>(COMMANDS.check_update)
}

/** Baixa, confere a assinatura e reinicia o Letra na versão nova. */
export function installUpdate(): Promise<void> {
  return invokeSafe<void>(COMMANDS.install_update)
}
