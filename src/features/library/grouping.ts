import type { FamilyGroup, Folder, GroupBy, SortBy, Tag } from '@lib/store'
import { CLASSIFICATIONS, displayFormat, folderPrefix, normPath, representativeFace, stripLongPrefix } from './filtering'

/** Organização só visual: nada é movido no disco. */
export interface FamilySection {
  key: string
  label: string
  families: FamilyGroup[]
}

export const GROUP_OPTIONS: Array<{ value: GroupBy; label: string }> = [
  { value: 'none', label: 'Sem agrupar' },
  { value: 'classification', label: 'Tipo' },
  { value: 'format', label: 'Formato' },
  { value: 'folder', label: 'Pasta' },
  { value: 'tag', label: 'Tag' },
  { value: 'foundry', label: 'Fundição' },
]

export const SORT_OPTIONS: Array<{ value: SortBy; label: string }> = [
  { value: 'name', label: 'Nome' },
  { value: 'recent', label: 'Mais recentes' },
  { value: 'styles', label: 'Mais estilos' },
  { value: 'foundry', label: 'Fundição' },
]

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })

export function sortFamilies(families: FamilyGroup[], sortBy: SortBy): FamilyGroup[] {
  if (sortBy === 'name') return families
  const list = [...families]
  if (sortBy === 'recent') {
    const newest = (f: FamilyGroup) => Math.max(...f.faces.map((x) => x.fileMtime))
    list.sort((a, b) => newest(b) - newest(a))
  } else if (sortBy === 'styles') {
    list.sort((a, b) => b.faceCount - a.faceCount || collator.compare(a.family, b.family))
  } else {
    const foundry = (f: FamilyGroup) => representativeFace(f).foundry?.trim() || '￿'
    list.sort((a, b) => collator.compare(foundry(a), foundry(b)) || collator.compare(a.family, b.family))
  }
  return list
}

interface GroupContext {
  folders: Folder[]
  tags: Tag[]
  faceTags: Map<number, number[]>
}

const CLASS_LABEL = new Map<string, string>(CLASSIFICATIONS.map((c) => [c.value, c.label]))

/** Primeira pasta abaixo da raiz cadastrada (ex.: "01. Serif (com Serifa)"). */
function topFolder(path: string, roots: string[]): string {
  const p = normPath(path)
  const root = roots.find((r) => p.startsWith(r))
  if (!root) return 'Outras pastas'
  const original = stripLongPrefix(path).replace(/\//g, '\\')
  const rest = original.slice(root.length)
  const parts = rest.split('\\')
  return parts.length > 1 ? parts[0] : (original.slice(0, root.length - 1).split('\\').pop() ?? 'Raiz')
}

/** Chaves de grupo de uma família (a de tag pode ter várias). */
function keysOf(family: FamilyGroup, groupBy: GroupBy, ctx: GroupContext, roots: string[], tagName: Map<number, string>): string[] {
  const rep = representativeFace(family)
  switch (groupBy) {
    case 'classification': return [CLASS_LABEL.get(rep.classification ?? '') ?? 'Sem tipo']
    case 'format': return [family.hasVariable ? 'Variável' : displayFormat(rep)]
    case 'folder': return [topFolder(rep.filePath, roots)]
    case 'foundry': return [rep.foundry?.trim() || 'Fundição desconhecida']
    case 'tag': {
      const ids = new Set(family.faces.flatMap((f) => ctx.faceTags.get(f.id) ?? []))
      const names = [...ids].map((id) => tagName.get(id)).filter((n): n is string => !!n)
      return names.length ? names : ['Sem tag']
    }
    default: return ['']
  }
}

/** Agrupa mantendo a ordem das famílias dentro de cada grupo; grupos em ordem alfabética, "sem…" no fim. */
export function groupFamilies(families: FamilyGroup[], groupBy: GroupBy, ctx: GroupContext): FamilySection[] {
  if (groupBy === 'none') return [{ key: '', label: '', families }]
  const roots = ctx.folders.map((f) => folderPrefix(f.path)).sort((a, b) => b.length - a.length)
  const tagName = new Map(ctx.tags.map((t) => [t.id, t.name]))
  const map = new Map<string, FamilyGroup[]>()
  for (const family of families) {
    for (const key of keysOf(family, groupBy, ctx, roots, tagName)) {
      const list = map.get(key)
      if (list) list.push(family)
      else map.set(key, [family])
    }
  }
  const last = (k: string) => /^(Sem |Outras |Fundição desconhecida)/.test(k)
  return [...map.entries()]
    .sort(([a], [b]) => Number(last(a)) - Number(last(b)) || collator.compare(a, b))
    .map(([key, list]) => ({ key, label: key, families: list }))
}

/** Linha da lista virtualizada: cabeçalho de grupo ou itens (1 família, ou várias na grade). */
export type LibraryRow =
  | { kind: 'header'; key: string; label: string; count: number; collapsed: boolean }
  | { kind: 'items'; key: string; families: FamilyGroup[]; start: number }

/**
 * Monta as linhas da Biblioteca e a ordem de navegação (famílias visíveis, sem repetir).
 * `start` é o índice da primeira família da linha em `order`, para o teclado achar a linha.
 */
export function buildRows(sections: FamilySection[], columns: number, collapsed: Set<string>): { rows: LibraryRow[]; order: string[]; rowOf: Map<string, number> } {
  const rows: LibraryRow[] = []
  const order: string[] = []
  const rowOf = new Map<string, number>()
  const grouped = sections.length > 1 || sections[0]?.key !== ''
  for (const section of sections) {
    const isCollapsed = collapsed.has(section.key)
    if (grouped) rows.push({ kind: 'header', key: `h:${section.key}`, label: section.label, count: section.families.length, collapsed: isCollapsed })
    if (isCollapsed) continue
    for (let i = 0; i < section.families.length; i += columns) {
      const chunk = section.families.slice(i, i + columns)
      rows.push({ kind: 'items', key: `${section.key}:${chunk[0].family}`, families: chunk, start: order.length })
      for (const f of chunk) {
        if (!rowOf.has(f.family)) { rowOf.set(f.family, rows.length - 1); order.push(f.family) }
      }
    }
  }
  return { rows, order, rowOf }
}
