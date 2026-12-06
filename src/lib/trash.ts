import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useStore } from '@lib/store'
import { ask } from '@lib/confirm'

/** Resposta do núcleo: o que foi para a Lixeira e o que ficou (com o motivo). */
export interface TrashReport { moved: string[]; refused: { path: string; reason: string }[] }

/** Evento que pede para a biblioteca recarregar (ouvido em App.tsx). */
export const LIBRARY_CHANGED = 'letra:library-changed'

const plural = (n: number, um: string, varios: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`

/** Texto curto do resultado, para o alerta depois de mover. */
export function trashSummary(r: TrashReport): string {
  const parts: string[] = []
  if (r.moved.length) parts.push(`${plural(r.moved.length, 'arquivo foi', 'arquivos foram')} para a Lixeira. Dá para restaurar por lá.`)
  if (r.refused.length) {
    parts.push(`${plural(r.refused.length, 'ficou', 'ficaram')}:`)
    for (const f of r.refused.slice(0, 6)) parts.push(`• ${f.path.split(/[\/]/).pop()}: ${f.reason}`)
    if (r.refused.length > 6) parts.push(`• e mais ${r.refused.length - 6}`)
  }
  return parts.join('\n') || 'Nada foi movido.'
}

/** Desativa as faces, confirma e move os arquivos para a Lixeira do Windows. */
export async function moveFacesToTrash(faceIds: number[], label: string): Promise<TrashReport | null> {
  if (!faceIds.length) return null
  const ok = await ask(`Mover ${label} para a Lixeira do Windows?\n\nO arquivo sai da biblioteca e de todas as coleções. Dá para restaurar pela Lixeira.`, 'Mover para a Lixeira')
  if (!ok) return null
  const { activeFaceIds, setFacesActive } = useStore.getState()
  const on = faceIds.filter((id) => activeFaceIds.has(id))
  if (on.length) await setFacesActive(on, false)
  const report = await invokeSafe<TrashReport>(COMMANDS.trash_faces, { faceIds })
  window.dispatchEvent(new Event(LIBRARY_CHANGED))
  window.alert(trashSummary(report))
  return report
}

/** Move cópias duplicadas (por arquivo); o núcleo garante que a mais nova fica. */
export async function moveDuplicatesToTrash(fileIds: number[]): Promise<TrashReport | null> {
  if (!fileIds.length) return null
  const ok = await ask(`Mover ${plural(fileIds.length, 'cópia duplicada', 'cópias duplicadas')} para a Lixeira do Windows?\n\nA cópia mais nova de cada fonte continua na biblioteca. Dá para restaurar pela Lixeira.`, 'Mover para a Lixeira')
  if (!ok) return null
  const report = await invokeSafe<TrashReport>(COMMANDS.trash_duplicate_copies, { fileIds })
  window.dispatchEvent(new Event(LIBRARY_CHANGED))
  window.alert(trashSummary(report))
  return report
}
