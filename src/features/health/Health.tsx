import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, FolderOpen, MoreHorizontal, Trash2 } from 'lucide-react'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import { buildQueue, oldDuplicateCopies, refreshHealthIssues, type HealthLists, type Issue } from '@lib/health'
import { moveDuplicatesToTrash } from '@lib/trash'
import { useStore } from '@lib/store'
import { PreviewText } from '../library/PreviewText'
import './health.css'

const KIND_LABEL: Record<Issue['kind'], string> = {
  duplicate: 'Cópia duplicada', conflict: 'Nomes em conflito', corrupt: 'Erro de leitura', missing: 'Arquivo sumiu',
}
const showFile = (path: string) => invokeSafe(COMMANDS.show_in_folder, { path }).catch(console.error)

/** Saúde (v2): um aviso por vez, com a fila ao lado. O Letra só mostra e sugere: nunca apaga arquivo nenhum. */
export function Health() {
  const [data, setData] = useState<HealthLists | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [skipped, setSkipped] = useState<string[]>([])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const families = useStore((s) => s.families)

  const refresh = useCallback(() => {
    invokeSafe<HealthLists>(COMMANDS.health_lists).then(setData).catch((e) => setError(String(e)))
  }, [])
  useEffect(() => {
    refresh()
    let stop: (() => void) | undefined
    createEventListener<{ running: boolean }>('indexing-progress', (e) => { if (!e.payload.running) refresh() }).then((u) => { stop = u })
    return () => stop?.()
  }, [refresh])

  const queue = useMemo(() => (data ? buildQueue(data) : []), [data])
  // Os pulados vão para o fim da fila.
  const ordered = useMemo(() => [...queue.filter((i) => !skipped.includes(i.id)), ...queue.filter((i) => skipped.includes(i.id))], [queue, skipped])
  const current = ordered.find((i) => i.id === currentId) ?? ordered[0]

  // Desenha o título na própria fonte quando o arquivo está na biblioteca.
  const faceByPath = useMemo(() => new Map(families.flatMap((f) => f.faces.map((face) => [face.filePath.toLowerCase(), face.id] as const))), [families])
  const faceFor = (issue: Issue) => issue.files.map((f) => faceByPath.get(f.path.toLowerCase())).find(Boolean)

  const act = async (issue: Issue) => {
    if (!issue.action) return
    try {
      await invokeSafe(issue.action.command, issue.action.args)
      setCurrentId(null)
      refresh()
      refreshHealthIssues()
    } catch (e) { setError(String(e)) }
  }
  const allOld = useMemo(() => (data ? oldDuplicateCopies(data) : []), [data])
  const trash = async (fileIds: number[]) => {
    try {
      const r = await moveDuplicatesToTrash(fileIds)
      if (!r) return
      setCurrentId(null)
      refresh()
      refreshHealthIssues()
    } catch (e) { setError(String(e)) }
  }
  const skip = (issue: Issue) => { setSkipped((s) => [...s.filter((x) => x !== issue.id), issue.id]); setCurrentId(null) }

  const restore = (fileId: number) => invokeSafe(COMMANDS.restore_ignored_file, { fileId }).then(() => { refresh(); refreshHealthIssues() }).catch((e) => setError(String(e)))
  const exportReport = async () => {
    setMore(false)
    const path = await invokeSafe<string | null>(COMMANDS.save_file_dialog, { defaultName: 'letra-saude.json', filters: [['JSON', ['json']]] })
    if (path) await invokeSafe(COMMANDS.export_health_report, { path }).catch((e) => setError(String(e)))
  }

  return (
    <div className="hl">
      <div className="hl-main">
        <div className="hl-head">
          <div>
            <h1>{!data ? 'Verificando…' : queue.length ? `${queue.length} ${queue.length === 1 ? 'aviso' : 'avisos'}` : 'Tudo certo'}</h1>
            <p>{queue.length ? 'Um de cada vez. Nada é apagado sem você.' : 'Nenhuma cópia duplicada, conflito, erro ou arquivo sumido.'}</p>
          </div>
          {allOld.length > 0 && (
            <button type="button" className="hl-btn hl-btn--danger" onClick={() => trash(allOld).catch(console.error)}
              title="A cópia mais nova de cada fonte continua na biblioteca. Dá para restaurar pela Lixeira.">
              <Trash2 size={15} aria-hidden="true" />
              <span>Mover {allOld.length === 1 ? 'a cópia duplicada' : <>as <span className="num">{allOld.length.toLocaleString('pt-BR')}</span> cópias duplicadas</>} para a Lixeira</span>
            </button>
          )}
          <MoreMenu open={more} onToggle={() => setMore(!more)} onExport={() => exportReport().catch(console.error)} />
        </div>
        {error && <p className="hl-error" role="alert">{error}</p>}

        {data && !current && (
          <div className="hl-empty">
            <span className="hl-empty__mark"><Check size={26} aria-hidden="true" /></span>
            <p>A biblioteca está saudável.</p>
          </div>
        )}

        {current && (
          <article className="hl-card" aria-live="polite" key={current.id}>
            <div className={`hl-kind hl-kind--${current.kind}`}>
              <span className="hl-dot" aria-hidden="true" />{KIND_LABEL[current.kind]} · <span className="num">{ordered.indexOf(current) + 1} de {ordered.length}</span>
            </div>
            <div className="hl-title">
              {faceFor(current) ? <PreviewText faceId={faceFor(current)!} text={current.title} size={40} /> : <span>{current.title}</span>}
            </div>
            <p className="hl-desc">{current.desc}</p>
            <ul className="hl-files">
              {current.files.map((f) => (
                <li key={f.path} className={f.inUse ? 'is-used' : undefined}>
                  <span className="hl-files__check" aria-hidden="true">{f.inUse && <Check size={15} />}</span>
                  <span className="hl-files__path" title={f.path}>{f.path}</span>
                  {f.meta && <span className="num">{f.meta}</span>}
                  <button type="button" className="hl-icon" aria-label="Mostrar na pasta" onClick={() => showFile(f.path)}><FolderOpen size={15} /></button>
                </li>
              ))}
            </ul>
            <div className="hl-actions">
              {!!current.trashFileIds?.length && (
                <button type="button" className="hl-btn hl-btn--primary" onClick={() => trash(current.trashFileIds!).catch(console.error)}>
                  <Trash2 size={15} aria-hidden="true" /> <span>{current.trashFileIds.length === 1 ? 'Mover a cópia antiga para a Lixeira' : `Mover as ${current.trashFileIds.length} cópias antigas para a Lixeira`}</span>
                </button>
              )}
              {current.action && <button type="button" className={`hl-btn${current.trashFileIds?.length ? '' : ' hl-btn--primary'}`} onClick={() => act(current).catch(console.error)}>{current.trashFileIds?.length ? 'Esconder' : current.action.label}</button>}
              <button type="button" className="hl-btn" onClick={() => showFile(current.files[current.files.length - 1].path)}><FolderOpen size={15} aria-hidden="true" /> Mostrar na pasta</button>
              <span className="hl-spacer" />
              {ordered.length > 1 && <button type="button" className="hl-link" onClick={() => skip(current)}>Pular</button>}
            </div>
          </article>
        )}
      </div>

      {(ordered.length > 0 || !!data?.ignored.length) && (
        <aside className="hl-queue" aria-label="Fila de avisos">
          {ordered.length > 0 && <div className="hl-cap">Fila</div>}
          {ordered.map((i) => (
            <button key={i.id} type="button" className="hl-queue__item" aria-current={i === current ? 'true' : undefined} onClick={() => setCurrentId(i.id)}>
              <span className={`hl-dot hl-kind--${i.kind}`} aria-hidden="true" />
              <span className="hl-queue__text"><span>{KIND_LABEL[i.kind]}</span><span className="hl-queue__sub">{i.title}</span></span>
            </button>
          ))}
          {ordered.length > 0 && <p className="hl-note">Resolveu no Explorador? A fila se atualiza sozinha.</p>}
          {!!data?.ignored.length && (
            <>
              <div className="hl-cap hl-cap--gap">Escondidos ({data.ignored.length})</div>
              {data.ignored.map((f) => (
                <div key={f.fileId} className="hl-ignored">
                  <span title={f.path}>{f.path.split(/[\\/]/).pop()}</span>
                  <button type="button" className="hl-link" onClick={() => restore(f.fileId)}>Mostrar de novo</button>
                </div>
              ))}
            </>
          )}
        </aside>
      )}
    </div>
  )
}

function MoreMenu({ open, onToggle, onExport }: { open: boolean; onToggle: () => void; onExport: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onToggle() }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open, onToggle])
  return (
    <div className="hl-more" ref={ref}>
      <button type="button" className="hl-icon" aria-label="Mais opções" aria-expanded={open} onClick={onToggle}><MoreHorizontal size={18} /></button>
      {open && (
        <div className="lib-menu hl-more__menu" role="menu">
          <button type="button" role="menuitem" onClick={onExport}><span className="lib-menu__label">Exportar relatório…</span></button>
        </div>
      )}
    </div>
  )
}
