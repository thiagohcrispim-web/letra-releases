import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ImageIcon, Loader2, Search, X } from 'lucide-react'
import { invokeSafe, COMMANDS, createEventListener } from '@lib/tauri'
import { useStore, type FontFace } from '@lib/store'
import { loadFace } from '@lib/fontLoader'
import { useFocusTrap } from '@lib/useFocusTrap'
import { binarize, components, groupLetters, pairLetters, splitLetters, toGray, wordPayload, type ImageLetter, type Mask } from '@lib/imageLetters'
import '../library/fontInfo.css'
import './fontFinder.css'

interface Status { done: number; total: number; building: boolean }
interface Match { faceId: number; score: number }
interface Crop { x0: number; y0: number; x1: number; y1: number }

/** Recorte maior que isso é reduzido (as letras continuam com resolução de sobra e a separação fica rápida). */
const MAX_SIDE = 1400

/** Folha "Achar fonte por imagem": recorta a palavra, digita o que está escrito, compara com a biblioteca. */
export function FontFinder({ src, onClose }: { src: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, onClose)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [offset, setOffset] = useState(0)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<Status | null>(null)
  const [results, setResults] = useState<Match[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const i = new Image()
    i.onload = () => { setImg(i); setCrop({ x0: 0, y0: 0, x1: i.naturalWidth, y1: i.naturalHeight }) }
    i.onerror = () => setError('Não deu para abrir essa imagem.')
    i.src = src
  }, [src])

  // Desenho das letras da biblioteca: prepara sozinho na primeira vez, com progresso.
  useEffect(() => {
    let off: (() => void) | undefined
    createEventListener<Status>('shapes-progress', (e) => setStatus(e.payload)).then((fn) => { off = fn }).catch(console.error)
    invokeSafe<Status>(COMMANDS.shapes_status).then((s) => {
      setStatus(s)
      if (s.done < s.total && !s.building) {
        invokeSafe(COMMANDS.shapes_build).then(() => setStatus((v) => (v ? { ...v, building: true } : v))).catch((e) => setError(String(e)))
      }
    }).catch((e) => setError(String(e)))
    return () => off?.()
  }, [])
  // Enquanto prepara, consulta o progresso também (o evento pode chegar atrasado ou se perder).
  const building = !!status?.building
  useEffect(() => {
    if (!building) return
    const t = window.setInterval(() => { invokeSafe<Status>(COMMANDS.shapes_status).then(setStatus).catch(() => {}) }, 1500)
    return () => window.clearInterval(t)
  }, [building])

  // Recorte → preto e branco → letras.
  const analysis = useMemo(() => {
    if (!img || !crop) return null
    const w0 = Math.max(1, Math.round(crop.x1 - crop.x0)), h0 = Math.max(1, Math.round(crop.y1 - crop.y0))
    const k = Math.min(1, MAX_SIDE / Math.max(w0, h0))
    const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k))
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, crop.x0, crop.y0, w0, h0, 0, 0, w, h)
    const mask = binarize(toGray(ctx.getImageData(0, 0, w, h).data), w, h, offset)
    return { mask, letters: groupLetters(components(mask)) }
  }, [img, crop, offset])

  // Menos letras que o digitado: estão coladas. Corta as mais largas para chegar à conta.
  const split = useMemo(() => (analysis ? splitLetters(analysis.letters, analysis.mask.width, text) : null), [analysis, text])
  const paired = useMemo(() => (analysis && split ? pairLetters(text, split.letters, analysis.mask.width) : null), [analysis, split, text])
  const word = useMemo(() => (analysis && text.trim() ? wordPayload(text, analysis.letters, analysis.mask.width) : null), [analysis, text])
  const wasCut = !!split?.cuts.length
  // Contagem que não bate nem cortando (sobra mancha): só a palavra inteira.
  const wholeWord = !!paired && paired.typed !== (split?.letters.length ?? 0)
  const canCompare = wholeWord ? !!word : !!paired?.payload.length
  const ready = status ? status.done > 0 : false

  const compare = async () => {
    if (!paired) return
    setBusy(true); setError(null)
    try {
      if (wholeWord) setResults(await invokeSafe<Match[]>(COMMANDS.shapes_search, { letters: [], word }))
      else if (wasCut && word) {
        // Cortes podem errar: compara letra a letra e a palavra inteira, e junta pelas posições.
        const [a, b] = await Promise.all([
          invokeSafe<Match[]>(COMMANDS.shapes_search, { letters: paired.payload, word: null }),
          invokeSafe<Match[]>(COMMANDS.shapes_search, { letters: [], word }),
        ])
        setResults(fuse(a, b))
      } else setResults(await invokeSafe<Match[]>(COMMANDS.shapes_search, { letters: paired.payload, word: null }))
    }
    catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  const count = analysis?.letters.length ?? 0
  const typed = paired?.typed ?? 0

  return (
    <div className="fi-backdrop" onClick={onClose}>
      <aside ref={ref} className="fi ff" role="dialog" aria-modal="true" aria-label="Achar fonte por imagem" onClick={(e) => e.stopPropagation()}>
        <header className="fi-head">
          <div className="fi-title">
            <h2 className="ff-title"><ImageIcon size={18} aria-hidden="true" /> Achar fonte por imagem</h2>
            <p>Arraste um retângulo em volta de uma palavra e digite o que está escrito.</p>
          </div>
          <button type="button" className="fi-close" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </header>

        <div className="fi-body ff-body">
          {error && <p className="ff-error" role="alert">{error}</p>}
          {status && status.done < status.total && (
            <p className="ff-muted" role="status">
              <Loader2 size={14} className="ff-spin" /> Preparando a biblioteca para a busca: {status.done.toLocaleString('pt-BR')} de {status.total.toLocaleString('pt-BR')} fontes.
              {' '}Só na primeira vez; pode fechar e voltar depois.{ready ? ' Já dá para buscar nas que estão prontas.' : ''}
            </p>
          )}

          {img && crop && <CropBox img={img} crop={crop} onCrop={setCrop} />}

          <div className="ff-controls">
            <label className="ff-field">
              <span>O que está escrito</span>
              <input value={text} onChange={(e) => { setText(e.target.value); setResults(null) }} placeholder="ex.: Tô café" autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && ready && canCompare) compare().catch(console.error) }} />
            </label>
            <label className="ff-field ff-field--range">
              <span>Contraste</span>
              <input type="range" min={-80} max={80} step={5} value={offset} onChange={(e) => setOffset(Number(e.target.value))} aria-label="Ajustar o limiar de preto e branco" />
            </label>
            <button type="button" className="ff-btn ff-btn--primary" disabled={!ready || busy || !canCompare} onClick={() => { compare().catch(console.error) }}>
              {busy ? <Loader2 size={14} className="ff-spin" /> : <Search size={14} />} Comparar
            </button>
          </div>

          {analysis && <LettersPreview mask={analysis.mask} letters={split?.letters ?? analysis.letters} cuts={split?.cuts ?? []} />}
          <p className={`ff-muted${text && wholeWord ? ' ff-warn' : ''}`}>
            {count === 0 ? 'Nenhuma letra encontrada no recorte. Ajuste o contraste ou o retângulo.'
              : `${count} ${count === 1 ? 'letra encontrada' : 'letras encontradas'} na imagem${text ? `, ${typed} digitada${typed === 1 ? '' : 's'}` : ''}.`}
            {text && wasCut && !wholeWord && ' Letras coladas: separei nas linhas tracejadas e comparo letra a letra e a palavra inteira.'}
            {text && wholeWord && ' Número diferente de letras: a comparação usa a palavra inteira. Confira o recorte ou o contraste.'}
          </p>

          {results && <Results results={results} sample={text || 'Aa'} onShow={onClose} />}
        </div>
      </aside>
    </div>
  )
}

