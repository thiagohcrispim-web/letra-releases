import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useFocusTrap } from '@lib/useFocusTrap'
import { createAutoCollections, type AutoTagItem } from '@lib/autoCollections'
import './autoCollections.css'

type PreviewItem = AutoTagItem

/**
 * Coleções automáticas: cada pasta numerada (ex.: "01. Serif") e cada tag de conteúdo vira
 * uma coleção com as fontes dela. Usa as tags automáticas do núcleo; nada é movido no disco.
 */
export function AutoCollections({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const collections = useStore((s) => s.collections)
  const existing = useMemo(() => new Set(collections.map((c) => c.name.toLocaleLowerCase('pt-BR'))), [collections])
  const [items, setItems] = useState<PreviewItem[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useFocusTrap(ref, true, onClose)

  useEffect(() => {
    invokeSafe<PreviewItem[]>(COMMANDS.auto_tag_preview)
      .then((list) => {
        setItems(list)
        // Pastas já vêm marcadas; tags de conteúdo ficam para a pessoa escolher.
        setChosen(new Set(list.filter((i) => i.origin === 'pasta' && !existing.has(i.name.toLocaleLowerCase('pt-BR'))).map((i) => i.name)))
      })
      .catch((e) => setError(String(e)))
    // Só ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggle = (name: string) => setChosen((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n })

  const create = async () => {
    const names = [...chosen]
    setError(null)
    try {
      await createAutoCollections(names, names, setBusy)
      useStore.setState({ collectionsExpanded: true })
      onClose()
    } catch (e) { setError(String(e)) } finally { setBusy(null) }
  }

  const groups: Array<[string, PreviewItem[]]> = items
    ? [['Pelas pastas', items.filter((i) => i.origin === 'pasta')], ['Pelo conteúdo da fonte', items.filter((i) => i.origin === 'conteúdo')]]
    : []

  return (
    <div className="ac-backdrop" onClick={busy ? undefined : onClose}>
      <div ref={ref} className="ac" role="dialog" aria-modal="true" aria-label="Coleções automáticas" onClick={(e) => e.stopPropagation()}>
        <div className="ac-head">
          <div>
            <h2>Coleções automáticas</h2>
            <p>Cada pasta numerada vira uma coleção com as fontes dela. Nada muda no disco.</p>
          </div>
          <button type="button" className="ac-close" aria-label="Fechar" onClick={onClose} disabled={!!busy}><X size={16} /></button>
        </div>
        <div className="ac-body">
          {!items && !error && <p className="ac-muted">Lendo as pastas da biblioteca…</p>}
          {items?.length === 0 && <p className="ac-muted">Nenhuma pasta numerada encontrada. Pastas como “01. Serif” ou “03. Sans Serif” viram coleções.</p>}
          {groups.map(([title, list]) => list.length > 0 && (
            <section key={title}>
              <div className="ac-cap">{title}</div>
              <ul className="ac-list">
                {list.map((i) => {
                  const has = existing.has(i.name.toLocaleLowerCase('pt-BR'))
                  return (
                    <li key={i.name}>
                      <label>
                        <input type="checkbox" checked={chosen.has(i.name)} onChange={() => toggle(i.name)} />
                        <span className="ac-name">{i.name}</span>
                        {has && <span className="ac-has"><Check size={12} aria-hidden="true" /> já existe</span>}
                        <span className="num">{i.count.toLocaleString('pt-BR')}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {error && <p className="ac-error" role="alert">{error}</p>}
        </div>
        <div className="ac-foot">
          <span className="ac-muted" aria-live="polite">{busy ?? (items ? `${chosen.size} ${chosen.size === 1 ? 'coleção' : 'coleções'}` : '')}</span>
          <button type="button" className="ac-go" disabled={!!busy || chosen.size === 0} onClick={() => create().catch(console.error)}>
            Criar {chosen.size > 0 ? chosen.size : ''} {chosen.size === 1 ? 'coleção' : 'coleções'}
          </button>
        </div>
      </div>
    </div>
  )
}
