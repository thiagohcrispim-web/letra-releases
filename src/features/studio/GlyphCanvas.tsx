import { useEffect, useRef } from 'react'
import paper from 'paper'
import type { FontMetrics } from './svgGlyph'
import { roundPath } from './svgGlyph'

interface Props {
  metrics: FontMetrics
  path: string
  advance: number
  readOnly?: boolean
  /** Chamado ao soltar o mouse depois de uma edição (vira um passo do desfazer). */
  onChange: (path: string, advance: number) => void
}

const ACCENT = '#e87d1a'
const GUIDE = '#00a3e0'

/**
 * Editor de contorno com paper.js. Coordenadas internas: unidades da fonte com y para baixo
 * (y_paper = -y_fonte), baseline em y = 0. A vista cuida de zoom e pan.
 *
 * Arrastar ponto/alça move · duplo clique no contorno adiciona nó · Delete remove nó ·
 * C alterna curva/canto · roda do mouse = zoom · espaço + arrastar = mover a vista ·
 * arrastar a linha rosa = largura de avanço.
 */
export function GlyphCanvas({ metrics, path, advance, readOnly, onChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const latest = useRef({ path, advance, onChange, readOnly })
  latest.current = { path, advance, onChange, readOnly }
  const api = useRef<{ load: (p: string, a: number) => void } | null>(null)
  // O que o próprio editor acabou de emitir: não precisa recarregar (mantém o nó selecionado).
  const lastEmitted = useRef<{ path: string; advance: number } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current!
    const scope = new paper.PaperScope()
    scope.setup(canvas)
    const { Path, CompoundPath, Point, Color, Layer, PointText } = scope
    const guides = new Layer()
    const glyphLayer = new Layer()
    const handles = new Layer()

    let shape: paper.CompoundPath = new CompoundPath({})
    let adv = latest.current.advance
    let advLine: paper.Path | null = null
    let selected: paper.Segment | null = null
    let drag: { kind: 'seg' | 'in' | 'out' | 'adv' | 'pan'; seg?: paper.Segment; last: paper.Point } | null = null
    let dirty = false
    let spaceDown = false

    const emit = () => {
      const out = shape.clone({ insert: false }) as paper.CompoundPath
      out.scale(1, -1, new Point(0, 0))
      const d = roundPath(out.pathData)
      lastEmitted.current = { path: d, advance: Math.round(adv) }
      latest.current.onChange(d, Math.round(adv))
    }

    const drawGuides = () => {
      guides.removeChildren()
      guides.activate()
      const ext = metrics.unitsPerEm
      const hline = (y: number, label: string, color = GUIDE) => {
        new Path.Line({ from: [-ext, -y], to: [adv + ext, -y], strokeColor: color, strokeWidth: 1, strokeScaling: false, dashArray: y === 0 ? undefined : [4, 4] })
        new PointText({ point: [-ext * 0.95, -y - 6], content: label, fillColor: color, fontSize: 11 / scope.view.zoom })
      }
      hline(metrics.ascender, 'ascendente')
      hline(metrics.capHeight, 'maiúscula')
      hline(metrics.xHeight, 'altura-x')
      hline(0, 'baseline', '#e53935')
      hline(metrics.descender, 'descendente')
      new Path.Line({ from: [0, -metrics.ascender - 50], to: [0, -metrics.descender + 50], strokeColor: '#c026d3', strokeWidth: 1, strokeScaling: false })
      advLine = new Path.Line({ from: [adv, -metrics.ascender - 50], to: [adv, -metrics.descender + 50], strokeColor: '#c026d3', strokeWidth: 2, strokeScaling: false })
    }

    const drawHandles = () => {
      handles.removeChildren()
      if (latest.current.readOnly) return
      handles.activate()
      const r = 4 / scope.view.zoom
      for (const p of shape.children as paper.Path[]) {
        for (const seg of p.segments) {
          const isSel = seg === selected
          for (const [h, kind] of [[seg.handleIn, 'in'], [seg.handleOut, 'out']] as const) {
            if (h.isZero()) continue
            const at = seg.point.add(h)
            new Path.Line({ from: seg.point, to: at, strokeColor: '#888', strokeWidth: 1, strokeScaling: false })
            const c = new Path.Circle({ center: at, radius: r * 0.8, fillColor: 'white', strokeColor: '#888', strokeWidth: 1, strokeScaling: false })
            c.data = { seg, kind }
          }
          const box = seg.isSmooth() || !seg.handleIn.isZero() || !seg.handleOut.isZero()
            ? new Path.Circle({ center: seg.point, radius: r })
            : new Path.Rectangle({ point: seg.point.subtract(r), size: [r * 2, r * 2] })
          box.fillColor = new Color(isSel ? ACCENT : 'white')
          box.strokeColor = new Color(ACCENT)
          box.strokeWidth = 1
          box.strokeScaling = false
          box.data = { seg, kind: 'seg' }
        }
      }
    }

    const redraw = () => { drawGuides(); drawHandles() }

    const load = (d: string, a: number) => {
      glyphLayer.removeChildren()
      glyphLayer.activate()
      shape = new CompoundPath({ pathData: d || '', fillColor: latest.current.readOnly ? '#555' : 'rgba(40,40,40,0.85)' })
      shape.scale(1, -1, new Point(0, 0))
      shape.fillRule = 'nonzero'
      adv = a
      selected = null
      redraw()
    }
    api.current = { load }

    // Enquadra a caixa da fonte na vista.
    const fit = () => {
      const h = metrics.ascender - metrics.descender
      const w = Math.max(adv, metrics.unitsPerEm * 0.6)
      const zoom = Math.min(scope.view.viewSize.width / (w * 1.6), scope.view.viewSize.height / (h * 1.3))
      scope.view.zoom = zoom
      scope.view.center = new Point(adv / 2, -(metrics.ascender + metrics.descender) / 2)
      redraw()
    }

    load(latest.current.path, latest.current.advance)
    fit()

    const tool = new scope.Tool()
    tool.onMouseDown = (e: paper.ToolEvent) => {
      if (spaceDown || (e as unknown as { event: MouseEvent }).event.button === 1) { drag = { kind: 'pan', last: e.point }; return }
      if (latest.current.readOnly) return
      const hit = handles.hitTest(e.point, { fill: true, stroke: true, tolerance: 4 / scope.view.zoom })
      if (hit?.item?.data?.seg) {
        selected = hit.item.data.seg
        drag = { kind: hit.item.data.kind, seg: selected!, last: e.point }
        drawHandles()
        return
      }
      if (advLine && Math.abs(e.point.x - adv) < 6 / scope.view.zoom) { drag = { kind: 'adv', last: e.point }; return }
      selected = null
      drawHandles()
    }
    tool.onMouseDrag = (e: paper.ToolEvent) => {
      if (!drag) return
      if (drag.kind === 'pan') {
        scope.view.center = scope.view.center.subtract(e.point.subtract(drag.last))
        return // o ponto do evento já está no novo referencial
      }
      const d = e.point.subtract(drag.last)
      drag.last = e.point
      dirty = true
      if (drag.kind === 'adv') { adv = Math.round(adv + d.x); drawGuides(); return }
      const seg = drag.seg!
      if (drag.kind === 'seg') seg.point = seg.point.add(d)
      else if (drag.kind === 'in') {
        seg.handleIn = seg.handleIn.add(d)
        if (seg.isSmooth()) seg.handleOut = seg.handleIn.normalize(-seg.handleOut.length)
      } else {
        seg.handleOut = seg.handleOut.add(d)
        if (seg.isSmooth()) seg.handleIn = seg.handleOut.normalize(-seg.handleIn.length)
      }
      drawHandles()
    }
    tool.onMouseUp = () => {
      drag = null
      if (dirty) { dirty = false; emit() }
    }

    const onDblClick = (ev: MouseEvent) => {
      if (latest.current.readOnly) return
      const rect = canvas.getBoundingClientRect()
      const pt = scope.view.viewToProject(new Point(ev.clientX - rect.left, ev.clientY - rect.top))
      const loc = shape.getNearestLocation(pt)
      if (!loc || loc.point.getDistance(pt) > 8 / scope.view.zoom) return
      const path = loc.path
      selected = path.divideAt(loc) ? path.segments[loc.index + 1] ?? null : null
      drawHandles()
      emit()
    }
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const mouse = scope.view.viewToProject(new Point(ev.clientX - rect.left, ev.clientY - rect.top))
      const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15
      const old = scope.view.zoom
      const zoom = Math.min(Math.max(old * factor, 0.02), 20)
      scope.view.zoom = zoom
      scope.view.center = mouse.add(scope.view.center.subtract(mouse).multiply(old / zoom))
      redraw()
    }
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest('input, textarea, [contenteditable="true"]')) return
      if (ev.code === 'Space') { spaceDown = ev.type === 'keydown'; if (spaceDown) ev.preventDefault(); return }
      if (ev.type !== 'keydown' || latest.current.readOnly || !selected) return
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        const p = selected.path
        selected.remove()
        if (p.segments.length < 2) p.remove()
        selected = null
        drawHandles(); emit()
      } else if (ev.key.toLowerCase() === 'c' && !ev.ctrlKey && !ev.metaKey) {
        // Alterna curva <-> canto.
        if (selected.handleIn.isZero() && selected.handleOut.isZero()) selected.smooth({ type: 'catmull-rom' })
        else { selected.handleIn = new Point(0, 0); selected.handleOut = new Point(0, 0) }
        drawHandles(); emit()
      }
    }
    const resize = new ResizeObserver(() => {
      const box = canvas.parentElement!.getBoundingClientRect()
      scope.view.viewSize = new scope.Size(box.width, box.height)
      redraw()
    })
    resize.observe(canvas.parentElement!)
    canvas.addEventListener('dblclick', onDblClick)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      resize.disconnect()
      canvas.removeEventListener('dblclick', onDblClick)
      canvas.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      scope.project.remove()
      api.current = null
    }
    // A fonte (métricas) define a cena; trocar de glifo usa load() abaixo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metrics])

  // Glifo novo, desfazer/refazer ou colar: recarrega o contorno sem recriar a cena.
  useEffect(() => {
    const own = lastEmitted.current
    if (own && own.path === path && own.advance === advance) return
    api.current?.load(path, advance)
  }, [path, advance])

  return <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%', cursor: readOnly ? 'default' : 'crosshair' }} data-paper-resize="false" />
}
