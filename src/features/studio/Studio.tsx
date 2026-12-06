import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowLeft, Clipboard, Copy, Download, Upload, Undo2, Redo2, RotateCcw, Hammer, Zap, Trash2, LayoutGrid } from 'lucide-react'
import { Button } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'
import { KerningPanel } from './KerningPanel'
import { TemplateSheet, type TemplateGlyph } from './TemplateSheet'
import { representativeFace } from '../library/filtering'
import { GlyphCanvas } from './GlyphCanvas'
import { glyphToSvg, svgToGlyph, glyphLabel, glyphFileName, hex, type Glyph, type StudioFont, type FontMetrics } from './svgGlyph'
import '../pages.css'
import { EmptyState } from '@components/EmptyState'
import { PenTool } from 'lucide-react'
import './studio.css'

interface Project { id: number; sourceFaceId: number; newFamilyName: string; updatedAt: string; sourceName: string; edits: number }
interface Edit { path: string; advance: number }
type Edits = Map<string, Edit>

/** Avisos de licença antes de abrir o editor (fsType restrito ou texto que proíbe modificar). */
function licenseWarnings(f: FontMetrics): string[] {
  const out: string[] = []
  if (f.fsType & 0x0002) out.push('A fonte marca incorporação restrita (fsType): o fabricante não permite uso fora da licença original.')
  if (/(may|must|shall)\s+not\s+(be\s+)?(modif|alter|chang)|no\s+(modification|derivative)|não\s+(pode|é permitido)\s+(modificar|alterar)/i.test(f.license))
    out.push('O texto de licença da fonte proíbe modificações.')
  if (/reserved font name/i.test(f.license)) out.push('Licença OFL com "Reserved Font Name": a fonte gerada precisa de outro nome (o Letra já gera com nome novo).')
  return out
}

export function Studio() {
  const [project, setProject] = useState<Project | null>(null)
  const [startTemplate, setStartTemplate] = useState(false)
  return project
    ? <Editor project={project} startWithTemplate={startTemplate} onClose={() => { setProject(null); setStartTemplate(false) }} />
    : <Projects onOpen={(p, template) => { setStartTemplate(!!template); setProject(p) }} />
}

// ---------------------------------------------------------------- Projetos

