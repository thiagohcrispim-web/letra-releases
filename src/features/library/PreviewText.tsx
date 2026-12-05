import { useEffect, useState, type CSSProperties } from 'react'
import { loadFace } from '@lib/fontLoader'

interface PreviewTextProps {
  faceId: number
  text: string
  size: number
  className?: string
  /** Quebra em várias linhas (pôster/painel) em vez de cortar com reticências. */
  wrap?: boolean
}

/**
 * Texto desenhado na própria fonte. A fonte só é pedida ao núcleo quando o
 * componente monta — na lista virtualizada, isso é quando a linha aparece.
 */
export function PreviewText({ faceId, text, size, className, wrap = false }: PreviewTextProps) {
  const [family, setFamily] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    setFamily(null)
    setFailed(false)
    loadFace(faceId).then((name) => {
      if (!alive) return
      if (name) setFamily(name)
      else setFailed(true)
    })
    return () => { alive = false }
  }, [faceId])

  if (failed) {
    return <span className={className} style={{ fontSize: 'var(--text-sm)', color: 'var(--color-fg-subtle)' }}>Prévia indisponível</span>
  }
  const style: CSSProperties = {
    display: 'block',
    fontSize: size,
    lineHeight: 1.2,
    color: 'var(--color-fg)',
    fontFamily: family ? `"${family}", var(--font-ui)` : 'var(--font-ui)',
    // Invisível até a fonte chegar, para não piscar na fonte da interface.
    opacity: family ? 1 : 0,
    transition: 'opacity 150ms ease',
    ...(wrap
      ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
      : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }),
  }
  return (
    <span className={className} style={style}>
      {text || 'Aa'}
    </span>
  )
}
