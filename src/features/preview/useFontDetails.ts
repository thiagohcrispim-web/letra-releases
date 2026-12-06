import { useEffect, useState } from 'react'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { loadFace } from '@lib/fontLoader'

export interface FontDetails {
  codepoints: number[]
  axes: { tag: string; name: string; min: number; default: number; max: number }[]
  instances: { name: string; coords: number[] }[]
  features: string[]
  names: {
    copyright?: string | null; version?: string | null; trademark?: string | null; manufacturer?: string | null
    designer?: string | null; description?: string | null; vendorUrl?: string | null; designerUrl?: string | null
    license?: string | null; licenseUrl?: string | null
  }
  embedding: number | null
}

const cache = new Map<number, FontDetails>()

/** Detalhes (glifos, eixos, recursos) vindos do núcleo, com cache por face. */
export function useFontDetails(faceId: number | null) {
  const [details, setDetails] = useState<FontDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setError(null)
    if (faceId == null) { setDetails(null); return }
    const hit = cache.get(faceId)
    if (hit) { setDetails(hit); return }
    setDetails(null)
    let alive = true
    invokeSafe<FontDetails>(COMMANDS.get_font_details, { faceId })
      .then((d) => { cache.set(faceId, d); if (alive) setDetails(d) })
      .catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [faceId])
  return { details, error }
}

/** Nome CSS da fonte carregada (null enquanto carrega). */
export function useLoadedFamily(faceId: number | null) {
  const [family, setFamily] = useState<string | null>(null)
  useEffect(() => {
    setFamily(null)
    if (faceId == null) return
    let alive = true
    loadFace(faceId).then((name) => alive && setFamily(name))
    return () => { alive = false }
  }, [faceId])
  return family
}
