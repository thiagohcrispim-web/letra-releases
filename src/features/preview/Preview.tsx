import { useMemo, useRef, useState, type CSSProperties } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Maximize2, X } from 'lucide-react'
import { Button } from '@components'
import { useStore, type FontFace } from '@lib/store'
import { representativeFace } from '../library/filtering'
import { useFontDetails, useLoadedFamily } from './useFontDetails'
import '../pages.css'
import './preview.css'

type Tab = 'test' | 'compare' | 'glyphs'

/** Recursos OpenType com nome em português; os demais (ssXX, cvXX…) aparecem pela tag. */
const FEATURE_LABEL: Record<string, string> = {
  liga: 'Ligaduras', dlig: 'Ligaduras discricionárias', calt: 'Alternativas contextuais', salt: 'Alternativas estilísticas',
  swsh: 'Floreios', smcp: 'Versaletes', c2sc: 'Maiúsculas em versalete', onum: 'Números old-style', lnum: 'Números alinhados',
  tnum: 'Números tabulares', pnum: 'Números proporcionais', frac: 'Frações', zero: 'Zero cortado', sups: 'Sobrescrito', subs: 'Subscrito',
  case: 'Formas para maiúsculas', ordn: 'Ordinais', kern: 'Kerning',
}
/** Recursos que o navegador liga sozinho: o interruptor começa ligado. */
const DEFAULT_ON = new Set(['liga', 'calt', 'kern'])

