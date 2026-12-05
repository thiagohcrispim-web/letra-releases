import { useEffect, useRef } from 'react'
import { useStore } from '@lib/store'
import { useFocusTrap } from '@lib/useFocusTrap'
import { Converter } from './Converter'

/** Conversor como folha sobre a biblioteca: a lista continua ali atrás. */
export function ConverterSheet() {
  const open = useStore((s) => s.converterOpen)
  const ref = useRef<HTMLDivElement>(null)
  const close = () => useStore.setState({ converterOpen: false })
  useFocusTrap(ref, open, close)
  useEffect(() => { if (open) ref.current?.focus() }, [open])
  if (!open) return null
  return (
    <div className="cv-sheet-backdrop" onClick={close}>
      <div ref={ref} className="cv-sheet" role="dialog" aria-modal="true" aria-label="Conversor" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <Converter onClose={close} />
      </div>
    </div>
  )
}