function Projects({ onOpen }: { onOpen: (p: Project, template?: boolean) => void }) {
  const families = useStore((s) => s.families)
  const panelFamily = useStore((s) => s.panelFamily)
  const [projects, setProjects] = useState<Project[]>([])
  const [familyName, setFamilyName] = useState(panelFamily ?? '')
  const [faceId, setFaceId] = useState<number | null>(null)
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = () => invokeSafe<Project[]>(COMMANDS.list_glyph_projects).then(setProjects).catch((e) => setError(String(e)))
  useEffect(() => { refresh() }, [])

  const family = families.find((f) => f.family === familyName)
  useEffect(() => {
    if (family) { setFaceId(representativeFace(family).id); setNewName(`${family.family} Letra`) }
  }, [family])

  const create = async (template = false) => {
    if (!faceId || !newName.trim()) return
    setBusy(true); setError(null)
    try {
      const font = await invokeSafe<StudioFont>(COMMANDS.studio_glyphs, { faceId })
      const warn = licenseWarnings(font)
      if (warn.length && !(await ask(`Atenção à licença:\n\n• ${warn.join('\n• ')}\n\nContinuar mesmo assim?`, 'Continuar'))) return
      const id = await invokeSafe<number>(COMMANDS.create_glyph_project, { sourceFaceId: faceId, newFamilyName: newName.trim() })
      await refresh()
      onOpen({ id, sourceFaceId: faceId, newFamilyName: newName.trim(), updatedAt: '', sourceName: family?.family ?? '', edits: 0 }, template)
    } catch (e) { setError(String(e)) } finally { setBusy(false) }
  }

  return (
    <div className="page">
      <div className="page__head"><h1>Studio</h1></div>
      <div className="page__body">
        <div className="page__inner">
          {error && <p className="muted" role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}
          <section className="card">
            <h2>Novo projeto de edição</h2>
            <p className="muted">A fonte original nunca é alterada. O Studio gera uma fonte nova, com outro nome de família.</p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <input className="coll-row__name" style={{ borderColor: 'var(--color-border)', flex: '1 1 200px' }} list="st-families" value={familyName}
                placeholder="Fonte base…" aria-label="Fonte base" onChange={(e) => setFamilyName(e.target.value)} />
              <datalist id="st-families">{families.slice(0, 2000).map((f) => <option key={f.family} value={f.family} />)}</datalist>
              {family && family.faces.length > 1 && (
                <select className="coll-row__name" style={{ borderColor: 'var(--color-border)', flex: '0 1 160px' }} value={faceId ?? ''} aria-label="Estilo"
                  onChange={(e) => setFaceId(Number(e.target.value))}>
                  {family.faces.map((f) => <option key={f.id} value={f.id}>{f.subfamily}</option>)}
                </select>
              )}
              <input className="coll-row__name" style={{ borderColor: 'var(--color-border)', flex: '1 1 200px' }} value={newName}
                placeholder="Nome da fonte nova" aria-label="Nome da fonte nova" onChange={(e) => setNewName(e.target.value)} />
              <Button variant="primary" size="sm" disabled={!faceId || !newName.trim() || busy} onClick={() => create()}>
                {busy ? 'Lendo a fonte…' : 'Criar e abrir'}
              </Button>
              <Button variant="outline" size="sm" disabled={!faceId || !newName.trim() || busy} onClick={() => create(true)}
                title="Cria o projeto e já abre o template de desenho (SVG ou PNG com os 148 caracteres)">
                <LayoutGrid size={14} /> Criar a partir de template
              </Button>
            </div>
          </section>
          <section className="card">
            <h2>Projetos</h2>
            {projects.length === 0 && (
              <EmptyState icon={<PenTool size={24} />} title="Nenhum projeto ainda">
                Escolha uma fonte base acima para editar glifos ou trazer desenhos do Illustrator.
              </EmptyState>
            )}
            {projects.map((p) => (
              <div key={p.id} className="coll-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>{p.newFamilyName}</div>
                  <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>de {p.sourceName} · {p.edits} {p.edits === 1 ? 'glifo editado' : 'glifos editados'}</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => onOpen(p)}>Abrir</Button>
                <Button variant="ghost" size="sm" aria-label={`Excluir ${p.newFamilyName}`} onClick={async () => {
                  if (!(await ask(`Excluir o projeto "${p.newFamilyName}" e as edições dele? A fonte original não é afetada.`, 'Excluir'))) return
                  await invokeSafe(COMMANDS.delete_glyph_project, { id: p.id }).catch((e) => setError(String(e)))
                  refresh()
                }}><Trash2 size={14} /></Button>
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Editor

interface Step { name: string; before: Edit | null; after: Edit | null }
interface PastePreview { glyph: Glyph; path: string; advance: number; warnings: string[] }
interface ImportRow { glyph: Glyph; path: string; advance: number; file: string; warnings: string[] }

function Editor({ project, startWithTemplate = false, onClose }: { project: Project; startWithTemplate?: boolean; onClose: () => void }) {
  const [font, setFont] = useState<StudioFont | null>(null)
  const [edits, setEdits] = useState<Edits>(new Map())
  const [current, setCurrent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [paste, setPaste] = useState<PastePreview | null>(null)
  const [imports, setImports] = useState<ImportRow[] | null>(null)
  const [formats, setFormats] = useState<string[] | null>(null)
  const [generated, setGenerated] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const undo = useRef<Step[]>([])
  const redo = useRef<Step[]>([])
  const [, bump] = useState(0)
  const [mode, setMode] = useState<'glyphs' | 'kerning'>('glyphs')
  const [kernCount, setKernCount] = useState(0)
  const [template, setTemplate] = useState(startWithTemplate)
  useEffect(() => {
    invokeSafe<unknown[]>(COMMANDS.get_kern_edits, { projectId: project.id }).then((r) => setKernCount(r.length)).catch(() => {})
  }, [project.id])

  useEffect(() => {
    let alive = true
    Promise.all([
      invokeSafe<StudioFont>(COMMANDS.studio_glyphs, { faceId: project.sourceFaceId }),
      invokeSafe<Array<{ glyph_id: string; unicode: number; path_data: string; advance_width: number }>>(COMMANDS.get_glyph_edits, { projectId: project.id }),
    ]).then(([f, saved]) => {
      if (!alive) return
      // Caracteres que a fonte base não tem (vindos do template) entram como glifos novos.
      const known = new Set(f.glyphs.map((g) => g.name))
      const extra = saved.filter((e) => !known.has(e.glyph_id) && e.unicode > 0)
        .map((e) => ({ name: e.glyph_id, unicode: e.unicode, advance: 0, lsb: 0, path: '' }))
      setFont(extra.length ? { ...f, glyphs: [...f.glyphs, ...extra] } : f)
      setEdits(new Map(saved.map((e) => [e.glyph_id, { path: e.path_data, advance: e.advance_width }])))
      const first = f.glyphs.find((g) => g.unicode === 0x61) ?? f.glyphs.find((g) => g.unicode != null) ?? f.glyphs[0]
      setCurrent(first?.name ?? null)
    }).catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [project])

  const byName = useMemo(() => new Map(font?.glyphs.map((g) => [g.name, g]) ?? []), [font])
  const glyph = current ? byName.get(current) ?? null : null
  const readOnly = !!font?.isVariable
  /** Glifo com a edição aplicada, se houver. */
  const effective = useCallback((g: Glyph): Glyph => {
    const e = edits.get(g.name)
    return e ? { ...g, path: e.path, advance: e.advance } : g
  }, [edits])

  /** Grava (ou desfaz) a edição de um glifo no projeto. */
  const persist = useCallback(async (g: Glyph, value: Edit | null) => {
    setEdits((prev) => { const next = new Map(prev); if (value) next.set(g.name, value); else next.delete(g.name); return next })
    try {
      if (value) await invokeSafe(COMMANDS.update_glyph_edit, { projectId: project.id, glyphId: g.name, unicode: g.unicode ?? -1, pathData: value.path, advanceWidth: value.advance, lsb: g.lsb })
      else await invokeSafe(COMMANDS.delete_glyph_edit, { projectId: project.id, glyphId: g.name })
    } catch (e) { setError(String(e)) }
  }, [project.id])

  const change = useCallback((g: Glyph, after: Edit | null) => {
    undo.current.push({ name: g.name, before: edits.get(g.name) ?? null, after })
    redo.current = []
    persist(g, after)
    bump((n) => n + 1)
  }, [edits, persist])

  const travel = useCallback((from: React.MutableRefObject<Step[]>, to: React.MutableRefObject<Step[]>, useBefore: boolean) => {
    const step = from.current.pop()
    if (!step) return
    to.current.push(step)
    const g = byName.get(step.name)
    if (g) { setCurrent(g.name); persist(g, useBefore ? step.before : step.after) }
    bump((n) => n + 1)
  }, [byName, persist])

  // --- Clipboard (Illustrator)
  const copyGlyph = useCallback(async () => {
    if (!glyph || !font) return
    await invokeSafe(COMMANDS.copy_to_clipboard, { text: glyphToSvg(effective(glyph), font) })
    setNotice(`“${glyphLabel(glyph)}” copiado como SVG (1 unidade = 1 pt). Cole no Illustrator, edite e copie de volta com a camada Guias.`)
  }, [glyph, font, effective])

  const pasteGlyph = useCallback(async () => {
    if (!glyph || !font || readOnly) return
    setError(null)
    try {
      const svg = await invokeSafe<string | null>(COMMANDS.clipboard_svg)
      if (!svg) {
        setFormats(await invokeSafe<string[]>(COMMANDS.clipboard_formats).catch(() => []))
        setError('A área de transferência não tem SVG. No Illustrator, ative Preferências › Manipulação da área de transferência › "Copiar como: SVG" (ou use Copiar como código SVG). Os formatos encontrados estão abaixo.')
        return
      }
      const r = svgToGlyph(svg, font, effective(glyph))
      setPaste({ glyph, ...r })
    } catch (e) { setError(String(e)) }
  }, [glyph, font, effective, readOnly])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select, [contenteditable="true"]')) return
      // Na aba Kerning os atalhos de glifo ficam desligados (mexeriam num glifo que não está na tela).
      if (mode !== 'glyphs' || !(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k === 'c') { e.preventDefault(); copyGlyph().catch(console.error) }
      else if (k === 'v') { e.preventDefault(); pasteGlyph() }
      else if (k === 'z' && !e.shiftKey) { e.preventDefault(); travel(undo, redo, true) }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); travel(redo, undo, false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [copyGlyph, pasteGlyph, travel, mode])

  // --- Exportar / importar SVG
  const exportSvg = async () => {
    if (!font) return
    const dir = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
    if (!dir) return
    setBusy('Exportando…')
    try {
      const files = font.glyphs.filter((g) => g.name !== '.notdef').map((g) => [glyphFileName(g), glyphToSvg(effective(g), font)] as [string, string])
      const n = await invokeSafe<number>(COMMANDS.write_svg_files, { dir, files })
      setNotice(`${n} SVGs exportados (um por glifo, nome_U+XXXX.svg).`)
    } catch (e) { setError(String(e)) } finally { setBusy(null) }
  }

  const importSvg = async () => {
    if (!font) return
    const dir = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
    if (!dir) return
    setBusy('Lendo SVGs…')
    try {
      const files = await invokeSafe<Array<[string, string]>>(COMMANDS.read_svg_dir, { dir })
      const byUnicode = new Map(font.glyphs.filter((g) => g.unicode != null).map((g) => [g.unicode!, g]))
      const rows: ImportRow[] = []
      for (const [file, text] of files) {
        // Mapeia por U+XXXX no nome; senão, pelo nome do glifo.
        const m = /U\+([0-9A-F]{4,6})/i.exec(file)
        const g = (m && byUnicode.get(parseInt(m[1], 16))) || byName.get(file.replace(/(_U\+[0-9A-F]+)?\.svg$/i, ''))
        if (!g) continue
        try {
          const r = svgToGlyph(text, font, effective(g))
          if (r.path !== effective(g).path || r.advance !== effective(g).advance) rows.push({ glyph: g, file, ...r })
        } catch { /* arquivo sem forma: ignora */ }
      }
      setImports(rows)
    } catch (e) { setError(String(e)) } finally { setBusy(null) }
  }

  /** Aplica as letras lidas do template (cria na lista as que a fonte base não tem). */
  const applyTemplate = (rows: TemplateGlyph[]) => {
    if (!font) return
    const missing = rows.filter((r) => !byName.has(r.glyph_id))
      .map((r) => ({ name: r.glyph_id, unicode: r.unicode, advance: 0, lsb: 0, path: '' }))
    if (missing.length) setFont({ ...font, glyphs: [...font.glyphs, ...missing] })
    for (const r of rows) {
      const g = byName.get(r.glyph_id) ?? missing.find((m) => m.name === r.glyph_id)!
      change(g, { path: r.path, advance: r.advance })
    }
    setTemplate(false)
    setNotice(`${rows.length} ${rows.length === 1 ? 'letra aplicada' : 'letras aplicadas'} do template.`)
  }

  const generate = async () => {
    setBusy('Gerando fonte…'); setError(null)
    try {
      const path = await invokeSafe<string>(COMMANDS.generate_edited_font, { projectId: project.id })
      setGenerated(path)
      setNotice(`Fonte gerada: ${path}`)
    } catch (e) { setError(String(e)) } finally { setBusy(null) }
  }

  const activate = async () => {
    if (!generated) return
    setBusy('Ativando…')
    try {
      await invokeSafe(COMMANDS.activate_generated_font, { path: generated })
      setNotice(`“${project.newFamilyName}” ativa. No Photoshop e no InDesign, reabra o app para ver a fonte.`)
      useStore.getState().checkAdobe()
    } catch (e) { setError(String(e)) } finally { setBusy(null) }
  }

  if (error && !font) return <div className="page"><div className="page__head"><Button variant="ghost" size="sm" aria-label="Voltar aos projetos" onClick={onClose}><ArrowLeft size={14} /></Button><h1>{project.newFamilyName}</h1></div><p className="pv-empty" role="alert">{error}</p></div>
  if (!font || !glyph) return <div className="page"><p className="pv-empty">Lendo os glifos da fonte base…</p></div>

  const shown = effective(glyph)
  return (
    <div className="page">
      <div className="page__head">
        <Button variant="ghost" size="sm" aria-label="Voltar aos projetos" onClick={onClose}><ArrowLeft size={14} /></Button>
        <h1>{project.newFamilyName}</h1>
        <span className="muted">de {project.sourceName} · {edits.size} {edits.size === 1 ? 'glifo editado' : 'glifos editados'}{kernCount > 0 ? ` · ${kernCount} ${kernCount === 1 ? 'par de kerning' : 'pares de kerning'}` : ''}</span>
        <div className="st-modes" role="tablist" aria-label="Modo do Studio">
          <button type="button" role="tab" aria-selected={mode === 'glyphs'} onClick={() => setMode('glyphs')}>Glifos</button>
          <button type="button" role="tab" aria-selected={mode === 'kerning'} onClick={() => setMode('kerning')}>Kerning</button>
        </div>
        <span style={{ marginLeft: 'auto' }} />
        <Button variant="outline" size="sm" disabled={!!busy || readOnly} onClick={() => setTemplate(true)}><LayoutGrid size={14} /> Template</Button>
        <Button variant="primary" size="sm" disabled={!!busy || readOnly} onClick={generate}><Hammer size={14} /> Gerar fonte</Button>
        {generated && <Button variant="outline" size="sm" disabled={!!busy} onClick={activate}><Zap size={14} /> Ativar para testar</Button>}
      </div>
      {readOnly && <p className="st-warn" style={{ margin: 0 }}>Fonte variável: somente leitura no Studio nesta versão.</p>}
      {mode === 'kerning' && (
        <KerningPanel font={font} faceId={project.sourceFaceId} projectId={project.id} effective={effective} readOnly={readOnly} onCount={setKernCount} />
      )}
      <div className="st-layout" hidden={mode !== 'glyphs'}>
        <GlyphList font={font} edits={edits} current={glyph.name} onPick={setCurrent} />
        <div className="st-main">
          <div className="st-toolbar">
            <strong style={{ fontSize: 'var(--text-base)' }}>{glyphLabel(glyph)}</strong>
            <span className="muted">{glyph.name}{glyph.unicode != null ? ` · U+${hex(glyph.unicode)}` : ''} · avanço {shown.advance}</span>
            <span style={{ flex: 1 }} />
            <Button variant="ghost" size="sm" title="Copiar como SVG (Ctrl+C)" onClick={() => copyGlyph()}><Copy size={14} /> Copiar</Button>
            <Button variant="ghost" size="sm" title="Colar do Illustrator (Ctrl+V)" disabled={readOnly} onClick={() => pasteGlyph()}><Clipboard size={14} /> Colar</Button>
            <Button variant="ghost" size="sm" title="Desfazer (Ctrl+Z)" disabled={!undo.current.length} onClick={() => travel(undo, redo, true)}><Undo2 size={14} /></Button>
            <Button variant="ghost" size="sm" title="Refazer (Ctrl+Y)" disabled={!redo.current.length} onClick={() => travel(redo, undo, false)}><Redo2 size={14} /></Button>
            <Button variant="ghost" size="sm" title="Voltar ao original" disabled={!edits.has(glyph.name)} onClick={() => change(glyph, null)}><RotateCcw size={14} /></Button>
            <Button variant="ghost" size="sm" onClick={() => exportSvg()}><Download size={14} /> Exportar SVG</Button>
            <Button variant="ghost" size="sm" disabled={readOnly} onClick={() => importSvg()}><Upload size={14} /> Importar SVG</Button>
            <Button variant="ghost" size="sm" title="Teste de clipboard: lista os formatos que o app de origem entregou"
              onClick={async () => setFormats(await invokeSafe<string[]>(COMMANDS.clipboard_formats).catch((e) => [String(e)]))}>Formatos</Button>
          </div>
          {busy && <p className="muted" style={{ padding: '4px 12px' }} aria-live="polite">{busy}</p>}
          {notice && <p className="muted" style={{ padding: '4px 12px' }} role="status">{notice}</p>}
          {error && <p className="muted" style={{ padding: '4px 12px', color: 'var(--color-danger)' }} role="alert">{error}</p>}
          {formats && (
            <div className="st-warn" style={{ margin: '4px 12px' }}>
              <strong>Formatos na área de transferência:</strong> {formats.length ? formats.join(' · ') : 'vazia'}
              <button type="button" style={{ marginLeft: 8, border: 0, background: 'none', color: 'var(--color-accent)', cursor: 'pointer' }}
                onClick={() => invokeSafe(COMMANDS.copy_to_clipboard, { text: formats.join('\n') })}>copiar lista</button>
              <button type="button" style={{ marginLeft: 8, border: 0, background: 'none', color: 'var(--color-fg-muted)', cursor: 'pointer' }} onClick={() => setFormats(null)}>fechar</button>
            </div>
          )}
          <div className="st-canvas">
            <GlyphCanvas metrics={font} path={shown.path} advance={shown.advance} readOnly={readOnly}
              onChange={(path, advance) => change(glyph, { path, advance })} />
          </div>
          <TestLine font={font} effective={effective} />
        </div>
      </div>

      {paste && (
        <div className="st-modal" role="dialog" aria-modal="true" aria-label="Confirmar colagem">
          <div className="st-modal__box">
            <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>Colar em “{glyphLabel(paste.glyph)}”?</h2>
            {paste.warnings.map((w) => <p key={w} className="st-warn">{w}</p>)}
            <div className="st-compare">
              <figure><GlyphSvg glyph={effective(paste.glyph)} m={font} guides /><figcaption>Antes</figcaption></figure>
              <figure><GlyphSvg glyph={{ ...paste.glyph, path: paste.path, advance: paste.advance }} m={font} guides /><figcaption>Depois · avanço {paste.advance}</figcaption></figure>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="ghost" size="sm" onClick={() => setPaste(null)}>Cancelar</Button>
              <Button variant="primary" size="sm" onClick={() => { change(paste.glyph, { path: paste.path, advance: paste.advance }); setPaste(null) }}>Aplicar</Button>
            </div>
          </div>
        </div>
      )}

      {imports && (
        <div className="st-modal" role="dialog" aria-modal="true" aria-label="Importar SVGs">
          <div className="st-modal__box">
            <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>{imports.length} {imports.length === 1 ? 'glifo alterado' : 'glifos alterados'}</h2>
            {imports.length === 0 && <p className="muted">Nenhum SVG da pasta muda a fonte.</p>}
            {imports.slice(0, 300).map((r) => (
              <div key={r.glyph.name} className="coll-row">
                <span style={{ width: 40, height: 40 }}><GlyphSvg glyph={{ ...r.glyph, path: r.path, advance: r.advance }} m={font} /></span>
                <span style={{ flex: 1 }}>{glyphLabel(r.glyph)} <span className="muted">· {r.file}</span></span>
                {r.warnings.length > 0 && <span className="muted" title={r.warnings.join('\n')}>⚠</span>}
              </div>
            ))}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="ghost" size="sm" onClick={() => setImports(null)}>Cancelar</Button>
              <Button variant="primary" size="sm" disabled={!imports.length} onClick={() => {
                for (const r of imports) change(r.glyph, { path: r.path, advance: r.advance })
                setNotice(`${imports.length} glifos importados.`)
                setImports(null)
              }}>Aplicar todos</Button>
            </div>
          </div>
        </div>
      )}
      {template && <TemplateSheet faceId={project.sourceFaceId} name={project.newFamilyName} metrics={font}
        onApply={applyTemplate} onClose={() => setTemplate(false)} Preview={GlyphSvg} />}
    </div>
  )
}

/** Glifo desenhado em SVG (miniaturas, antes/depois, linha de teste). */
function GlyphSvg({ glyph, m, guides }: { glyph: Glyph; m: FontMetrics; guides?: boolean }) {
  const w = Math.max(glyph.advance, m.unitsPerEm * 0.3)
  const h = m.ascender - m.descender
  return (
    <svg viewBox={`${-w * 0.1} ${-m.ascender} ${w * 1.2} ${h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {guides && <>
        <line x1={-w} x2={w * 2} y1={0} y2={0} stroke="#e53935" strokeWidth={h / 300} />
        <line x1={0} x2={0} y1={-m.ascender} y2={-m.descender} stroke="#c026d3" strokeWidth={h / 300} />
        <line x1={glyph.advance} x2={glyph.advance} y1={-m.ascender} y2={-m.descender} stroke="#c026d3" strokeWidth={h / 300} />
      </>}
      <path d={glyph.path} transform="scale(1,-1)" fill="currentColor" />
    </svg>
  )
}

function GlyphList({ font, edits, current, onPick }: { font: StudioFont; edits: Edits; current: string; onPick: (n: string) => void }) {
  const [filter, setFilter] = useState('')
  const list = useMemo(() => {
    const q = filter.trim()
    const all = font.glyphs.filter((g) => g.name !== '.notdef')
    if (!q) return all
    const cp = q.length === 1 ? q.codePointAt(0) : null
    return all.filter((g) => g.unicode === cp || g.name.toLowerCase().includes(q.toLowerCase()) || (g.unicode != null && hex(g.unicode).includes(q.toUpperCase())))
  }, [font, filter])
  const cols = 5
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({ count: Math.ceil(list.length / cols), getScrollElement: () => scrollRef.current, estimateSize: () => 57, overscan: 6 })
  return (
    <aside className="st-glyphs">
      <input className="st-glyphs__filter" value={filter} placeholder="Filtrar: a, U+0041, nome…" aria-label="Filtrar glifos" onChange={(e) => setFilter(e.target.value)} />
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto' }}>
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((row) => (
            <div key={row.index} className="st-grid" style={{ position: 'absolute', top: row.start, left: 0, right: 0 }}>
              {list.slice(row.index * cols, row.index * cols + cols).map((g) => {
                const e = edits.get(g.name)
                return (
                  <button key={g.name} type="button" className="st-cell" aria-selected={g.name === current} data-edited={!!e}
                    title={`${g.name}${g.unicode != null ? ` U+${hex(g.unicode)}` : ''}`} onClick={() => onPick(g.name)}>
                    <GlyphSvg glyph={e ? { ...g, path: e.path, advance: e.advance } : g} m={font} />
                    <span>{glyphLabel(g)}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </aside>
  )
}

/** Linha de teste: a palavra montada com os glifos editados (sem kerning). */
function TestLine({ font, effective }: { font: StudioFont; effective: (g: Glyph) => Glyph }) {
  const [text, setText] = useState('Ação Íngreme')
  const byUnicode = useMemo(() => new Map(font.glyphs.filter((g) => g.unicode != null).map((g) => [g.unicode!, g])), [font])
  let x = 0
  const parts = [...text].map((ch, i) => {
    const g = byUnicode.get(ch.codePointAt(0)!)
    if (!g) { x += font.unitsPerEm * 0.3; return null }
    const e = effective(g)
    const el = <path key={i} d={e.path} transform={`translate(${x} 0) scale(1,-1)`} fill="currentColor" />
    x += e.advance
    return el
  })
  const h = font.ascender - font.descender
  return (
    <div className="st-test">
      <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto de teste" />
      <svg viewBox={`0 ${-font.ascender} ${Math.max(x, 1)} ${h}`} preserveAspectRatio="xMinYMid meet" aria-label={`Prévia: ${text}`}>{parts}</svg>
    </div>
  )
}
