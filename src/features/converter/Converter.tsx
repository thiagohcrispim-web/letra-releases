import { useEffect, useMemo, useState, type DragEvent } from 'react'
import { ArrowRight, Check, Download, FolderOpen, Globe, Send, SlidersHorizontal, X } from 'lucide-react'
import { useStore, type FontFace } from '@lib/store'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import { PRESETS, expectedFiles, savedPercent, size, type ConvertOptions, type PresetId } from './presets'
import './converter.css'

const FORMATS = [
  { id: 'woff2', label: 'WOFF2', hint: 'web, menor' },
  { id: 'woff', label: 'WOFF', hint: 'web, compatível' },
  { id: 'ttf', label: 'TTF', hint: 'TrueType' },
  { id: 'otf', label: 'OTF', hint: 'CFF / PostScript' },
  { id: 'svg', label: 'SVG', hint: 'pasta, um por glifo' },
  { id: 'svgfont', label: 'SVG Font', hint: 'legado' },
] as const

const SUBSETS = [
  { id: '', label: 'Sem subset (fonte inteira)' },
  { id: 'latin-pt', label: 'Latim básico + acentos PT-BR' },
  { id: 'latin-ext', label: 'Latim estendido' },
  { id: 'custom', label: 'Só os caracteres que eu digitar' },
]

const ICON = { web: Globe, client: Send, custom: SlidersHorizontal }

interface FileResult { input: string; output: string; format: string; size_before: number; size_after: number; success: boolean; error: string | null }
interface Report { results: FileResult[]; errors: string[]; kits: string[] }

const base = (p: string) => p.split(/[\\/]/).pop() ?? p
const dir = (p: string) => p.replace(/[\\/][^\\/]*$/, '')

