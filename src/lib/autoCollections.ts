import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useStore } from '@lib/store'

/** Item da prévia das tags automáticas (vem do núcleo). */
export interface AutoTagItem { name: string; count: number; origin: 'pasta' | 'conteúdo' }

/** Marca, nas configurações, que as tags e coleções automáticas já foram criadas uma vez. */
export const AUTO_COLLECTIONS_KEY = 'auto_collections_done'

/** Faces que têm a tag, na ordem em que aparecem no mapa. */
export function facesWithTag(faceTags: Map<number, number[]>, tagId: number): number[] {
  const out: number[] = []
  for (const [faceId, tags] of faceTags) if (tags.includes(tagId)) out.push(faceId)
  return out
}

const low = (s: string) => s.toLocaleLowerCase('pt-BR')

/** Só as pastas numeradas viram coleção; as tags de conteúdo ficam só como tags. Não repete coleção existente. */
export function collectionNames(items: AutoTagItem[], existing: string[]): string[] {
  const has = new Set(existing.map(low))
  return items.filter((i) => i.origin === 'pasta' && !has.has(low(i.name))).map((i) => i.name)
}

/** Aplica as tags e cria (ou completa) uma coleção para cada nome. */
export async function createAutoCollections(tagNames: string[], collectionNamesToCreate: string[], onStep?: (msg: string) => void) {
  onStep?.('Marcando as fontes…')
  await invokeSafe(COMMANDS.apply_auto_tags, { names: tagNames })
  await useStore.getState().refreshTags()
  const { tags, faceTags, collections } = useStore.getState()
  for (const [i, name] of collectionNamesToCreate.entries()) {
    onStep?.(`Criando ${i + 1} de ${collectionNamesToCreate.length}: ${name}`)
    const tag = tags.find((t) => t.name === name)
    if (!tag) continue
    const found = collections.find((c) => low(c.name) === low(name))
    const id = found?.id ?? await invokeSafe<number>(COMMANDS.create_collection, { name, color: '#4a4a4a', icon: null })
    await invokeSafe(COMMANDS.add_faces_to_collection, { collectionId: id, faceIds: facesWithTag(faceTags, tag.id) })
  }
  await useStore.getState().refreshCollections()
}

let running = false
/**
 * Na primeira leitura da biblioteca (e uma vez para quem já usa): aplica todas as tags automáticas
 * e cria as coleções das pastas numeradas. Roda uma vez só; depois a pessoa edita ou apaga à vontade.
 */
export async function runFirstAutoCollections() {
  const { families, indexing } = useStore.getState()
  if (running || indexing?.running || families.length === 0) return
  running = true
  try {
    const settings = await invokeSafe<Record<string, string>>(COMMANDS.get_settings)
    if (settings[AUTO_COLLECTIONS_KEY] === 'true') return
    const items = await invokeSafe<AutoTagItem[]>(COMMANDS.auto_tag_preview)
    const names = collectionNames(items, useStore.getState().collections.map((c) => c.name))
    if (items.length) await createAutoCollections(items.map((i) => i.name), names)
    await invokeSafe(COMMANDS.set_setting, { key: AUTO_COLLECTIONS_KEY, value: 'true' })
  } catch (e) {
    console.error('Coleções automáticas:', e)
  } finally {
    running = false
  }
}
