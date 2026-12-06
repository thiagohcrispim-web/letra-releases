import { useEffect, useMemo, useRef, useState } from 'react'
import { ScanSearch } from 'lucide-react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useStore } from '@lib/store'
import { IdentifyFont, OPEN_IDENTIFY, openIdentify } from '@features/finder/IdentifyFont'

/** Diz se a posição física do arrasto do Windows cai sobre o elemento. */
export function isOver(el: Element | null, pos: { x: number; y: number }) {
  if (!el) return false
  const r = el.getBoundingClientRect()
  const x = pos.x / window.devicePixelRatio
  const y = pos.y / window.devicePixelRatio
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

/** Barra da base: contagem de fontes e o botão "Identificar fonte" (aceita imagem solta em cima). */
export function StatusBar() {
  const families = useStore((s) => s.families)
  const [over, setOver] = useState(false)
  const [path, setPath] = useState<string | null | undefined>(undefined)
  const btn = useRef<HTMLButtonElement>(null)

  const { faces, active } = useMemo(() => {
    let faces = 0
    let active = 0
    for (const f of families) { faces += f.faceCount; active += f.activeCount }
    return { faces, active }
  }, [families])

  useEffect(() => {
    const onOpen = (e: Event) => setPath((e as CustomEvent<string | null>).detail)
    window.addEventListener(OPEN_IDENTIFY, onOpen)
    let unlisten: (() => void) | undefined
    getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload
      if (p.type === 'over') setOver(isOver(btn.current, p.position))
      else setOver(false)
    }).then((fn) => { unlisten = fn }).catch(() => {})
    return () => { window.removeEventListener(OPEN_IDENTIFY, onOpen); unlisten?.() }
  }, [])

  return (
    <>
      <footer className="status-bar">
        <span><span className="num">{faces.toLocaleString('pt-BR')}</span> {faces === 1 ? 'fonte' : 'fontes'}</span>
        <span><span className="num">{active.toLocaleString('pt-BR')}</span> {active === 1 ? 'ativa' : 'ativas'}</span>
        <span className="status-bar__spacer" />
        <button ref={btn} type="button" data-identify-drop className={`status-identify${over ? ' is-over' : ''}`}
          title="Envie ou arraste uma imagem para achar a fonte" onClick={() => openIdentify()}>
          <ScanSearch size={14} aria-hidden="true" /> {over ? 'Solte para identificar' : 'Identificar fonte'}
        </button>
      </footer>
      {path !== undefined && <IdentifyFont initialPath={path} onClose={() => setPath(undefined)} />}
    </>
  )
}