/** A imagem com o retângulo de recorte (arrastar desenha um novo). */
function CropBox({ img, crop, onCrop }: { img: HTMLImageElement; crop: Crop; onCrop: (c: Crop) => void }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [draft, setDraft] = useState<Crop | null>(null)
  const W = img.naturalWidth, H = img.naturalHeight
  const toImage = (e: ReactPointerEvent) => {
    const r = boxRef.current!.getBoundingClientRect()
    return { x: Math.max(0, Math.min(W, ((e.clientX - r.left) / r.width) * W)), y: Math.max(0, Math.min(H, ((e.clientY - r.top) / r.height) * H)) }
  }
  const rect = (a: { x: number; y: number }, b: { x: number; y: number }): Crop => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) })
  const shown = draft ?? crop
  const pct = (v: number, t: number) => `${(v / t) * 100}%`
  return (
    <div className="ff-crop" ref={boxRef}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = toImage(e); setDraft(null) }}
      onPointerMove={(e) => { if (start.current) setDraft(rect(start.current, toImage(e))) }}
      onPointerUp={(e) => {
        if (!start.current) return
        const c = rect(start.current, toImage(e)); start.current = null; setDraft(null)
        // Clique sem arrastar volta para a imagem inteira.
        onCrop(c.x1 - c.x0 < 4 || c.y1 - c.y0 < 4 ? { x0: 0, y0: 0, x1: W, y1: H } : c)
      }}>
      <img src={img.src} alt="Imagem enviada" draggable={false} />
      <div className="ff-crop__sel" style={{ left: pct(shown.x0, W), top: pct(shown.y0, H), width: pct(shown.x1 - shown.x0, W), height: pct(shown.y1 - shown.y0, H) }} />
    </div>
  )
}

