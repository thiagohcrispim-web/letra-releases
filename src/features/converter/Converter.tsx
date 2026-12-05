import { useEffect, useMemo, useState, type DragEvent } from 'react'
import { FolderOpen, X, Globe } from 'lucide-react'
import { Button } from '@components'
import { useStore, type FontFace } from '@lib/store'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import '../pages.css'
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

interface FileResult { input: string; output: string; format: string; size_before: number; size_after: number; success: boolean; error: string | null }
interface Report { results: FileResult[]; errors: string[]; kits: string[] }

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const base = (p: string) => p.split(/[\\/]/).pop() ?? p

/** Conversor: TTF · OTF · WOFF · WOFF2 · SVG, em lote, com kit web e subset. Nunca sobrescreve nada. */
export function Converter({ onClose }: { onClose?: () => void } = {}) {
  const families = useStore((s) => s.families)
  const collections = useStore((s) => s.collections)
  const ids = useStore((s) => s.converterFaceIds)
  const setIds = (next: number[]) => useStore.setState({ converterFaceIds: [...new Set(next)] })
  const facesById = useMemo(() => new Map(families.flatMap((f) => f.faces.map((face) => [face.id, face] as const))), [families])
  const faces = ids.map((id) => facesById.get(id)).filter((f): f is FontFace => !!f)

  const [formats, setFormats] = useState<string[]>(['woff2'])
  const [subset, setSubset] = useState('')
  const [chars, setChars] = useState('')
  const [webKit, setWebKit] = useState(false)
  const [outDir, setOutDir] = useState<string | null>(null)
  const [job, setJob] = useState<{ id: string; done: number; total: number; file: string } | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)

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
    if (!picked.length) { setError('Nenhuma família selecionada na Biblioteca.'); return }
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
    setJob({ id, done: 0, total: ids.length * (formats.length + (webKit ? 2 : 0)), file: '' })
    try {
      const r = await invokeSafe<Report>(COMMANDS.convert_fonts, {
        jobId: id, faceIds: ids, formats, webKit, outputDir: outDir,
        subset: subset === 'custom' ? null : subset || null,
        customChars: subset === 'custom' ? chars : null,
      })
      setReport(r)
    } catch (e) { setError(String(e)) } finally { setJob(null) }
  }

  const ok = report?.results.filter((r) => r.success) ?? []
  const before = new Map(ok.map((r) => [r.input, r.size_before])) // cada original conta uma vez
  const totalBefore = [...before.values()].reduce((a, b) => a + b, 0)
  const totalAfter = ok.reduce((a, r) => a + r.size_after, 0)
  const canRun = !job && ids.length > 0 && (formats.length > 0 || webKit) && (subset !== 'custom' || chars.trim())

  return (
    <div className="page">
      <div className="page__head"><h1>Conversor</h1>{onClose && <Button variant="ghost" size="sm" style={{ marginLeft: 'auto' }} aria-label="Fechar o conversor" onClick={onClose}><X size={16} /></Button>}</div>
      <div className="page__body">
        <div className="page__inner">
          <section className={`card cv-drop${dropping ? ' cv-drop--on' : ''}`}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-letra-faces')) { e.preventDefault(); setDropping(true) } }}
            onDragLeave={() => setDropping(false)} onDrop={onDrop}>
            <div className="row row--between">
              <h2>Fontes ({faces.length} {faces.length === 1 ? 'estilo' : 'estilos'})</h2>
              {faces.length > 0 && <Button variant="ghost" size="sm" onClick={() => setIds([])}>Limpar</Button>}
            </div>
            {faces.length === 0
              ? <p className="muted">Arraste fontes da Biblioteca para cá, use o clique direito → "Converter para…", ou escolha abaixo.</p>
              : <div className="cv-list">{faces.map((f) => (
                  <span key={f.id} className="cv-chip">{f.fullName}
                    <button type="button" aria-label={`Tirar ${f.fullName}`} onClick={() => setIds(ids.filter((x) => x !== f.id))}><X size={12} /></button>
                  </span>))}</div>}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Button variant="outline" size="sm" onClick={pickSelection}>Usar a seleção da Biblioteca</Button>
              {collections.length > 0 && (
                <select className="cv-select" value="" aria-label="Usar uma coleção" onChange={(e) => {
                  const c = collections.find((x) => x.id === Number(e.target.value))
                  if (c) setIds([...ids, ...c.faceIds])
                }}>
                  <option value="">Usar uma coleção inteira…</option>
                  {collections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.faceIds.length})</option>)}
                </select>
              )}
            </div>
          </section>

          <section className="card">
            <h2>Formatos</h2>
            <div className="cv-formats">
              {FORMATS.map((f) => (
                <label key={f.id} className="cv-check">
                  <input type="checkbox" checked={formats.includes(f.id)}
                    onChange={(e) => setFormats(e.target.checked ? [...formats, f.id] : formats.filter((x) => x !== f.id))} />
                  <span><strong>{f.label}</strong> <span className="muted">{f.hint}</span></span>
                </label>
              ))}
            </div>
            <label className="cv-check">
              <input type="checkbox" checked={webKit} onChange={(e) => setWebKit(e.target.checked)} />
              <span><strong>Kit web</strong> <span className="muted">WOFF2 + WOFF + fonts.css com @font-face + index.html de teste</span></span>
            </label>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <select className="cv-select" value={subset} aria-label="Subset" onChange={(e) => setSubset(e.target.value)}>
                {SUBSETS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
              {subset === 'custom' && <input className="cv-select" style={{ flex: 1 }} value={chars} placeholder="Ex.: Ação Comercial 2026"
                aria-label="Caracteres do subset" onChange={(e) => setChars(e.target.value)} />}
            </div>
          </section>

          <section className="card">
            <h2>Saída</h2>
            <label className="cv-check"><input type="radio" checked={!outDir} onChange={() => setOutDir(null)} />
              <span>Ao lado de cada original, na subpasta <strong>Letra Convertidas</strong></span></label>
            <label className="cv-check"><input type="radio" checked={!!outDir} onChange={async () => {
              const dir = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
              if (dir) setOutDir(dir)
            }} /><span>Numa pasta escolhida{outDir ? `: ${outDir}` : '…'}</span></label>
            <p className="muted">Nada é sobrescrito: se o arquivo já existe, o novo ganha -1, -2… Os originais nunca são tocados.</p>
          </section>

          <div className="row">
            <Button variant="primary" disabled={!canRun} onClick={() => run()}>Converter</Button>
            {job && <>
              <div className="cv-progress" aria-hidden="true"><span style={{ width: `${job.total ? (job.done / job.total) * 100 : 0}%` }} /></div>
              <span className="muted" aria-live="polite">{job.done} de {job.total}{job.file ? ` · ${job.file}` : ''}</span>
              <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.cancel_conversion, { jobId: job.id })}>Cancelar</Button>
            </>}
          </div>
          {error && <p className="muted" role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}

          {report && (
            <section className="card">
              <h2>Relatório</h2>
              <p className="muted">{ok.length} {ok.length === 1 ? 'arquivo gerado' : 'arquivos gerados'} · {report.errors.length} {report.errors.length === 1 ? 'erro' : 'erros'}
                {ok.length > 0 && ` · ${kb(totalBefore)} → ${kb(totalAfter)}`}</p>
              {report.kits.map((css) => (
                <div key={css} className="coll-row">
                  <Globe size={14} /><span style={{ flex: 1 }}>Kit web: {css}</span>
                  <Button variant="outline" size="sm" onClick={() => invokeSafe(COMMANDS.open_external, { url: css.replace(/fonts(-\d+)?\.css$/, 'index.html') })}>Abrir no navegador</Button>
                </div>
              ))}
              <table className="cv-table">
                <thead><tr><th>Arquivo</th><th>Formato</th><th>Antes</th><th>Depois</th><th /></tr></thead>
                <tbody>
                  {report.results.map((r, i) => (
                    <tr key={i}>
                      <td title={r.success ? r.output : r.input}>{base(r.success ? r.output : r.input)}</td>
                      <td>{r.format.toUpperCase()}</td>
                      <td>{r.success ? kb(r.size_before) : '—'}</td>
                      <td>{r.success ? kb(r.size_after) : <span style={{ color: 'var(--color-danger)' }}>{r.error}</span>}</td>
                      <td>{r.success && <button type="button" className="lib-icon" aria-label="Mostrar na pasta"
                        onClick={() => invokeSafe(COMMANDS.show_in_folder, { path: r.output })}><FolderOpen size={14} /></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
