import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Cloud, FileText, Loader2, X } from 'lucide-react'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { getCatalog, type CatalogItem } from '@lib/catalog'
import { LIBRARY_CHANGED } from '@lib/trash'
import { useFocusTrap } from '@lib/useFocusTrap'
import { facesToActivate, groupMissing, type DocFont, type DocReport } from '@lib/docFonts'
import '../library/fontInfo.css'
import './documentFonts.css'

/** Folha "Fontes do documento": o que o arquivo usa, o que dá para ativar e o que falta. */
export function DocumentFonts({ path, onClose }: { path: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, onClose)
  const [report, setReport] = useState<DocReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(() => {
    setError(null)
    invokeSafe<DocReport>(COMMANDS.document_fonts, { path }).then(setReport).catch((e) => setError(String(e)))
  }, [path])
  useEffect(() => { setReport(null); load() }, [load])
  // Catálogo do Google Fonts só para sugerir as que faltam; sem internet, só não aparece o botão.
  useEffect(() => { getCatalog('google').then(setCatalog).catch(() => setCatalog([])) }, [])

  const fonts = useMemo(() => report?.fonts ?? [], [report])
  const inLibrary = fonts.filter((f) => f.status === 'in_library')
  const active = fonts.filter((f) => f.status === 'active')
  const missing = useMemo(() => groupMissing(fonts, catalog), [fonts, catalog])
  const missingCount = fonts.filter((f) => f.status === 'missing').length

  const done = (text: string) => { setMsg(text); window.dispatchEvent(new Event(LIBRARY_CHANGED)); load() }

  const activate = async (key: string, faceIds: number[], label: string) => {
    setBusy(key); setMsg(null)
    try { await invokeSafe(COMMANDS.activate_family, { faceIds }); done(label) }
    catch (e) { setMsg(String(e)) }
    finally { setBusy(null) }
  }
  const fromGoogle = async (item: CatalogItem) => {
    setBusy(`g:${item.id}`); setMsg(null)
    try { await invokeSafe(COMMANDS.install_online_family, { source: 'google', id: item.id }); done(`${item.family} baixada do Google Fonts e ativada.`) }
    catch (e) { setMsg(String(e)) }
    finally { setBusy(null) }
  }

  const all = facesToActivate(fonts)

  return (
    <div className="fi-backdrop" onClick={onClose}>
      <aside ref={ref} className="fi docf" role="dialog" aria-modal="true" aria-label="Fontes do documento" onClick={(e) => e.stopPropagation()}>
        <header className="fi-head">
          <div className="fi-title">
            <h2 className="docf-title"><FileText size={18} aria-hidden="true" /> {report?.fileName ?? path.split(/[\\/]/).pop()}</h2>
            <p>{report ? `${report.format} · ${fonts.length} fonte${fonts.length === 1 ? '' : 's'}` : 'Lendo o documento…'}</p>
          </div>
          <button type="button" className="fi-close" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </header>

        <div className="fi-body docf-body">
          {error && <p className="docf-error" role="alert">{error}</p>}
          {!report && !error && <p className="docf-muted"><Loader2 size={14} className="docf-spin" /> Procurando as fontes no arquivo. Documentos grandes levam alguns segundos.</p>}
          {report && fonts.length === 0 && (
            <p className="docf-muted">Nenhuma fonte encontrada. Se o texto foi convertido em contornos (curvas), o arquivo não guarda mais o nome da fonte.</p>
          )}
          {report?.confidence === 'media' && fonts.length > 0 && (
            <p className="docf-note">InDesign (.indd) guarda as fontes num formato fechado: a lista pode trazer estilos carregados que o texto não usa. Para uma lista exata, exporte em IDML.</p>
          )}
          {msg && <p className="docf-ok" role="status">{msg}</p>}

          {inLibrary.length > 0 && (
            <section>
              <div className="docf-sec">
                <h3>Na sua biblioteca <span className="num">{inLibrary.length}</span></h3>
                <button type="button" className="docf-btn docf-btn--primary" disabled={busy != null}
                  onClick={() => activate('all', all, `${all.length} fonte${all.length === 1 ? '' : 's'} ativada${all.length === 1 ? '' : 's'}. Photoshop e InDesign precisam ser reabertos.`).catch(console.error)}>
                  {busy === 'all' ? <Loader2 size={14} className="docf-spin" /> : <Check size={14} />} Ativar todas
                </button>
              </div>
              <ul className="docf-list">{inLibrary.map((f) => <Row key={f.name} f={f} busy={busy} onActivate={(ids) => activate(f.name, ids, `${f.name} ativada.`)} />)}</ul>
            </section>
          )}

          {missingCount > 0 && (
            <section>
              <div className="docf-sec"><h3>Faltando <span className="num">{missingCount}</span></h3></div>
              <ul className="docf-list">
                {missing.map((g) => (
                  <li key={g.family} className="docf-row">
                    <div>
                      <strong>{g.family}</strong>
                      <span className="docf-muted"> {g.names.length > 1 ? `${g.names.length} estilos` : g.names[0]}</span>
                      {g.names.length > 1 && <p className="docf-names">{g.names.join(', ')}</p>}
                    </div>
                    {g.google
                      ? <button type="button" className="docf-btn" disabled={busy != null} onClick={() => fromGoogle(g.google!).catch(console.error)}>
                          {busy === `g:${g.google.id}` ? <Loader2 size={14} className="docf-spin" /> : <Cloud size={14} />} Baixar do Google Fonts
                        </button>
                      : <span className="docf-muted">Não está na biblioteca nem no Google Fonts</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {active.length > 0 && (
            <section>
              <div className="docf-sec"><h3>Já ativas <span className="num">{active.length}</span></h3></div>
              <ul className="docf-list">{active.map((f) => <Row key={f.name} f={f} busy={busy} />)}</ul>
            </section>
          )}

          <p className="docf-muted docf-foot">O documento só é lido: o Letra não altera nada nele.</p>
        </div>
      </aside>
    </div>
  )
}

function Row({ f, busy, onActivate }: { f: DocFont; busy: string | null; onActivate?: (ids: number[]) => void }) {
  const face = f.faces[0]
  return (
    <li className="docf-row">
      <div>
        <strong>{f.name}</strong>
        {face && <span className="docf-muted"> · {face.family} {face.subfamily}</span>}
        {f.faces.length > 1 && <span className="docf-muted"> (e mais {f.faces.length - 1} {f.faces.length - 1 === 1 ? 'cópia' : 'cópias'})</span>}
      </div>
      {onActivate && face
        ? <button type="button" className="docf-btn" disabled={busy != null} onClick={() => onActivate([face.id])}>{busy === f.name ? <Loader2 size={14} className="docf-spin" /> : null}Ativar</button>
        : <span className="docf-on">Ativa</span>}
    </li>
  )
}
