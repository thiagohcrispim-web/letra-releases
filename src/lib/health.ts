import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useStore } from '@lib/store'

export type HealthKind = 'duplicate' | 'conflict' | 'corrupt' | 'missing'

interface Lists {
  duplicates: { items: { path: string }[] }[]
  conflicts: { items: { path: string }[] }[]
  corrupt: { path: string }[]
  missing: { path: string }[]
}

/** Caminho → tipo de aviso, para os selos da lista. */
export function issuesByPath(data: Lists): Record<string, HealthKind> {
  const out: Record<string, HealthKind> = {}
  for (const g of data.duplicates) for (const f of g.items) out[f.path] = 'duplicate'
  for (const g of data.conflicts) for (const f of g.items) out[f.path] = 'conflict'
  for (const f of data.corrupt) out[f.path] = 'corrupt'
  for (const f of data.missing) out[f.path] = 'missing'
  return out
}

/** Recarrega os avisos de saúde (no fim de cada indexação). Falha em silêncio. */
export async function refreshHealthIssues() {
  try {
    const data = await invokeSafe<Lists>(COMMANDS.health_lists)
    useStore.setState({ healthIssues: issuesByPath(data) })
  } catch { /* sem núcleo: sem selos */ }
}

export const HEALTH_LABEL: Record<HealthKind, { label: string; title: string }> = {
  duplicate: { label: 'Duplicada', title: 'Há outra cópia idêntica deste arquivo em outra pasta' },
  conflict: { label: 'Conflito', title: 'Mesmo nome PostScript de outra fonte com arquivo diferente' },
  corrupt: { label: 'Com erro', title: 'Um dos arquivos não pôde ser lido' },
  missing: { label: 'Faltando', title: 'O arquivo sumiu do disco' },
}
