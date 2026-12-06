import { useEffect, useState } from 'react'
import { Check, FolderOpen, X } from 'lucide-react'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'
import { loadFace } from '@lib/fontLoader'
import type { FontInfoData } from '@lib/fontInfoEdit'
import { PreviewText } from '../library/PreviewText'
import { CLIENTS } from './mcpText'
import { changeRows, kernSpans, kernWords, keepsSameName, organizeRows, resultFiles, STATUS_LABEL, type GlyphEditPayload, type KernPayload, type Proposal } from './proposals'

/** Desenho novo de um glifo (SVG path em unidades da fonte, y para cima). */
function NewGlyph({ edit, info }: { edit: GlyphEditPayload; info: FontInfoData | null }) {
  const top = info?.metrics.ascent ?? 800
  const bottom = info?.metrics.descent ?? -200
  const w = Math.max(edit.advance_width, 1)
  return (
    <svg className="mcp-glyph" viewBox={`0 ${-top} ${w} ${top - bottom}`} preserveAspectRatio="xMidYMid meet" aria-label="Desenho proposto">
      <line x1="0" x2={w} y1="0" y2="0" stroke="var(--line)" strokeWidth={(top - bottom) / 120} />
      <path d={edit.path_data} transform="scale(1,-1)" fill="var(--color-fg)" />
    </svg>
  )
}

/** Palavra com o kerning proposto aplicado letra a letra (prévia aproximada, sem o kerning da fonte). */
function KernedWord({ faceId, word, pairs, upm }: { faceId: number; word: string; pairs: KernPayload[]; upm: number }) {
  const [family, setFamily] = useState<string | null>(null)
  useEffect(() => { let alive = true; loadFace(faceId).then((n) => { if (alive) setFamily(n) }).catch(() => {}); return () => { alive = false } }, [faceId])
  return (
    <span className="mcp-kern__after" style={{ fontFamily: family ? `"${family}", var(--font-ui)` : 'var(--font-ui)', opacity: family ? 1 : 0 }}>
      {kernSpans(word, pairs, upm).map((x, i) => <span key={i} style={{ marginRight: `${x.em}em` }}>{x.ch}</span>)}
    </span>
  )
}

