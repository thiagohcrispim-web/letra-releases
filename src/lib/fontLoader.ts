import { toFileUrl } from './tauri'

interface FontFaceEntry {
  family: string
  urls: string[]
  loaded: Promise<FontFace[]>
  lastUsed: number
}

const MAX_CACHE_SIZE = 200
const cache = new Map<string, FontFaceEntry>()
let accessCounter = 0

export function loadFontFamily(family: string, facePaths: string[]): Promise<FontFace[]> {
  const key = family.toLowerCase()
  const now = ++accessCounter

  const existing = cache.get(key)
  if (existing) {
    existing.lastUsed = now
    return existing.loaded
  }

  if (cache.size >= MAX_CACHE_SIZE) {
    evictOldest()
  }

  const fontFaces = facePaths.map((path, i) => {
    const url = toFileUrl(path)
    return new FontFace(`${family} ${i}`, `url("${url}")`, {
      style: 'normal',
      weight: '400',
      display: 'swap',
    })
  })

  const loadedPromise = Promise.all(
    fontFaces.map((ff) => {
      document.fonts.add(ff)
      return ff.load().catch(() => ff)
    })
  )

  cache.set(key, {
    family,
    urls: facePaths,
    loaded: loadedPromise,
    lastUsed: now,
  })

  return loadedPromise
}

export function unloadFontFamily(family: string): void {
  const key = family.toLowerCase()
  const entry = cache.get(key)
  if (entry) {
    entry.loaded.then((faces) => {
      faces.forEach((ff) => document.fonts.delete(ff))
    })
    cache.delete(key)
  }
}

export function preloadFontFamilies(families: Array<{ family: string; paths: string[] }>): void {
  families.forEach(({ family, paths }) => {
    loadFontFamily(family, paths)
  })
}

function evictOldest(): void {
  let oldestKey: string | null = null
  let oldestTime = Infinity

  cache.forEach((entry, key) => {
    if (entry.lastUsed < oldestTime) {
      oldestTime = entry.lastUsed
      oldestKey = key
    }
  })

  if (oldestKey) {
    unloadFontFamily(oldestKey)
  }
}

export function clearFontCache(): void {
  cache.forEach((_, key) => unloadFontFamily(key))
}

export function getCachedFamilies(): string[] {
  return Array.from(cache.keys())
}