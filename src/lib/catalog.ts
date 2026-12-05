import { invokeSafe, COMMANDS } from '@lib/tauri'

export type Source = 'google' | 'fontsource'
export interface CatalogItem { id: string; family: string; category: string; variants: string[]; previewUrl: string | null }

/** Sem acento e em minúsculas, para comparar nomes de família. */
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

// Catálogos ficam na memória durante a sessão (o núcleo já guarda em disco por 7 dias).
const catalogs: Partial<Record<Source, Promise<CatalogItem[]>>> = {}
export function getCatalog(source: Source, refresh = false) {
  if (refresh || !catalogs[source]) {
    catalogs[source] = invokeSafe<CatalogItem[]>(COMMANDS.online_catalog, { source, refresh })
    catalogs[source]!.catch(() => { delete catalogs[source] })
  }
  return catalogs[source]!
}

export function filterCatalog(items: CatalogItem[], query: string) {
  const q = norm(query)
  return q ? items.filter((it) => norm(it.family).includes(q)) : items
}
