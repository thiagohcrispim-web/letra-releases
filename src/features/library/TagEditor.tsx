import { useState } from 'react'
import { Chip } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'

/** Tags de uma família: clicar alterna a tag em todos os estilos; Enter cria uma nova. */
export function TagEditor({ faceIds }: { faceIds: number[] }) {
  const tags = useStore((s) => s.tags)
  const faceTags = useStore((s) => s.faceTags)
  const [draft, setDraft] = useState('')

  const has = (tagId: number) => faceIds.some((id) => faceTags.get(id)?.includes(tagId))

  const setTag = async (tagId: number, tagged: boolean) => {
    await invokeSafe(COMMANDS.set_face_tag, { faceIds, tagId, tagged })
    await useStore.getState().refreshTags()
  }

  const create = async () => {
    const name = draft.trim()
    if (!name) return
    setDraft('')
    const existing = tags.find((t) => t.name.toLowerCase() === name.toLowerCase())
    const tagId = existing?.id ?? (await invokeSafe<number>(COMMANDS.add_tag, { name }))
    await setTag(tagId, true)
  }

  return (
    <div className="tag-list">
      {tags.map((t) => {
        const on = has(t.id)
        return (
          <Chip key={t.id} size="sm" label={t.name} variant={on ? 'selected' : 'default'} aria-pressed={on}
            onClick={() => setTag(t.id, !on).catch(console.error)} />
        )
      })}
      <input value={draft} placeholder="Nova tag…" aria-label="Nova tag"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') create().catch(console.error) }} />
    </div>
  )
}
