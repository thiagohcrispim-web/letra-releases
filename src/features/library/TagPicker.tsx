import { useMemo, useRef, useState } from 'react'
import { Check, Minus, Plus, X } from 'lucide-react'
import { Button } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useFocusTrap } from '@lib/useFocusTrap'

/**
 * Tags de várias faces de uma vez. Clicar numa tag liga em todas; se todas já têm, desliga.
 * As mais usadas aparecem primeiro; a busca também cria tags novas (Enter).
 */
export function TagPicker({ faceIds, onClose }: { faceIds: number[]; onClose: () => void }) {
  const tags = useStore((s) => s.tags)
  const faceTags = useStore((s) => s.faceTags)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, onClose)

  const coverage = (tagId: number) => faceIds.filter((id) => faceTags.get(id)?.includes(tagId)).length
  const q = query.trim().toLowerCase()
  const list = useMemo(
    () => [...tags].filter((t) => !q || t.name.toLowerCase().includes(q)).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')),
    [tags, q]
  )
  const exact = tags.some((t) => t.name.toLowerCase() === q)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await fn(); await useStore.getState().refreshTags() } catch (e) { setError(String(e)) } finally { setBusy(false) }
  }
  const toggle = (tagId: number) => run(() => invokeSafe(COMMANDS.set_face_tag, { faceIds, tagId, tagged: coverage(tagId) < faceIds.length }))
  const create = () => run(async () => {
    const name = query.trim()
    if (!name) return
    const tagId = await invokeSafe<number>(COMMANDS.add_tag, { name })
    await invokeSafe(COMMANDS.set_face_tag, { faceIds, tagId, tagged: true })
    setQuery('')
  })

  return (
    <div className="tagp-backdrop" onClick={onClose}>
      <div ref={ref} className="tagp" role="dialog" aria-modal="true" aria-label="Tags das fontes selecionadas" onClick={(e) => e.stopPropagation()}>
        <div className="tagp__head">
          <strong>Tags</strong>
          <span className="muted">{faceIds.length} {faceIds.length === 1 ? 'estilo' : 'estilos'}</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="lib-icon" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </div>
        <input className="tagp__search" autoFocus value={query} placeholder="Buscar ou criar tag…" aria-label="Buscar ou criar tag"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (list.length && (exact || !q)) toggle(list[0].id)
            else create()
          }} />
        <div className="tagp__list" role="listbox" aria-multiselectable="true" aria-label="Tags">
          {q && !exact && (
            <button type="button" className="tagp__item" disabled={busy} onClick={create}>
              <Plus size={14} aria-hidden="true" /> Criar “{query.trim()}”
            </button>
          )}
          {list.map((t) => {
            const n = coverage(t.id)
            const state = n === 0 ? 'off' : n === faceIds.length ? 'on' : 'some'
            return (
              <button key={t.id} type="button" role="option" aria-selected={state === 'on'} className="tagp__item" data-state={state} disabled={busy} onClick={() => toggle(t.id)}>
                <span className="tagp__check" aria-hidden="true">{state === 'on' ? <Check size={12} /> : state === 'some' ? <Minus size={12} /> : null}</span>
                <span className="tag-dot" style={{ ['--tag-color' as string]: t.color ?? undefined }} aria-hidden="true" />
                <span className="tagp__name">{t.name}</span>
                {t.auto && <span className="tagp__auto" title="Tem marcações automáticas">auto</span>}
                <span className="muted">{t.count.toLocaleString('pt-BR')}</span>
              </button>
            )
          })}
          {!list.length && !q && <p className="muted" style={{ padding: 12 }}>Nenhuma tag ainda. Digite um nome e tecle Enter.</p>}
        </div>
        {error && <p role="alert" style={{ color: 'var(--color-danger)', margin: 0 }}>{error}</p>}
        <div className="tagp__foot"><Button size="sm" variant="primary" onClick={onClose}>Pronto</Button></div>
      </div>
    </div>
  )
}
