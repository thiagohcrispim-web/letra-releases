import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import type { Glyph, StudioFont } from './svgGlyph'
import { clampKern, DEFAULT_TEST, dragValue, glyphLookup, kernValue, layoutText, pairKey, pairList, type KernPair } from './kerning'
import './kerning.css'

const SECTION = { edited: 'Ajustados neste projeto', common: 'Pares comuns', font: 'Da fonte' } as const

/** Aba Kerning do Studio: lista de pares, editor do par (arrastar ou setas) e linha de teste ao vivo. */
export function KerningPanel({ font, faceId, projectId, effective, readOnly, onCount }: {
  font: StudioFont; faceId: number; projectId: number; effective: (g: Glyph) => Glyph; readOnly: boolean; onCount: (n: number) => void
}) {
  const [base, setBase] = useState<KernPair[] | null>(null)
  const [edits, setEdits] = useState<Map<string, number>>(new Map())
  const [pair, setPair] = useState<[string, string]>(['A', 'V'])
  const [query, setQuery] = useState('')
  const [test, setTest] = useState(DEFAULT_TEST)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all([
      invokeSafe<{ kerning: KernPair[] }>(COMMANDS.studio_kerning, { faceId, characters: '' }),
      invokeSafe<Array<[string, string, number]>>(COMMANDS.get_kern_edits, { projectId }),
    ]).then(([k, saved]) => {
      if (!alive) return
      setBase(k.kerning)
      setEdits(new Map(saved.map(([l, r, v]) => [pairKey(l, r), v])))
    }).catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [faceId, projectId])
  useEffect(() => onCount(edits.size), [edits, onCount])

  const find = useMemo(() => glyphLookup(font.glyphs), [font.glyphs])
  const glyphOf = useCallback((label: string) => { const g = find(label); return g ? effective(g) : null }, [find, effective])
  const baseMap = useMemo(() => new Map((base ?? []).map((p) => [pairKey(p.left, p.right), p.value])), [base])
  const kern = useCallback((l: string, r: string) => kernValue(baseMap, edits, l, r), [baseMap, edits])
  const list = useMemo(() => pairList(base ?? [], edits, (l) => !!find(l), query), [base, edits, find, query])

  // Grava na hora (o banco é local); o estado já mostra o valor novo antes.
  const save = useCallback((l: string, r: string, value: number | null) => {
    setEdits((prev) => {
      const next = new Map(prev)
      if (value == null) next.delete(pairKey(l, r)); else next.set(pairKey(l, r), value)
      return next
    })
    invokeSafe(COMMANDS.set_kern_edit, { projectId, left: l, right: r, value }).catch((e) => setError(String(e)))
  }, [projectId])

  const [left, right] = pair
  const original = baseMap.get(pairKey(left, right)) ?? 0
  const value = kern(left, right)
  const edited = edits.has(pairKey(left, right))
  const set = (v: number) => { if (!readOnly) save(left, right, clampKern(v) === original ? null : clampKern(v)) }

  return (
    <div className="kp">
      <aside className="kp-list" aria-label="Pares de kerning">
        <label className="kp-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar par (ex.: AV)" maxLength={2} aria-label="Buscar par" />
        </label>
        {!base && !error && <p className="muted kp-pad">Lendo o kerning da fonte…</p>}
        {error && <p className="kp-pad kp-error" role="alert">{error}</p>}
        <div className="kp-scroll">
          {(['edited', 'common', 'font'] as const).map((section) => {
            const items = list.filter((p) => p.section === section)
            if (!items.length) return null
            return (
              <section key={section}>
                <h3>{SECTION[section]} <span className="num">{items.length}</span></h3>
                {items.slice(0, section === 'font' ? 400 : undefined).map((p) => {
                  const active = p.left === left && p.right === right
                  const v = kern(p.left, p.right)
                  return (
                    <button key={pairKey(p.left, p.right)} type="button" className={`kp-item${active ? ' is-on' : ''}`} aria-pressed={active} onClick={() => setPair([p.left, p.right])}>
                      <span className="kp-item__pair">{p.left}{p.right}</span>
                      <span className={`num${edits.has(pairKey(p.left, p.right)) ? ' kp-item__edited' : ''}`}>{v}</span>
                    </button>
                  )
                })}
              </section>
            )
          })}
        </div>
      </aside>

      <div className="kp-main">
        <div className="kp-toolbar">
          <strong className="kp-pairname">{left}{right}</strong>
          <span className="muted">original <span className="num">{original}</span></span>
          <label className="kp-value">
            Valor
            <ValueInput value={value} disabled={readOnly} onCommit={set} />
          </label>
          <button type="button" className="kp-btn" disabled={!edited || readOnly} onClick={() => save(left, right, null)}><RotateCcw size={14} /> Voltar ao original</button>
        </div>

        <PairEditor font={font} left={glyphOf(left)} right={glyphOf(right)} value={value} readOnly={readOnly} onChange={set} />
        <p className="muted kp-help">Arraste a letra da direita, ou use ← → (10 unidades; Shift = 50; Alt ao arrastar = 1). Unidades da fonte (em = {font.unitsPerEm}).</p>

        <div className="kp-test">
          <input value={test} onChange={(e) => setTest(e.target.value)} aria-label="Texto de teste" placeholder="Digite um texto de teste" />
          <TextLine font={font} text={test || DEFAULT_TEST} glyphOf={glyphOf} kern={kern} highlight={pair} />
        </div>
      </div>
    </div>
  )
}

