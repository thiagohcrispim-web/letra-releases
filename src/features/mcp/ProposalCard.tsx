import { useEffect, useState } from 'react'
import { Check, FolderOpen, X } from 'lucide-react'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import type { FontInfoData } from '@lib/fontInfoEdit'
import { PreviewText } from '../library/PreviewText'
import { CLIENTS } from './mcpText'
import { changeRows, keepsSameName, resultFiles, STATUS_LABEL, type GlyphEditPayload, type Proposal } from './proposals'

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

/** Uma proposta da IA: o que muda, antes e depois, e Aprovar/Recusar. */
export function ProposalCard({ p, onDecided }: { p: Proposal; onDecided: (msg: string, error?: boolean) => void }) {
  const [info, setInfo] = useState<FontInfoData | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (p.kind === 'copy') invokeSafe<FontInfoData>(COMMANDS.get_font_info, { faceId: p.face_id }).then(setInfo).catch(() => setInfo(null))
  }, [p.face_id, p.kind])

  const decide = async (approve: boolean) => {
    if (!approve && !window.confirm('Recusar esta proposta? A IA fica sabendo.')) return
    setBusy(true)
    try { onDecided(await invokeSafe<string>(COMMANDS.mcp_decide, { id: p.id, approve })) }
    catch (e) { onDecided(String(e), true) }
    finally { setBusy(false) }
  }

  const rows = changeRows(p, info)
  const edits = p.payload.glyph_edits ?? []
  const pending = p.status === 'pending'
  const files = resultFiles(p)

  return (
    <article className={`mcp-prop mcp-prop--${p.status}`}>
      <header>
        <span className="mcp-prop__who">{CLIENTS[p.client]?.name ?? p.client} · <span className="num">#{p.id}</span></span>
        <span className={`mcp-prop__status mcp-prop__status--${p.status}`}>{STATUS_LABEL[p.status]}</span>
      </header>
      <h3>{p.kind === 'copy' ? p.title : `Converter: ${p.title}`}</h3>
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

      {p.kind === 'convert' && <p className="mcp-hint">Gera {p.payload.formats?.join(', ').toUpperCase()} sem mudar o desenho.</p>}
      {keepsSameName(p) && pending && <p className="mcp-warn">A cópia vai ter o mesmo nome da original: se as duas estiverem ativas, o InDesign pode trocar uma pela outra.</p>}

      {pending ? (
        <div className="mcp-prop__actions">
          <button type="button" className="mcp-btn mcp-btn--primary" disabled={busy} onClick={() => decide(true).catch(console.error)}><Check size={14} /> {busy ? 'Gerando…' : 'Aprovar e gerar cópia'}</button>
          <button type="button" className="mcp-btn" disabled={busy} onClick={() => decide(false).catch(console.error)}><X size={14} /> Recusar</button>
          <span className="mcp-hint">A cópia vai para Documentos\Letra – Editadas. O original não muda.</span>
        </div>
      ) : files.length > 0 ? (
        <div className="mcp-prop__actions">
          {files.map((f) => (
            <button key={f} type="button" className="mcp-btn" onClick={() => invokeSafe(COMMANDS.show_in_folder, { path: f }).catch(console.error)}>
              <FolderOpen size={14} /> {f.split(/[\\/]/).pop()}
            </button>
          ))}
        </div>
      ) : p.result && p.status !== 'rejected' ? <p className="mcp-hint">{p.result}</p> : null}
    </article>
  )
}