/** O recorte em preto e branco com uma caixa em volta de cada letra encontrada. */
function LettersPreview({ mask, letters, cuts }: { mask: Mask; letters: ImageLetter[]; cuts: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    c.width = mask.width; c.height = mask.height
    const data = ctx.createImageData(mask.width, mask.height)
    for (let i = 0; i < mask.ink.length; i++) {
      const v = mask.ink[i] ? 20 : 250
      data.data[i * 4] = v; data.data[i * 4 + 1] = v; data.data[i * 4 + 2] = v; data.data[i * 4 + 3] = 255
    }
    ctx.putImageData(data, 0, 0)
    ctx.strokeStyle = '#e87d1a'; ctx.lineWidth = Math.max(1, mask.width / 400)
    for (const l of letters) ctx.strokeRect(l.x0 - 0.5, l.y0 - 0.5, l.x1 - l.x0 + 2, l.y1 - l.y0 + 2)
    // Cortes das letras coladas, tracejados.
    ctx.setLineDash([ctx.lineWidth * 4, ctx.lineWidth * 3])
    ctx.strokeStyle = '#1a7de8'
    for (const x of cuts) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, mask.height); ctx.stroke() }
    ctx.setLineDash([])
  }, [mask, letters, cuts])
  return <canvas ref={ref} className="ff-letters" aria-label={`${letters.length} letras separadas`} />
}

function Results({ results, sample, onShow }: { results: Match[]; sample: string; onShow: () => void }) {
  const families = useStore((s) => s.families)
  const byId = useMemo(() => {
    const m = new Map<number, FontFace>()
    for (const f of families) for (const face of f.faces) m.set(face.id, face)
    return m
  }, [families])
  if (results.length === 0) return <p className="ff-muted">Nenhuma fonte da biblioteca tem essas letras.</p>
  return (
    <section>
      <h3 className="ff-sec">Mais parecidas na sua biblioteca</h3>
      <ul className="ff-results">
        {results.map((r) => { const face = byId.get(r.faceId); return face ? <ResultRow key={r.faceId} face={face} score={r.score} sample={sample} onShow={onShow} /> : null })}
      </ul>
    </section>
  )
}

function ResultRow({ face, score, sample, onShow }: { face: FontFace; score: number; sample: string; onShow: () => void }) {
  const [family, setFamily] = useState<string | null>(null)
  const active = !!face.active
  const toggle = useStore((s) => s.toggleFaceActivation)
  // Fecha a folha para o painel da família aparecer (ele fica atrás dela).
  const show = useCallback(() => { useStore.getState().setPanelFamily(face.family); onShow() }, [face.family, onShow])
  useEffect(() => { loadFace(face.id).then(setFamily).catch(() => setFamily(null)) }, [face.id])
  const pct = Math.max(0, Math.round((1 - score) * 100))
  return (
    <li className="ff-row">
      <div className="ff-row__text">
        <span className="ff-sample" style={family ? { fontFamily: `"${family}"` } : undefined}>{sample}</span>
        <span className="ff-muted">{face.family} {face.subfamily} · {pct}% parecida</span>
      </div>
      <button type="button" className="ff-btn" onClick={show}>Ver</button>
      <button type="button" className={`ff-btn${active ? ' is-on' : ''}`} onClick={() => { toggle(face.id).catch(console.error) }}>{active ? 'Ativa' : 'Ativar'}</button>
    </li>
  )
}

/**
 * Junta duas listas pela posição (peso/(20+posição) somado); a % mostrada é a melhor das duas.
 * A primeira (letra a letra, já cortada) pesa o dobro: a palavra inteira erra mais quando as letras se encostam.
 */
function fuse(a: Match[], b: Match[]): Match[] {
  const rank = new Map<number, number>(), best = new Map<number, number>()
  for (const [list, weight] of [[a, 2], [b, 1]] as const) list.forEach((m, i) => {
    rank.set(m.faceId, (rank.get(m.faceId) ?? 0) + weight / (20 + i))
    best.set(m.faceId, Math.min(best.get(m.faceId) ?? Infinity, m.score))
  })
  return [...rank.entries()].sort((x, y) => y[1] - x[1]).slice(0, 30).map(([faceId]) => ({ faceId, score: best.get(faceId)! }))
}