/** As duas letras grandes; a da direita anda com o kerning. */
function PairEditor({ font, left, right, value, readOnly, onChange }: {
  font: StudioFont; left: Glyph | null; right: Glyph | null; value: number; readOnly: boolean; onChange: (v: number) => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  // Escala travada no início do arrasto: o viewBox muda com o valor e mudaria a escala no meio.
  const drag = useRef<{ x: number; start: number; scale: number } | null>(null)
  if (!left || !right) return <div className="kp-pair kp-pair--empty muted">A fonte não tem um dos caracteres deste par.</div>
  const top = font.ascender
  const bottom = font.descender
  const pad = font.unitsPerEm * 0.25
  const width = left.advance + value + right.advance
  const down = (e: ReactPointerEvent<SVGGElement>) => {
    if (readOnly) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, start: value, scale: svgRef.current?.getScreenCTM()?.a || 1 }
  }
  const move = (e: ReactPointerEvent<SVGGElement>) => {
    if (!drag.current) return
    onChange(dragValue(drag.current.start, (e.clientX - drag.current.x) / drag.current.scale, e.altKey))
  }
  const up = () => { drag.current = null }
  const key = (e: React.KeyboardEvent) => {
    if (readOnly) return
    const step = e.shiftKey ? 50 : 10
    if (e.key === 'ArrowLeft') { e.preventDefault(); onChange(value - step) }
    if (e.key === 'ArrowRight') { e.preventDefault(); onChange(value + step) }
  }
  return (
    <div className="kp-pair" tabIndex={0} role="slider" aria-label="Kerning do par" aria-valuenow={value} aria-valuemin={-2000} aria-valuemax={2000} onKeyDown={key}>
      <svg ref={svgRef} viewBox={`${-pad} ${-top - pad * 0.3} ${width + pad * 2} ${top - bottom + pad * 0.6}`} preserveAspectRatio="xMidYMid meet">
        <line className="kp-base" x1={-pad} x2={width + pad} y1={0} y2={0} />
        <line className="kp-guide" x1={left.advance} x2={left.advance} y1={-top} y2={-bottom} />
        <line className="kp-guide kp-guide--kern" x1={left.advance + value} x2={left.advance + value} y1={-top} y2={-bottom} />
        <path d={left.path} transform="scale(1,-1)" className="kp-glyph" />
        <g transform={`translate(${left.advance + value} 0)`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className={readOnly ? '' : 'kp-drag'}>
          <rect x={0} y={-top} width={right.advance} height={top - bottom} fill="transparent" />
          <path d={right.path} transform="scale(1,-1)" className="kp-glyph kp-glyph--right" />
        </g>
      </svg>
    </div>
  )
}

/** Linha de teste desenhada com os contornos (já com glifos editados e o kerning do projeto). */
function TextLine({ font, text, glyphOf, kern, highlight }: {
  font: StudioFont; text: string; glyphOf: (l: string) => Glyph | null; kern: (l: string, r: string) => number; highlight: [string, string]
}) {
  const { placed, width } = layoutText(text, glyphOf, kern)
  const top = font.ascender
  const bottom = font.descender
  return (
    <svg className="kp-line" viewBox={`0 ${-top} ${width} ${top - bottom}`} preserveAspectRatio="xMinYMid meet" aria-label={`Teste: ${text}`}>
      {placed.map((p, i) => {
        const next = placed[i + 1]
        const hot = (p.label === highlight[0] && next?.label === highlight[1]) || (placed[i - 1]?.label === highlight[0] && p.label === highlight[1])
        return <path key={i} d={p.glyph.path} transform={`translate(${p.x} 0) scale(1,-1)`} className={hot ? 'kp-glyph kp-glyph--hot' : 'kp-glyph'} />
      })}
    </svg>
  )
}

/** Campo do valor: guarda o texto digitado ("-", "-1"…) e só salva quando vira número. */
function ValueInput({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => { setDraft((d) => (Number(d) === value && d.trim() !== '' ? d : String(value))) }, [value])
  return (
    <input type="text" inputMode="numeric" className="num" value={draft} disabled={disabled}
      onChange={(e) => {
        const t = e.target.value.replace(/[−–]/g, '-')
        if (!/^-?\d*$/.test(t)) return
        setDraft(t)
        if (/\d/.test(t)) onCommit(Number(t))
      }}
      onBlur={() => setDraft(String(value))} />
  )
}