export function Preview() {
  const [tab, setTab] = useState<Tab>('test')
  const families = useStore((s) => s.families)
  const panelFamily = useStore((s) => s.panelFamily)
  const compareFaceIds = useStore((s) => s.compareFaceIds)

  // Face atual: a escolhida aqui, senão a família aberta no painel, senão a primeira comparada.
  const [pickedId, setPickedId] = useState<number | null>(null)
  const allFaces = useMemo(() => new Map(families.flatMap((f) => f.faces.map((face) => [face.id, face] as const))), [families])
  const fallback = useMemo(() => {
    const fam = families.find((f) => f.family === panelFamily)
    return fam ? representativeFace(fam).id : compareFaceIds[0] ?? families[0]?.faces[0]?.id ?? null
  }, [families, panelFamily, compareFaceIds])
  const faceId = pickedId != null && allFaces.has(pickedId) ? pickedId : fallback
  const face = faceId != null ? allFaces.get(faceId) ?? null : null

  return (
    <div className="page">
      <div className="page__head">
        <h1>Prévia</h1>
        <div className="pv-tabs" role="tablist">
          {([['test', 'Testar'], ['compare', `Comparar (${compareFaceIds.length})`], ['glyphs', 'Glifos']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <FacePicker face={face} onPick={setPickedId} />
      </div>
      {tab === 'compare' ? <Compare faces={compareFaceIds.map((id) => allFaces.get(id)).filter((f): f is FontFace => !!f)} />
        : !face ? <p className="pv-empty">Adicione uma pasta na Biblioteca para testar fontes.</p>
        : tab === 'test' ? <TestBench face={face} />
        : <GlyphMap face={face} />}
    </div>
  )
}

/** Escolha da face por nome de família + estilo. */
function FacePicker({ face, onPick }: { face: FontFace | null; onPick: (id: number) => void }) {
  const families = useStore((s) => s.families)
  const [draft, setDraft] = useState('')
  const family = families.find((f) => f.family === face?.family)
  return (
    <div className="pv-face-pick row" style={{ marginLeft: 'auto' }}>
      <input list="pv-families" placeholder={face?.family ?? 'Família…'} value={draft} aria-label="Escolher família"
        onChange={(e) => {
          setDraft(e.target.value)
          const hit = families.find((f) => f.family === e.target.value)
          if (hit) { onPick(representativeFace(hit).id); setDraft('') }
        }} />
      <datalist id="pv-families">{families.slice(0, 2000).map((f) => <option key={f.family} value={f.family} />)}</datalist>
      {family && family.faces.length > 1 && (
        <select value={face?.id} aria-label="Estilo" onChange={(e) => onPick(Number(e.target.value))}>
          {family.faces.map((f) => <option key={f.id} value={f.id}>{f.subfamily}</option>)}
        </select>
      )}
    </div>
  )
}

function TestBench({ face }: { face: FontFace }) {
  const s = useStore()
  const { details, error } = useFontDetails(face.id)
  const cssFamily = useLoadedFamily(face.id)
  const [features, setFeatures] = useState<Record<string, boolean>>({})
  const [axes, setAxes] = useState<Record<string, number>>({})
  const [poster, setPoster] = useState(false)

  const featureOn = (tag: string) => features[tag] ?? DEFAULT_ON.has(tag)
  const style: CSSProperties = {
    fontFamily: cssFamily ? `"${cssFamily}"` : 'var(--font-ui)',
    opacity: cssFamily ? 1 : 0,
    fontSize: s.previewSize,
    lineHeight: s.previewLineHeight,
    letterSpacing: `${s.previewTracking / 1000}em`,
    color: s.previewFgColor === 'currentColor' ? 'var(--color-fg)' : s.previewFgColor,
    fontFeatureSettings: Object.keys(features).map((t) => `"${t}" ${features[t] ? 1 : 0}`).join(', ') || 'normal',
    fontVariationSettings: Object.entries(axes).map(([t, v]) => `"${t}" ${v}`).join(', ') || 'normal',
  }
  const bg = s.previewBgColor === 'transparent' ? 'var(--color-bg)' : s.previewBgColor

  return (
    <div className="pv-layout">
      <aside className="pv-controls">
        <section>
          <h3>Texto</h3>
          <label>Tamanho: {s.previewSize} pt
            <input type="range" min={8} max={300} value={s.previewSize} onChange={(e) => s.setPreviewSize(Number(e.target.value))} /></label>
          <label>Entrelinha: {s.previewLineHeight.toFixed(2)}
            <input type="range" min={0.8} max={3} step={0.05} value={s.previewLineHeight} onChange={(e) => s.setPreviewLineHeight(Number(e.target.value))} /></label>
          <label>Tracking: {s.previewTracking}
            <input type="range" min={-200} max={800} step={10} value={s.previewTracking} onChange={(e) => s.setPreviewTracking(Number(e.target.value))} /></label>
          <div className="row">
            <label className="pv-check">Fundo <input type="color" value={s.previewBgColor.startsWith('#') ? s.previewBgColor : '#ffffff'} onChange={(e) => s.setPreviewColors(e.target.value, s.previewFgColor)} /></label>
            <label className="pv-check">Texto <input type="color" value={s.previewFgColor.startsWith('#') ? s.previewFgColor : '#111111'} onChange={(e) => s.setPreviewColors(s.previewBgColor, e.target.value)} /></label>
            <Button variant="ghost" size="sm" onClick={() => s.setPreviewColors('transparent', 'currentColor')}>Padrão</Button>
          </div>
        </section>

        {error && <p className="muted">Não foi possível ler os detalhes: {error}</p>}

        {details && details.axes.length > 0 && (
          <section>
            <h3>Eixos variáveis</h3>
            {details.instances.length > 0 && (
              <label>Instância
                <select defaultValue="" onChange={(e) => {
                  const inst = details.instances[Number(e.target.value)]
                  if (inst) setAxes(Object.fromEntries(details.axes.map((a, i) => [a.tag, inst.coords[i] ?? a.default])))
                }}>
                  <option value="" disabled>Escolher…</option>
                  {details.instances.map((inst, i) => <option key={i} value={i}>{inst.name}</option>)}
                </select>
              </label>
            )}
            {details.axes.map((a) => {
              const value = axes[a.tag] ?? a.default
              return (
                <label key={a.tag}>{a.name} ({a.tag}): {Math.round(value * 10) / 10}
                  <input type="range" min={a.min} max={a.max} step={(a.max - a.min) / 200 || 1} value={value}
                    onChange={(e) => setAxes((prev) => ({ ...prev, [a.tag]: Number(e.target.value) }))} />
                </label>
              )
            })}
          </section>
        )}

        {details && details.features.length > 0 && (
          <section>
            <h3>OpenType</h3>
            {details.features.map((tag) => (
              <label key={tag} className="pv-check" title={tag}>
                <input type="checkbox" checked={featureOn(tag)} onChange={(e) => setFeatures((prev) => ({ ...prev, [tag]: e.target.checked }))} />
                {FEATURE_LABEL[tag] ?? (tag.startsWith('ss') ? `Conjunto estilístico ${tag.slice(2)}` : tag)}
              </label>
            ))}
          </section>
        )}

        <Button variant="outline" size="sm" onClick={() => setPoster(true)}><Maximize2 size={14} /> Modo pôster</Button>
      </aside>
      <div className="pv-stage" style={{ background: bg }}>
        <p className="muted" style={{ marginBottom: 12 }}>{face.fullName}</p>
        <p className="pv-text" style={style} contentEditable suppressContentEditableWarning spellCheck={false}
          onBlur={(e) => s.setPreviewText(e.currentTarget.textContent ?? '')}>{s.previewText || 'Aa'}</p>
      </div>
      {poster && (
        <div className="pv-poster" style={{ background: bg }} onClick={() => setPoster(false)} role="dialog" aria-label="Modo pôster (clique para sair)"
          onKeyDown={(e) => e.key === 'Escape' && setPoster(false)} tabIndex={-1} ref={(el) => el?.focus()}>
          <p style={{ ...style, fontSize: undefined }}>{s.previewText || 'Aa'}</p>
        </div>
      )}
    </div>
  )
}

/** Até 6 fontes lado a lado com o mesmo texto. */
function Compare({ faces }: { faces: FontFace[] }) {
  const previewText = useStore((s) => s.previewText)
  const previewSize = useStore((s) => s.previewSize)
  const { toggleCompare, clearCompare } = useStore.getState()
  if (!faces.length) {
    return <p className="pv-empty">Nada para comparar. Na Biblioteca, abra uma família e use "Comparar" (até 6 fontes).</p>
  }
  return (
    <div className="pv-stage">
      <div className="row" style={{ marginBottom: 12 }}><Button variant="ghost" size="sm" onClick={clearCompare}>Limpar comparação</Button></div>
      <div className="pv-compare">
        {faces.map((f) => (
          <div key={f.id} className="pv-compare__cell">
            <header><span>{f.fullName}</span><button type="button" className="lib-icon" aria-label={`Tirar ${f.fullName}`} onClick={() => toggleCompare(f.id)}><X size={14} /></button></header>
            <CompareText faceId={f.id} text={previewText} size={Math.min(previewSize, 120)} />
          </div>
        ))}
      </div>
    </div>
  )
}

function CompareText({ faceId, text, size }: { faceId: number; text: string; size: number }) {
  const family = useLoadedFamily(faceId)
  return <p className="pv-text" style={{ fontFamily: family ? `"${family}"` : undefined, opacity: family ? 1 : 0, fontSize: size, lineHeight: 1.2 }}>{text || 'Aa'}</p>
}

/** Todos os caracteres da fonte, virtualizado. Clicar copia o caractere. */
function GlyphMap({ face }: { face: FontFace }) {
  const { details, error } = useFontDetails(face.id)
  const family = useLoadedFamily(face.id)
  const [copied, setCopied] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const cols = 12
  const codepoints = details?.codepoints ?? []
  const rows = Math.ceil(codepoints.length / cols)
  const virtual = useVirtualizer({ count: rows, getScrollElement: () => scrollRef.current, estimateSize: () => 73, overscan: 6 })

  const copy = (cp: number) => {
    const ch = String.fromCodePoint(cp)
    navigator.clipboard.writeText(ch).then(() => { setCopied(ch); window.setTimeout(() => setCopied(null), 1200) }).catch(console.error)
  }

  if (error) return <p className="pv-empty">Não foi possível ler os glifos: {error}</p>
  if (!details) return <p className="pv-empty">Lendo glifos…</p>
  return (
    <div className="pv-stage" ref={scrollRef}>
      <p className="muted" style={{ marginBottom: 12 }} aria-live="polite">
        {codepoints.length.toLocaleString('pt-BR')} caracteres · {copied ? `“${copied}” copiado` : 'clique para copiar'}
      </p>
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((row) => (
          <div key={row.index} className="pv-glyphs" style={{ position: 'absolute', top: row.start, left: 0, right: 0, gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
            {codepoints.slice(row.index * cols, row.index * cols + cols).map((cp) => (
              <button key={cp} type="button" className="pv-glyph" title={`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`} onClick={() => copy(cp)}>
                <span style={{ fontFamily: family ? `"${family}"` : undefined }}>{String.fromCodePoint(cp)}</span>
                <span>{cp.toString(16).toUpperCase().padStart(4, '0')}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
