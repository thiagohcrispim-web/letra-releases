import { invoke } from '@tauri-apps/api/core'

// Carrega faces sob demanda para a prévia e mantém no máximo MAX faces na memória (LRU).
// Cada face ganha um nome CSS próprio, então peso e itálico vêm do próprio arquivo.

const MAX = 200
const cache = new Map<number, { face: FontFace; ready: Promise<string | null> }>()

export const cssFamily = (faceId: number) => `letra-face-${faceId}`

/** Resolve com o nome CSS da face, ou null se a fonte não puder ser lida. */
export function loadFace(faceId: number): Promise<string | null> {
  const hit = cache.get(faceId)
  if (hit) {
    // Reinserir move para o fim: o primeiro do Map é o menos usado.
    cache.delete(faceId)
    cache.set(faceId, hit)
    return hit.ready
  }
  const name = cssFamily(faceId)
  let fontFace: FontFace | null = null
  const ready = invoke<ArrayBuffer | number[]>('read_face_bytes', { faceId })
    .then(async (raw) => {
      // Pelo canal binário chega ArrayBuffer; no canal de reserva, lista de números.
      const bytes = raw instanceof ArrayBuffer ? raw : new Uint8Array(raw)
      fontFace = new FontFace(name, bytes, { display: 'swap' })
      await fontFace.load()
      document.fonts.add(fontFace)
      const entry = cache.get(faceId)
      if (entry) entry.face = fontFace
      return name
    })
    .catch(() => null)
  cache.set(faceId, { face: fontFace as unknown as FontFace, ready })
  while (cache.size > MAX) {
    const [oldest, entry] = cache.entries().next().value as [number, { face: FontFace | null }]
    cache.delete(oldest)
    if (entry.face) document.fonts.delete(entry.face)
  }
  return ready
}

export function clearFontCache(): void {
  cache.forEach((entry) => entry.face && document.fonts.delete(entry.face))
  cache.clear()
}