/** Conversor: escolhe o "para quê" (preset), converte em lote e termina numa tela de resultado. Nunca sobrescreve nada. */
export function Converter() {
  const families = useStore((s) => s.families)
  const collections = useStore((s) => s.collections)
  const ids = useStore((s) => s.converterFaceIds)
  const setIds = (next: number[]) => useStore.setState({ converterFaceIds: [...new Set(next)] })
  const facesById = useMemo(() => new Map(families.flatMap((f) => f.faces.map((face) => [face.id, face] as const))), [families])
  const faces = ids.map((id) => facesById.get(id)).filter((f): f is FontFace => !!f)
  const familyNames = [...new Set(faces.map((f) => f.family))]

  const [preset, setPreset] = useState<PresetId>('web')
  const [custom, setCustom] = useState<ConvertOptions>({ formats: ['woff2'], webKit: false, subset: '' })
  const [chars, setChars] = useState('')
  const [outDir, setOutDir] = useState<string | null>(null)
  const [job, setJob] = useState<{ id: string; done: number; total: number; file: string } | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const options = PRESETS.find((p) => p.id === preset)?.options ?? custom

  useEffect(() => {
    let stop: (() => void) | undefined
    createEventListener<{ jobId: string; done: number; total: number; file: string }>('conversion-progress', (e) => {
      setJob((j) => (j && j.id === e.payload.jobId ? { ...j, ...e.payload } : j))
    }).then((u) => { stop = u })
    return () => stop?.()
  }, [])

  const pickSelection = () => {
    const { selectedFamilies } = useStore.getState()
    const picked = families.filter((f) => selectedFamilies.includes(f.family)).flatMap((f) => f.faces.map((x) => x.id))
    if (!picked.length) { setError('Nenhuma família selecionada no Gerenciador.'); return }
    setError(null)
    setIds([...ids, ...picked])
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDropping(false)
    const raw = e.dataTransfer.getData('application/x-letra-faces')
    if (raw) setIds([...ids, ...(JSON.parse(raw) as number[])])
  }

  const run = async () => {
    setError(null); setReport(null)
    const id = crypto.randomUUID()
    setJob({ id, done: 0, total: expectedFiles(ids.length, options), file: '' })
    try {
      const r = await invokeSafe<Report>(COMMANDS.convert_fonts, {
        jobId: id, faceIds: ids, formats: options.formats, webKit: options.webKit, outputDir: outDir,
        subset: options.subset === 'custom' ? null : options.subset || null,
        customChars: options.subset === 'custom' ? chars : null,
      })
      setReport(r)
    } catch (e) { setError(String(e)) } finally { setJob(null) }
  }

  if (report) return <Done report={report} presetTitle={PRESETS.find((p) => p.id === preset)!.title} onAgain={() => { setReport(null); setIds([]) }} />

  const canRun = !job && ids.length > 0 && (options.formats.length > 0 || options.webKit) && (options.subset !== 'custom' || chars.trim())

  return (
    <div className="cv">
      <div className="cv-head">
        <h1>Converter fontes</h1>
        <p>Os originais nunca são tocados.</p>
      </div>

      <section className={`cv-drop${dropping ? ' is-on' : ''}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-letra-faces')) { e.preventDefault(); setDropping(true) } }}
        onDragLeave={() => setDropping(false)} onDrop={onDrop}>
        <Download size={26} strokeWidth={1.5} aria-hidden="true" />
        <div className="cv-drop__text">
          {faces.length === 0 ? (
            <>
              <strong>Arraste fontes da lista ou da lateral</strong>
              <span>
                ou <button type="button" className="cv-link" onClick={pickSelection}>use a seleção do Gerenciador</button>
                {collections.length > 0 && <> · <select className="cv-inline-select" value="" aria-label="Usar uma coleção" onChange={(e) => {
                  const c = collections.find((x) => x.id === Number(e.target.value))
                  if (c) setIds([...ids, ...c.faceIds])
                }}>
                  <option value="">uma coleção inteira…</option>
                  {collections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.faceIds.length})</option>)}
                </select></>}
              </span>
            </>
          ) : (
            <>
              <strong>{familyNames.slice(0, 2).join(', ')}{familyNames.length > 2 ? ` e mais ${familyNames.length - 2}` : ''} <span className="num">{faces.length} {faces.length === 1 ? 'estilo' : 'estilos'}</span></strong>
              <span className="cv-chips">
                {faces.slice(0, 8).map((f) => (
                  <span key={f.id} className="cv-chip">{f.subfamily || f.fullName}
                    <button type="button" aria-label={`Tirar ${f.fullName}`} onClick={() => setIds(ids.filter((x) => x !== f.id))}><X size={11} /></button>
                  </span>
                ))}
                {faces.length > 8 && <span className="num">+{faces.length - 8}</span>}
              </span>
            </>
          )}
        </div>
        {faces.length > 0 && <button type="button" className="cv-link" onClick={() => setIds([])}>Limpar</button>}
      </section>

      <section>
        <div className="cv-cap">Para quê?</div>
        <div className="cv-presets" role="radiogroup" aria-label="Para quê?">
          {PRESETS.map((p) => {
            const Icon = ICON[p.id]
            return (
              <button key={p.id} type="button" role="radio" aria-checked={preset === p.id} className="cv-preset" onClick={() => setPreset(p.id)}>
                <Icon size={22} strokeWidth={1.5} aria-hidden="true" />
                <strong>{p.title}</strong>
                <span>{p.desc}</span>
              </button>
            )
          })}
        </div>
      </section>

      {preset === 'custom' && (
        <section className="cv-custom">
          <div className="cv-formats">
            {FORMATS.map((f) => (
              <label key={f.id} className="cv-check">
                <input type="checkbox" checked={custom.formats.includes(f.id)}
                  onChange={(e) => setCustom({ ...custom, formats: e.target.checked ? [...custom.formats, f.id] : custom.formats.filter((x) => x !== f.id) })} />
                <span><strong>{f.label}</strong> <span className="cv-muted">{f.hint}</span></span>
              </label>
            ))}
            <label className="cv-check">
              <input type="checkbox" checked={custom.webKit} onChange={(e) => setCustom({ ...custom, webKit: e.target.checked })} />
              <span><strong>Kit web</strong> <span className="cv-muted">CSS + página de teste</span></span>
            </label>
          </div>
          <div className="cv-row">
            <select className="cv-select" value={custom.subset} aria-label="Subset" onChange={(e) => setCustom({ ...custom, subset: e.target.value })}>
              {SUBSETS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            {custom.subset === 'custom' && <input className="cv-select" style={{ flex: 1 }} value={chars} placeholder="Ex.: Ação Comercial 2026"
              aria-label="Caracteres do subset" onChange={(e) => setChars(e.target.value)} />}
          </div>
        </section>
      )}

      <div className="cv-row">
        {job ? (
          <>
            <div className="cv-progress" aria-hidden="true"><span style={{ width: `${job.total ? (job.done / job.total) * 100 : 0}%` }} /></div>
            <span className="cv-muted" aria-live="polite"><span className="num">{job.done} de {job.total}</span>{job.file ? ` · ${job.file}` : ''}</span>
            <button type="button" className="cv-link" onClick={() => invokeSafe(COMMANDS.cancel_conversion, { jobId: job.id })}>Cancelar</button>
          </>
        ) : (
          <>
            <button type="button" className="cv-go" disabled={!canRun} onClick={() => run()}>
              Converter {ids.length > 0 && `${ids.length} ${ids.length === 1 ? 'estilo' : 'estilos'}`} <ArrowRight size={16} aria-hidden="true" />
            </button>
            <span className="cv-muted">
              {outDir ? <>Salva em <strong>{outDir}</strong></> : <>Salva em <strong>Letra Convertidas</strong>, ao lado do original</>}
              {' · '}
              <button type="button" className="cv-link" onClick={async () => {
                if (outDir) { setOutDir(null); return }
                const d = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
                // Subpasta própria: não espalha arquivos (index.html, fonts.css…) na pasta escolhida.
                if (d) setOutDir(`${d.replace(/[\\/]+$/, '')}\\Letra Convertidas`)
              }}>{outDir ? 'voltar ao padrão' : 'escolher pasta'}</button>
            </span>
          </>
        )}
      </div>
      {error && <p className="cv-error" role="alert">{error}</p>}
    </div>
  )
}

/** Fim da conversão: o resultado em números grandes e o próximo passo. */
function Done({ report, presetTitle, onAgain }: { report: Report; presetTitle: string; onAgain: () => void }) {
  const [details, setDetails] = useState(false)
  const ok = report.results.filter((r) => r.success)
  const failed = report.results.filter((r) => !r.success)
  const before = [...new Map(ok.map((r) => [r.input, r.size_before])).values()].reduce((a, b) => a + b, 0)
  // Depois: o menor arquivo de cada fonte (o site carrega o WOFF2; não soma WOFF e WOFF2).
  const smallest = new Map<string, number>()
  for (const r of ok) smallest.set(r.input, Math.min(smallest.get(r.input) ?? Infinity, r.size_after))
  const after = [...smallest.values()].reduce((a, b) => a + b, 0)
  const folder = ok[0] ? dir(ok[0].output) : null
  const kit = report.kits[0]

  return (
    <div className="cv cv--done">
      <div className={`cv-done__mark${ok.length ? '' : ' is-fail'}`}>{ok.length ? <Check size={28} aria-hidden="true" /> : <X size={28} aria-hidden="true" />}</div>
      <h1>{ok.length ? `Pronto ${presetTitle.toLowerCase().replace('personalizado', 'do seu jeito')}` : 'Nada foi convertido'}</h1>
      <div className="cv-done__stats">
        <div><div className="cv-done__big">{ok.length}</div><div className="cv-cap">{ok.length === 1 ? 'arquivo' : 'arquivos'}</div></div>
        {ok.length > 0 && (
          <div><div className="cv-done__big">{size(before)} <span>→</span> {size(after)}</div>
            <div className="cv-cap">{savedPercent(before, after) ? `${savedPercent(before, after)}% menor` : 'tamanho'}</div></div>
        )}
        {failed.length > 0 && <div><div className="cv-done__big cv-done__big--warn">{failed.length}</div><div className="cv-cap">com erro</div></div>}
      </div>
      <div className="cv-row cv-row--center">
        {folder && <button type="button" className="cv-btn cv-btn--dark" onClick={() => invokeSafe(COMMANDS.show_in_folder, { path: ok[0].output })}><FolderOpen size={15} aria-hidden="true" /> Abrir pasta</button>}
        {kit && <button type="button" className="cv-btn" onClick={() => invokeSafe(COMMANDS.open_external, { url: kit.replace(/fonts(-\d+)?\.css$/, 'index.html') })}><Globe size={15} aria-hidden="true" /> Ver página de teste</button>}
        <button type="button" className="cv-link" onClick={onAgain}>Converter outras</button>
      </div>
      {(failed.length > 0 || ok.length > 0) && <button type="button" className="cv-link" onClick={() => setDetails(!details)}>{details ? 'Esconder detalhes' : 'Ver arquivo por arquivo'}</button>}
      {details && (
        <table className="cv-table">
          <thead><tr><th>Arquivo</th><th>Formato</th><th>Antes</th><th>Depois</th></tr></thead>
          <tbody>
            {report.results.map((r, i) => (
              <tr key={i}>
                <td title={r.success ? r.output : r.input}>{base(r.success ? r.output : r.input)}</td>
                <td className="num">{r.format.toUpperCase()}</td>
                <td className="num">{r.success ? size(r.size_before) : '—'}</td>
                <td>{r.success ? <span className="num">{size(r.size_after)}</span> : <span className="cv-error">{r.error}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
