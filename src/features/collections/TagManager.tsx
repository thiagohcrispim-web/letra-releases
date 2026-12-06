import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'

/** Renomear (juntando se o nome já existir), mudar a cor e apagar tags. */
export function TagManager() {
  const tags = useStore((s) => s.tags)
  const [error, setError] = useState<string | null>(null)
  const run = (fn: () => Promise<unknown>) => fn().then(() => useStore.getState().refreshTags()).catch((e) => setError(String(e)))

  return (
    <section className="card">
      <h2>Tags ({tags.length})</h2>
      {error && <p role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}
      {tags.length === 0 && <p className="muted">Nenhuma tag ainda. Na Biblioteca, selecione fontes e tecle T.</p>}
      <div className="tagm-list">
        {[...tags].sort((a, b) => b.count - a.count).map((t) => (
          <div key={t.id} className="coll-row">
            <input type="color" value={t.color ?? '#a8a39e'} aria-label={`Cor da tag ${t.name}`}
              onChange={(e) => run(() => invokeSafe(COMMANDS.set_tag_color, { tagId: t.id, color: e.target.value }))} />
            <input className="coll-row__name" defaultValue={t.name} aria-label="Nome da tag"
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== t.name) run(() => invokeSafe(COMMANDS.rename_tag, { tagId: t.id, name: v })) }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            {t.auto && <span className="tagp__auto" title="Tem marcações automáticas">auto</span>}
            <span className="muted">{t.count.toLocaleString('pt-BR')} estilos</span>
            <button type="button" className="lib-icon" aria-label={`Apagar a tag ${t.name}`}
              onClick={async () => { if (await ask(`Apagar a tag “${t.name}”? As fontes não são afetadas.`, 'Apagar')) run(() => invokeSafe(COMMANDS.remove_tag, { tagId: t.id })) }}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
