import { useEffect, useState, type CSSProperties } from 'react'
import { loadFace } from '@lib/fontLoader'
import { useStore } from '@lib/store'
import { markHintSeen } from '@lib/hints'

interface PreviewTextProps {
  faceId: number
  text: string
  size: number
  className?: string
  /** Quebra em várias linhas (pôster/painel) em vez de cortar com reticências. */
  wrap?: boolean
  /**
   * Vira um campo: clicar e digitar muda o texto de exemplo de todas as fontes.
   * Em branco, volta para a frase do dia.
   */
  editable?: boolean
}

/**
 * Texto desenhado na própria fonte. A fonte só é pedida ao núcleo quando o
 * componente monta — na lista virtualizada, isso é quando a linha aparece.
 */
export function PreviewText({ faceId, text, size, className, wrap = false, editable = false }: PreviewTextProps) {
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

  if (failed && !editable) {
    return <span className={className} style={{ fontSize: 'var(--text-sm)', color: 'var(--color-fg-subtle)' }}>Prévia indisponível</span>
  }
  const style: CSSProperties = {
    display: 'block',
    fontSize: size,
    lineHeight: 1.2,
    color: 'var(--color-fg)',
    fontFamily: family ? `"${family}", var(--font-ui)` : 'var(--font-ui)',
    // Invisível até a fonte chegar, para não piscar na fonte da interface.
    opacity: family || failed ? 1 : 0,
    transition: 'opacity 150ms ease',
    ...(wrap
      ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
      : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }),
  }
  if (editable) return <EditablePreview style={style} />
  return (
    <span className={className} style={style}>
      {text || 'Aa'}
    </span>
  )
}

/** Campo com a aparência do texto de exemplo; o valor é o mesmo para todas as fontes. */
function EditablePreview({ style }: { style: CSSProperties }) {
  const previewText = useStore((s) => s.previewText)
  const dailyPhrase = useStore((s) => s.dailyPhrase)
  const setPreviewText = useStore((s) => s.setPreviewText)
  return (
    <input
      className="lib-pv"
      value={previewText}
      placeholder={dailyPhrase}
      onFocus={() => markHintSeen('preview-edit')}
      onChange={(e) => setPreviewText(e.target.value)}
      onBlur={(e) => { if (!e.target.value.trim()) setPreviewText('') }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur() }}
      onDragStart={(e) => e.preventDefault()}
      aria-label="Texto de exemplo de todas as fontes (Ctrl+T)"
      title="Clique para mudar o texto de todas as fontes"
      spellCheck={false}
      style={{ ...style, width: '100%', boxSizing: 'border-box' }}
    />
  )
}
