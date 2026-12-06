import { useState } from 'react'
import { ArrowUp, FolderPlus, RefreshCw, Trash2, X } from 'lucide-react'
import { Button } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'
import { LIBRARY_CHANGED } from '@lib/trash'

const SPEEDS = [
  { value: 'slow', label: 'Lenta' },
  { value: 'normal', label: 'Normal' },
  { value: 'fast', label: 'Rápida' },
] as const

/** Exibição: tamanho padrão da prévia e velocidade da rolagem. */
export function DisplaySettings() {
  const size = useStore((s) => s.previewSize)
  const speed = useStore((s) => s.scrollSpeed)
  return (
    <section className="card">
      <h2>Exibição</h2>
      <div className="set-line">
        <div className="set-line__text">
          <strong>Tamanho padrão da prévia</strong>
          <span className="muted">Também muda pelo controle acima da lista.</span>
        </div>
        <div className="set-range">
          <input type="range" aria-label="Tamanho padrão da prévia" min={12} max={160} step={2} value={size}
            style={{ ['--fill' as string]: `${((size - 12) / (160 - 12)) * 100}%` }}
            onChange={(e) => useStore.getState().setPreviewSize(Number(e.target.value))} />
          <span className="num">{size} px</span>
        </div>
      </div>
      <div className="set-line">
        <div className="set-line__text">
          <strong>Velocidade da rolagem</strong>
          <span className="muted">Quanto a lista anda a cada giro da roda do mouse.</span>
        </div>
        <div className="set-seg" role="radiogroup" aria-label="Velocidade da rolagem">
          {SPEEDS.map((s) => (
            <button key={s.value} type="button" role="radio" aria-checked={speed === s.value}
              onClick={() => useStore.setState({ scrollSpeed: s.value })}>{s.label}</button>
          ))}
        </div>
      </div>
    </section>
  )
}

/** Textos de prévia salvos: o primeiro é o padrão da lista. */
export function PreviewTextsSettings() {
  const texts = useStore((s) => s.customPreviewTexts)
  const [draft, setDraft] = useState('')
  const save = (next: string[]) => useStore.getState().setCustomPreviewTexts(next.slice(0, 20))
  const add = () => {
    const t = draft.trim()
    if (!t) return
    save([...texts.filter((x) => x !== t), t])
    if (texts.length === 0) useStore.getState().setPreviewText(t)
    setDraft('')
  }
  const makeDefault = (i: number) => {
    const t = texts[i]
    save([t, ...texts.filter((_, j) => j !== i)])
    useStore.getState().setPreviewText(t)
  }
  const edit = (i: number, value: string) => save(texts.map((t, j) => (j === i ? value : t)))

  return (
    <section className="card">
      <h2>Textos de prévia</h2>
      <p className="muted">O primeiro da lista é usado como texto padrão. Também dá para salvar pelo Ctrl+T na Biblioteca.</p>
      {texts.length > 0 && (
        <ol className="set-texts">
          {texts.map((t, i) => (
            <li key={i} className={i === 0 ? 'is-default' : undefined}>
              <input value={t} aria-label={`Texto ${i + 1}`} onChange={(e) => edit(i, e.target.value)}
                onBlur={(e) => { if (!e.target.value.trim()) save(texts.filter((_, j) => j !== i)) }} />
              {i === 0
                ? <span className="set-texts__tag">Padrão</span>
                : <button type="button" className="set-icon" title="Usar como padrão" aria-label="Usar como padrão" onClick={() => makeDefault(i)}><ArrowUp size={14} /></button>}
              <button type="button" className="set-icon" title="Remover" aria-label={`Remover “${t}”`} onClick={() => save(texts.filter((_, j) => j !== i))}><X size={14} /></button>
            </li>
          ))}
        </ol>
      )}
      <div className="set-add">
        <input value={draft} placeholder="Novo texto, ex.: Ação, coração e pão" aria-label="Novo texto de prévia"
          onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <Button size="sm" variant="outline" disabled={!draft.trim()} onClick={add}>Adicionar</Button>
      </div>
    </section>
  )
}

/** Pastas lidas pelo Letra: adicionar, ler de novo e tirar da biblioteca (o disco não é tocado). */
export function FolderSettings() {
  const folders = useStore((s) => s.folders)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = () => window.dispatchEvent(new Event(LIBRARY_CHANGED))

  const addFolder = async () => {
    const path = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
    if (!path) return
    await invokeSafe(COMMANDS.add_folder, { path, watch: true })
    changed()
  }
  const rescan = async () => {
    setBusy(true)
    try { await invokeSafe(COMMANDS.start_indexing) } finally { setBusy(false) }
  }
  const remove = async (id: number, path: string) => {
    const ok = await ask(`Tirar “${path}” da biblioteca?\n\nAs fontes dessa pasta são desativadas e saem das coleções. Os arquivos continuam no disco.`, 'Tirar da biblioteca')
    if (!ok) return
    await invokeSafe(COMMANDS.remove_folder, { id })
    changed()
  }
  const run = (p: Promise<unknown>) => { setError(null); p.catch((e) => setError(String(e))) }

  return (
    <section className="card">
      <h2>Pastas</h2>
      <p className="muted">O Letra lê as fontes direto destas pastas e acompanha as mudanças. Ele nunca copia nem altera os arquivos.</p>
      {error && <p className="muted" role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}
      {folders.length > 0 && (
        <ul className="set-folders">
          {folders.map((f) => (
            <li key={f.id}>
              <span className="set-folders__path" title={f.path}>{f.path}</span>
              <button type="button" className="set-icon" title="Tirar da biblioteca" aria-label={`Tirar ${f.path} da biblioteca`}
                onClick={() => run(remove(f.id, f.path))}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <Button size="sm" variant="outline" leftIcon={<FolderPlus size={14} />} onClick={() => run(addFolder())}>Adicionar pasta</Button>
        <Button size="sm" variant="ghost" leftIcon={<RefreshCw size={14} />} loading={busy} onClick={() => run(rescan())}>Ler as pastas de novo</Button>
      </div>
    </section>
  )
}
