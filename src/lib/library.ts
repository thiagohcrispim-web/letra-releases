import type { FamilyGroup, FontFace } from './store'

export type IndexedFace = Omit<FontFace, 'scripts' | 'axes' | 'features' | 'active'> & {
  scripts: string; axesJson: string; featuresJson: string; favorite: boolean
}

function json<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T } catch { return fallback }
}

export function groupIndexedFaces(rows: IndexedFace[], active: Set<number>): { families: FamilyGroup[], favorites: Set<number> } {
  const favorites = new Set(rows.filter((row) => row.favorite).map((row) => row.id))
  const faces: FontFace[] = rows.map(({ scripts, axesJson, featuresJson, favorite: _favorite, ...face }) => ({
    ...face, active: active.has(face.id), scripts: json<string[]>(scripts, []),
    axes: json<FontFace['axes']>(axesJson, {}), features: json<FontFace['features']>(featuresJson, {}),
  }))
  const buckets = new Map<string, FontFace[]>()
  for (const face of faces) {
    const bucket = buckets.get(face.family)
    if (bucket) bucket.push(face)
    else buckets.set(face.family, [face])
  }
  return {
    families: [...buckets.entries()].map(([family, items]) => ({
      family, faces: items, faceCount: items.length,
      formats: [...new Set(items.map((face) => face.format))],
      hasVariable: items.some((face) => face.isVariable),
      activeCount: items.filter((face) => face.active).length,
      favoriteCount: items.filter((face) => favorites.has(face.id)).length,
    })).sort((a, b) => a.family.localeCompare(b.family)),
    favorites,
  }
}
