import { useState } from 'react'
import { Wand2 } from 'lucide-react'
import { Button } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'

interface PreviewItem { name: string; count: number; origin: 'pasta' | 'conteúdo' }

/** Gera tags pelas pastas numeradas e pelo conteúdo das fontes, com prévia antes de aplicar. */
export function AutoTags() {
  const [preview, setPreview] = useState<PreviewItem[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setMessage(null)
    try { await fn() } catch (e) { setMessage(String(e)) } finally { setBusy(null) }
  }
  const analyze = () => run('Analisando a biblioteca…', async () => {
    const list = await invokeSafe<PreviewItem[]>(COMMANDS.auto_tag_preview)
    setPreview(list)
    setChosen(new Set(list.map((i) => i.name)))
  })
  const apply = () => run('Aplicando…', async () => {
    const n = await invokeSafe<number>(COMMANDS.apply_auto_tags, { names: [...chosen] })
    await useStore.getState().refreshTags()
    setPreview(null)
    setMessage(`${n.toLocaleString('pt-BR')} marcações aplicadas.`)
  })
  const clear = () => run('Removendo…', async () => {
    if (!(await ask('Remover todas as tags automáticas? As tags que você marcou à mão continuam.', 'Remover'))) return
    const n = await invokeSafe<number>(COMMANDS.clear_auto_tags)
    await useStore.getState().refreshTags()
    setMessage(`${n.toLocaleString('pt-BR')} marcações automáticas removidas.`)
  })
  const toggle = (name: string) => setChosen((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n })

  const groups: Array<[string, PreviewItem[]]> = preview
    ? [['Pelas pastas', preview.filter((i) => i.origin === 'pasta')], ['Pelo conteúdo da fonte', preview.filter((i) => i.origin === 'conteúdo')]]
    : []

  return (
    <section className="card">
      <h2>Tags automáticas</h2>
      <p className="muted">
        Cria tags pelas pastas numeradas (ex.: “04. 2. Brush Script (pincel riscado)” vira <strong>Brush Script</strong>) e pelo conteúdo:
        tipo, Variável, Símbolos e ícones, Cirílico, Grego… Os arquivos de fonte não são alterados.
      </p>
      <div className="row">
        <Button size="sm" variant="primary" leftIcon={<Wand2 size={14} />} loading={busy === 'Analisando a biblioteca…'} disabled={!!busy} onClick={analyze}>
          Gerar tags automáticas
        </Button>
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={clear}>Remover tags automáticas</Button>
      </div>
      {busy && <p className="muted" role="status">{busy}</p>}
      {message && <p className="muted" role="status">{message}</p>}
      {preview && (
        <>
          {preview.length === 0 && <p className="muted">Nenhuma tag sugerida para esta biblioteca.</p>}
          {groups.map(([title, items]) => items.length > 0 && (
            <div key={title} className="autotag-group">
              <h3>{title}</h3>
              <div className="autotag-list">
                {items.map((i) => (
                  <label key={i.name} className="autotag-item">
                    <input type="checkbox" checked={chosen.has(i.name)} onChange={() => toggle(i.name)} />
                    <span>{i.name}</span>
                    <span className="muted">{i.count.toLocaleString('pt-BR')}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          {preview.length > 0 && (
            <div className="row">
              <Button size="sm" variant="primary" disabled={!!busy || chosen.size === 0} onClick={apply}>Aplicar {chosen.size} {chosen.size === 1 ? 'tag' : 'tags'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Cancelar</Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
