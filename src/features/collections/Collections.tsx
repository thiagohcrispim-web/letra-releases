import { useStore } from '@lib/store'
import { Plus, FolderPlus, Trash2, Edit2, Gripple } from 'lucide-react'
import { Button, Chip, Input } from '@components'
import { clsx } from 'clsx'

export function Collections() {
  const {
    collections,
    addCollection,
    updateCollection,
    deleteCollection,
    activeCollectionId,
    setActiveCollection,
    addFaceToCollection,
    removeFaceFromCollection,
    families,
    selectedFaceIds,
  } = useStore()

  const [newCollectionName, setNewCollectionName] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')

  const handleCreate = () => {
    if (!newCollectionName.trim()) return
    addCollection({
      id: Date.now(),
      name: newCollectionName.trim(),
      color: '#e87d1a',
      icon: null,
      sortOrder: collections.length,
      createdAt: new Date().toISOString(),
      faceIds: selectedFaceIds,
    })
    setNewCollectionName('')
  }

  const handleDelete = (id: number) => {
    if (window.confirm('Excluir esta coleção? As fontes não serão afetadas.')) {
      deleteCollection(id)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Coleções</h1>
        <div className="flex-1 max-w-xs flex gap-2">
          <Input
            value={newCollectionName}
            onChange={(e) => setNewCollectionName(e.target.value)}
            placeholder="Nome da nova coleção"
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />
          <Button variant="primary" size="sm" onClick={handleCreate}>
            <Plus size={16} /> Criar
          </Button>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar de coleções */}
        <aside className="w-72 border-r border-border bg-bg-elevated/50 overflow-y-auto p-3">
          <div className="space-y-1">
            {collections.map((collection) => {
              const isActive = activeCollectionId === collection.id
              const faceCount = collection.faceIds.length
              return (
                <button
                  key={collection.id}
                  onClick={() => setActiveCollection(collection.id)}
                  className={clsx(
                    'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-fast',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    isActive ? 'bg-accent-muted text-accent' : 'text-fg hover:bg-bg-hover'
                  )}
                  aria-pressed={isActive}
                >
                  <span
                    className="w-3 h-3 rounded-full flex-shrink-0"
                    style={{ backgroundColor: collection.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate flex-1">{collection.name}</span>
                  <span className="text-xs text-muted">{faceCount}</span>
                </button>
              )
            })}
          </div>

          {collections.length === 0 && (
            <div className="text-center py-8 text-sm text-muted">
              <FolderPlus size={32} className="mx-auto mb-2 opacity-30" />
              <p>Nenhuma coleção ainda</p>
              <p className="text-xs mt-1">Crie uma acima ou arraste fontes</p>
            </div>
          )}
        </aside>

        {/* Área da coleção ativa */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeCollectionId ? (
            <CollectionDetail collectionId={activeCollectionId} />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-muted">
              <Gripple size={48} className="mb-4 opacity-30" />
              <h3 className="text-lg font-medium mb-1">Selecione uma coleção</h3>
              <p className="text-sm">Ou crie uma nova acima</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CollectionDetail({ collectionId }: { collectionId: number }) {
  const { collections, updateCollection, deleteCollection, removeFaceFromCollection, families } = useStore()
  const collection = collections.find((c) => c.id === collectionId)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(collection?.name || '')

  if (!collection) return null

  const faces = collection.faceIds
    .map((id) => families.flatMap((f) => f.faces).find((face) => face.id === id))
    .filter(Boolean) as any[]

  const handleSave = () => {
    if (name.trim()) {
      updateCollection(collectionId, { name: name.trim() })
      setEditing(false)
    }
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {editing ? (
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSave()}
              onBlur={handleSave}
              autoFocus
              className="w-64"
            />
          ) : (
            <h2 className="text-xl font-semibold" onDoubleClick={() => setEditing(true)}>{collection.name}</h2>
          )}
          <span className="text-sm text-muted">{faces.length} fontes</span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setEditing(!editing)}>
            {editing ? 'Salvar' : 'Editar'}
          </Button>
          <Button variant="danger" size="sm" onClick={() => deleteCollection(collectionId)}>
            <Trash2 size={16} /> Excluir
          </Button>
        </div>
      </div>

      {faces.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-border rounded-lg">
          <p className="text-muted mb-2">Esta coleção está vazia</p>
          <p className="text-sm">Arraste fontes da biblioteca para cá</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {faces.map((face) => (
            <div key={face.id} className="flex items-center gap-3 p-3 bg-bg-elevated border border-border rounded-lg">
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{face.family}</p>
                <p className="text-sm text-muted truncate">{face.subfamily}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => removeFaceFromCollection(collectionId, face.id)} aria-label="Remover da coleção">
                <Trash2 size={16} />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

import { useState } from 'react'