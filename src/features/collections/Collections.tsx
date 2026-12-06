import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Trash2, Sparkles } from 'lucide-react'
import { Button } from '@components'
import { useStore, type Collection } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'
import { EmptyState } from '@components/EmptyState'
import { Layers } from 'lucide-react'
import { TagManager } from './TagManager'
import '../pages.css'

/** Gerencia coleções (renomear, cor, ativar, excluir) e coleções inteligentes. */
export function Collections() {
  const collections = useStore((s) => s.collections)
  const smartCollections = useStore((s) => s.smartCollections)
  const activeFaceIds = useStore((s) => s.activeFaceIds)
  const selectedFaceIds = useStore((s) => s.selectedFaceIds)
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const refresh = () => useStore.getState().refreshCollections()

  const create = async () => {
    if (!name.trim()) return
    const id = await invokeSafe<number>(COMMANDS.create_collection, { name: name.trim(), color: '#e87d1a', icon: null })
    // A seleção atual da Biblioteca entra direto na coleção nova.
    await Promise.all(selectedFaceIds.map((faceId) => invokeSafe(COMMANDS.add_face_to_collection, { collectionId: id, faceId })))
    setName('')
    await refresh()
  }

  const update = (c: Collection, patch: { name?: string; color?: string }) =>
    invokeSafe(COMMANDS.update_collection, { id: c.id, name: patch.name ?? null, color: patch.color ?? null, icon: null })
      .then(refresh).catch(console.error)

  const remove = async (c: Collection) => {
    if (!(await ask(`Excluir a coleção "${c.name}"? As fontes continuam na biblioteca.`, 'Excluir'))) return
    if (useStore.getState().activeCollectionId === c.id) useStore.getState().showCollection(null)
    await invokeSafe(COMMANDS.delete_collection, { id: c.id })
    await refresh()
  }

  const setActive = async (c: Collection, active: boolean) => {
    await invokeSafe(active ? COMMANDS.activate_collection : COMMANDS.deactivate_collection, { collectionId: c.id })
      .catch((err) => useStore.setState({ activationError: String(err) }))
    useStore.getState().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces))
    if (active) useStore.getState().checkAdobe()
  }

  const removeSmart = async (id: number, smartName: string) => {
    if (!(await ask(`Excluir a coleção inteligente "${smartName}"?`, 'Excluir'))) return
    if (useStore.getState().activeSmartCollectionId === id) useStore.getState().applySmartCollection(null)
    await invokeSafe(COMMANDS.delete_smart_collection, { id })
    await refresh()
  }

  return (
    <div className="page">
      <div className="page__head"><h1>Coleções</h1></div>
      <div className="page__body">
        <div className="page__inner">
          <section className="card">
            <h2>Nova coleção</h2>
            <div className="row">
              <input className="coll-row__name" style={{ borderColor: 'var(--color-border)' }} value={name}
                placeholder="Nome da coleção" aria-label="Nome da nova coleção"
                onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create().catch(console.error)} />
              <Button variant="primary" size="sm" onClick={() => create().catch(console.error)}><Plus size={16} /> Criar</Button>
            </div>
            {selectedFaceIds.length > 0 && <p className="muted">{selectedFaceIds.length} estilos selecionados entram na coleção nova.</p>}
            <p className="muted">Dica: arraste fontes da Biblioteca para uma coleção na barra lateral.</p>
          </section>

          <section className="card">
            <h2>Suas coleções</h2>
            {collections.length === 0 && (
              <EmptyState icon={<Layers size={24} />} title="Nenhuma coleção ainda">
                Agrupe fontes por cliente ou projeto e ative todas de uma vez. Dê um nome acima e clique em Criar.
              </EmptyState>
            )}
            {collections.map((c) => {
              const allActive = c.faceIds.length > 0 && c.faceIds.every((id) => activeFaceIds.has(id))
              return (
                <div key={c.id} className="coll-row">
                  <input type="color" value={c.color} aria-label={`Cor de ${c.name}`} onChange={(e) => update(c, { color: e.target.value })} />
                  <input className="coll-row__name" defaultValue={c.name} aria-label="Nome da coleção"
                    onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) update(c, { name: v }) }}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                  <span className="muted">{c.faceIds.length} estilos</span>
                  <Button variant="ghost" size="sm" onClick={() => { useStore.getState().showCollection(c.id); navigate('/') }}>Ver</Button>
                  <button type="button" className="act-switch" role="switch" aria-checked={allActive} disabled={c.faceIds.length === 0}
                    aria-label={allActive ? `Desativar ${c.name}` : `Ativar ${c.name}`} onClick={() => setActive(c, !allActive)} />
                  <Button variant="ghost" size="sm" aria-label={`Excluir ${c.name}`} onClick={() => remove(c).catch(console.error)}><Trash2 size={16} /></Button>
                </div>
              )
            })}
          </section>

          <section className="card">
            <h2>Coleções inteligentes</h2>
            <p className="muted">Busca + filtros salvos. Atualizam sozinhas quando fontes novas chegam. Crie pela barra de filtros da Biblioteca.</p>
            {smartCollections.map((c) => (
              <div key={c.id} className="coll-row">
                <Sparkles size={16} style={{ color: c.color }} aria-hidden="true" />
                <span className="coll-row__name">{c.name}{c.rules.query ? ` — “${c.rules.query}”` : ''}</span>
                <Button variant="ghost" size="sm" onClick={() => { useStore.getState().applySmartCollection(c.id); navigate('/') }}>Ver</Button>
                <Button variant="ghost" size="sm" aria-label={`Excluir ${c.name}`} onClick={() => removeSmart(c.id, c.name).catch(console.error)}><Trash2 size={16} /></Button>
              </div>
            ))}
          </section>
          <TagManager />
        </div>
      </div>
    </div>
  )
}
