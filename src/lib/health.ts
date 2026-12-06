import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useStore } from '@lib/store'

export type HealthKind = 'duplicate' | 'conflict' | 'corrupt' | 'missing'

export interface HealthLists {
  duplicates: { key: string; items: { fileId: number; path: string; mtime: number; size: number; status?: string }[] }[]
  conflicts: { key: string; items: { faceId: number; path: string; version: string; mtime: number }[] }[]
  corrupt: { fileId: number; path: string; error: string }[]
  missing: { faceId: number; fullName: string; path: string; collections: number }[]
  ignored: { fileId: number; path: string }[]
}
type Lists = Pick<HealthLists, 'duplicates' | 'conflicts' | 'corrupt' | 'missing'>

/** Caminho → tipo de aviso, para os selos da lista. */
type Paths = { path: string }
export function issuesByPath(data: { duplicates: { items: Paths[] }[]; conflicts: { items: Paths[] }[]; corrupt: Paths[]; missing: Paths[] }): Record<string, HealthKind> {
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
    const data = await invokeSafe<HealthLists>(COMMANDS.health_lists)
    useStore.setState({ healthIssues: issuesByPath(data) })
  } catch { /* sem núcleo: sem selos */ }
}

export const HEALTH_LABEL: Record<HealthKind, { label: string; title: string }> = {
  duplicate: { label: 'Duplicada', title: 'Há outra cópia idêntica deste arquivo em outra pasta' },
  conflict: { label: 'Conflito', title: 'Mesmo nome PostScript de outra fonte com arquivo diferente' },
  corrupt: { label: 'Com erro', title: 'Um dos arquivos não pôde ser lido' },
  missing: { label: 'Faltando', title: 'O arquivo sumiu do disco' },
}

/** Um arquivo dentro de um aviso. */
export interface IssueFile { path: string; meta: string; inUse?: boolean }
/** Ação sugerida de um aviso: um comando do núcleo que nunca apaga arquivo. */
export interface IssueAction { label: string; command: string; args: Record<string, unknown> }
export interface Issue {
  id: string
  kind: HealthKind
  /** Nome para o título (família, nome PostScript ou nome do arquivo). */
  title: string
  desc: string
  files: IssueFile[]
  action?: IssueAction
  /** Duplicadas: arquivos das cópias antigas que podem ir para a Lixeira (a mais nova fica). */
  trashFileIds?: number[]
}

/** Grupo de duplicadas com a cópia mais nova primeiro (empate: a que veio antes fica). */
function newestFirst<T extends { mtime: number }>(items: T[]): T[] {
  return items.map((f, i) => [f, i] as const).sort((a, b) => b[0].mtime - a[0].mtime || a[1] - b[1]).map(([f]) => f)
}

/** Todas as cópias antigas de todos os grupos: nunca inclui a mais nova de cada grupo. */
export function oldDuplicateCopies(data: Pick<HealthLists, 'duplicates'>): number[] {
  return data.duplicates.flatMap((g) => newestFirst(g.items).slice(1).map((f) => f.fileId))
}

const fileName = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.[^.]+$/, '')
/** O núcleo guarda a data em nanossegundos (aceita também ms e s, de bancos antigos). */
export const day = (mtime: number) => {
  if (!(mtime > 0)) return ''
  const ms = mtime > 1e15 ? mtime / 1e6 : mtime > 1e12 ? mtime : mtime * 1000
  return new Date(ms).toLocaleDateString('pt-BR')
}
/** Caminho para mostrar: sem o prefixo interno \\?\ do Windows (\\?\UNC\ vira \\). */
export const shownPath = (p: string) => p.replace(/^\\\\\?\\(UNC\\)?/, (_m, unc?: string) => (unc ? '\\\\' : ''))
const folderOf = (p: string) => shownPath(p).replace(/[\\/][^\\/]*$/, '')

/** A fila da aba Saúde: um aviso por vez, na ordem duplicadas → conflitos → erros → sumidos. */
export function buildQueue(data: Lists): Issue[] {
  const out: Issue[] = []
  for (const g of data.duplicates) {
    const items = newestFirst(g.items)
    const [keep, ...rest] = items
    if (!keep) continue
    out.push({
      id: `dup:${g.key}`, kind: 'duplicate', title: fileName(keep.path),
      desc: rest.length === 1 ? 'O mesmo arquivo está em duas pastas. A biblioteca usa a cópia mais nova.' : `O mesmo arquivo está em ${rest.length + 1} pastas. A biblioteca usa a cópia mais nova.`,
      files: items.map((f, i) => ({ path: folderOf(f.path), meta: [day(f.mtime), i === 0 ? 'usada' : ''].filter(Boolean).join(' · '), inUse: i === 0 })),
      action: rest.length === 1 ? { label: 'Esconder a cópia antiga', command: 'ignore_duplicate_file', args: { fileId: rest[0].fileId } } : undefined,
      trashFileIds: rest.map((f) => f.fileId),
    })
  }
  for (const g of data.conflicts) {
    out.push({
      id: `conf:${g.key}`, kind: 'conflict', title: g.key,
      desc: 'Dois arquivos diferentes com o mesmo nome interno. Ativar os dois faz o InDesign trocar um pelo outro sem avisar.',
      files: g.items.map((f) => ({ path: shownPath(f.path), meta: [f.version && `versão ${f.version}`, day(f.mtime)].filter(Boolean).join(' · ') })),
    })
  }
  for (const f of data.corrupt) {
    out.push({
      id: `bad:${f.fileId}`, kind: 'corrupt', title: fileName(f.path),
      desc: 'Este arquivo não pôde ser lido. As outras fontes seguem normais.',
      files: [{ path: f.path, meta: f.error || 'Erro desconhecido' }],
      action: { label: 'Esconder da biblioteca', command: 'ignore_duplicate_file', args: { fileId: f.fileId } },
    })
  }
  for (const f of data.missing) {
    out.push({
      id: `gone:${f.faceId}`, kind: 'missing', title: f.fullName,
      desc: 'O arquivo sumiu do disco. Se voltar para o mesmo lugar, a fonte volta sozinha.',
      files: [{ path: f.path, meta: f.collections ? `está em ${f.collections} ${f.collections === 1 ? 'coleção' : 'coleções'}` : '' }],
      action: f.collections ? { label: `Tirar de ${f.collections} ${f.collections === 1 ? 'coleção' : 'coleções'}`, command: 'remove_missing_face_references', args: { faceId: f.faceId } } : undefined,
    })
  }
  return out
}

/** Tom da linha da família: vinho para arquivo com erro ou sumido, laranja queimado para conflito. */
export function familyTone(issues: (HealthKind | undefined)[]): 'broken' | 'conflict' | null {
  if (issues.some((i) => i === 'corrupt' || i === 'missing')) return 'broken'
  if (issues.includes('conflict')) return 'conflict'
  return null
}