/** Uma proposta da IA: o que muda, antes e depois, e Aprovar/Recusar. */
export function ProposalCard({ p, onDecided }: { p: Proposal; onDecided: (msg: string, error?: boolean) => void }) {
  const [info, setInfo] = useState<FontInfoData | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (p.kind === 'copy' && p.face_id > 0) invokeSafe<FontInfoData>(COMMANDS.get_font_info, { faceId: p.face_id }).then(setInfo).catch(() => setInfo(null))
  }, [p.face_id, p.kind])

  const decide = async (approve: boolean) => {
    if (!approve && !(await ask('Recusar esta proposta? A IA fica sabendo.', 'Recusar'))) return
    setBusy(true)
    try { onDecided(await invokeSafe<string>(COMMANDS.mcp_decide, { id: p.id, approve })) }
    catch (e) { onDecided(String(e), true) }
    finally { setBusy(false) }
  }

  const rows = changeRows(p, info)
  const edits = p.payload.glyph_edits ?? []
  const pending = p.status === 'pending'
  const files = resultFiles(p)
  const kerning = p.payload.kerning ?? []
  const spacing = p.payload.spacing ?? []
  const composites = p.payload.composites ?? []
  const upm = info?.metrics.upm ?? 1000
  const organizeSummary = (() => { try { return (JSON.parse(p.result) as { summary?: string }).summary } catch { return undefined } })()

  return (
    <article className={`mcp-prop mcp-prop--${p.status}`}>
      <header>
        <span className="mcp-prop__who">{CLIENTS[p.client]?.name ?? p.client} · <span className="num">#{p.id}</span></span>
        <span className={`mcp-prop__status mcp-prop__status--${p.status}`}>{STATUS_LABEL[p.status]}</span>
      </header>
      <h3>{p.kind === 'convert' ? `Converter: ${p.title}` : p.kind === 'organize' ? 'Organizar a biblioteca' : p.title}</h3>
      {p.payload.summary && <p className="mcp-prop__summary">“{p.payload.summary}”</p>}

      {rows.length > 0 && (
        <table className="mcp-prop__table">
          <thead><tr><th>O quê</th><th>Antes</th><th>Depois</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.label} className={r.warn ? 'is-warn' : undefined}><td>{r.label}</td><td>{r.before}</td><td><strong>{r.after}</strong></td></tr>)}</tbody>
        </table>
      )}
      {rows.some((r) => r.warn) && <p className="mcp-hint">• Métricas marcadas mudam o espaçamento do texto em todos os programas.</p>}

      {edits.length > 0 && (
        <div className="mcp-prop__glyphs">
          {edits.slice(0, 24).map((e, i) => (
            <figure key={i}>
              <div className="mcp-prop__pair">
                {e.unicode != null
                  ? <PreviewText faceId={p.face_id} text={String.fromCodePoint(e.unicode)} size={52} />
                  : <span className="mcp-hint">{e.glyph_id}</span>}
                <span aria-hidden="true">→</span>
                <NewGlyph edit={e} info={info} />
              </div>
              <figcaption>{e.unicode != null ? String.fromCodePoint(e.unicode) : e.glyph_id} · largura <span className="num">{e.advance_width}</span></figcaption>
            </figure>
          ))}
          {edits.length > 24 && <p className="mcp-hint">e mais {edits.length - 24} glifos</p>}
        </div>
      )}

      {kerning.length > 0 && (
        <div className="mcp-kern">
          <span />
          <span className="mcp-kern__head">Antes</span>
          <span className="mcp-kern__head">Depois (aproximado)</span>
          {kernWords(kerning).map((w) => (
            <div key={w} style={{ display: 'contents' }}>
              <span className="mcp-hint">{w}</span>
              <PreviewText faceId={p.face_id} text={w} size={40} />
              <KernedWord faceId={p.face_id} word={w} pairs={kerning} upm={upm} />
            </div>
          ))}
        </div>
      )}
      {kerning.length > 0 && (
        <div className="mcp-kern__pairs" aria-label="Pares de kerning">
          {kerning.slice(0, 40).map((k, i) => <span key={i}>{k.left}{k.right} <span className="num">{k.value}</span></span>)}
          {kerning.length > 40 && <span>e mais {kerning.length - 40}</span>}
        </div>
      )}
      {spacing.length > 0 && (
        <p className="mcp-hint">Espaçamento: {spacing.slice(0, 20).map((x) => `${x.glyph} (${[x.lsb != null && `esq. ${x.lsb}`, x.rsb != null && `dir. ${x.rsb}`, x.advance != null && `largura ${x.advance}`].filter(Boolean).join(', ')})`).join(' · ')}{spacing.length > 20 ? ` e mais ${spacing.length - 20}` : ''}</p>
      )}
      {composites.length > 0 && (
        <div className="mcp-comp" aria-label="Letras novas">
          {composites.map((cp, i) => (
            <figure key={i}>
              {cp.path && cp.advance
                ? <NewGlyph edit={{ unicode: null, glyph_id: cp.character, path_data: cp.path, advance_width: cp.advance }} info={info} />
                : <PreviewText faceId={p.face_id} text={(cp.base ?? '') + (cp.mark ?? '')} size={36} />}
              <figcaption><strong>{cp.character}</strong> {cp.path ? 'desenho novo' : `= ${cp.base} + acento`}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {p.kind === 'organize' && (
        <ul className="mcp-org">
          {organizeRows(p.payload.actions ?? []).map((r, i) => (
            <li key={i}><span>{r.label}</span><strong>{r.target}</strong><span className="num">{r.count > 0 ? `${r.count} fonte${r.count > 1 ? 's' : ''}` : ''}</span></li>
          ))}
        </ul>
      )}

      {p.kind === 'convert' && <p className="mcp-hint">Gera {p.payload.formats?.join(', ').toUpperCase()} sem mudar o desenho.</p>}
      {keepsSameName(p) && pending && <p className="mcp-warn">A cópia vai ter o mesmo nome da original: se as duas estiverem ativas, o InDesign pode trocar uma pela outra.</p>}

      {pending ? (
        <div className="mcp-prop__actions">
          <button type="button" className="mcp-btn mcp-btn--primary" disabled={busy} onClick={() => decide(true).catch(console.error)}><Check size={14} /> {busy ? 'Aplicando…' : p.kind === 'organize' ? 'Aprovar e organizar' : 'Aprovar e gerar cópia'}</button>
          <button type="button" className="mcp-btn" disabled={busy} onClick={() => decide(false).catch(console.error)}><X size={14} /> Recusar</button>
          <span className="mcp-hint">{p.kind === 'organize' ? 'Só coleções, tags e favoritos. Nenhuma fonte é ativada, movida ou apagada.' : 'A cópia vai para Documentos\\Letra – Editadas. O original não muda.'}</span>
        </div>
      ) : files.length > 0 ? (
        <div className="mcp-prop__actions">
          {files.map((f) => (
            <button key={f} type="button" className="mcp-btn" onClick={() => invokeSafe(COMMANDS.show_in_folder, { path: f }).catch(console.error)}>
              <FolderOpen size={14} /> {f.split(/[\\/]/).pop()}
            </button>
          ))}
        </div>
      ) : organizeSummary ? <p className="mcp-hint">{organizeSummary}</p>
        : p.result && p.status !== 'rejected' ? <p className="mcp-hint">{p.result}</p> : null}
    </article>
  )
}
