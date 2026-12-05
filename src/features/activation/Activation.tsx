import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Plus, RefreshCw, Zap } from 'lucide-react'
import { Button } from '@components/Button'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { EmptyState } from '@components/EmptyState'
import { useStore } from '@lib/store'

interface ActivationEntry {
  face_id: number
  path: string
  family: string
  subfamily: string
  active: boolean
  pinned: boolean
}

export function Activation() {
  const [entries, setEntries] = useState<ActivationEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [imported, setImported] = useState<Set<number>>(new Set())
  // A biblioteca completa fica na tela Biblioteca; aqui só o que está em uso ou foi escolhido agora.
  const visible = entries.filter((entry) => entry.active || entry.pinned || imported.has(entry.face_id))

  const refresh = useCallback(async () => {
    const rows = await invokeSafe<ActivationEntry[]>(COMMANDS.list_activation_entries)
    setEntries(rows)
    useStore.setState({
      activeFaceIds: new Set(rows.filter((row) => row.active).map((row) => row.face_id)),
      pinnedFaceIds: new Set(rows.filter((row) => row.pinned).map((row) => row.face_id)),
    })
  }, [])

  useEffect(() => { refresh().catch((err) => setError(String(err))) }, [refresh])

  async function perform(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await refresh()
    } catch (err) {
      setError(String(err))
      // Mesmo em falhas, representar o estado efetivamente confirmado pelo núcleo.
      await refresh().catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  async function chooseFont() {
    await perform(async () => {
      const path = await invokeSafe<string | null>(COMMANDS.open_file_dialog, {
        filters: [['Fontes desktop', ['ttf', 'otf']]],
      })
      if (!path) return
      const id = await invokeSafe<number>(COMMANDS.import_activation_font, { path })
      setImported((prev) => new Set(prev).add(id))
    })
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <div>
          <h1 className="text-lg font-semibold">Ativação de fontes</h1>
          <p className="text-sm text-muted">
            {entries.filter((entry) => entry.active).length} ativas · {entries.filter((entry) => entry.pinned).length} fixadas
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => perform(refresh)} leftIcon={<RefreshCw size={16} />}>Atualizar</Button>
          <Button disabled={busy} onClick={chooseFont} leftIcon={<Plus size={16} />}>Escolher fonte</Button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-6">
        {error && <p role="alert" className="mb-4 p-3 text-danger">{error}</p>}
        <p className="text-sm text-muted mb-4">
          Escolha um arquivo TTF ou OTF e ative para usar em outros aplicativos. Fixar faz a fonte voltar ativa na próxima abertura do Letra.
        </p>
        {visible.length === 0 && (
          <EmptyState icon={<Zap size={24} />} title="Nenhuma fonte ativa por aqui"
            actions={<Button disabled={busy} onClick={chooseFont} leftIcon={<Plus size={16} />}>Escolher fonte</Button>}>
            Ative um arquivo avulso sem instalar no Windows, ou use a Biblioteca para ativar suas pastas.
          </EmptyState>
        )}
        <div className="flex flex-col gap-3">
          {visible.map((entry) => (
            <div key={entry.face_id} className="flex items-center gap-4 p-4 border border-border rounded-lg bg-bg-elevated">
              <div className="flex-1 min-w-0">
                <p className="font-medium">{entry.family} · {entry.subfamily}</p>
                <p className="text-sm text-muted break-all">{entry.path}</p>
                <p className="text-sm">{entry.active ? 'Ativa na sessão' : 'Desativada'}{entry.pinned ? ' · Fixada para a próxima abertura' : ''}</p>
              </div>
              <Button variant={entry.active ? 'secondary' : 'primary'} disabled={busy}
                aria-label={`${entry.active ? 'Desativar' : 'Ativar'} ${entry.family}`}
                aria-pressed={entry.active}
                onClick={() => perform(() => invokeSafe(entry.active ? COMMANDS.deactivate_face : COMMANDS.activate_face, { faceId: entry.face_id }))}>
                {entry.active ? 'Desativar' : 'Ativar'}
              </Button>
              <Button variant="secondary" disabled={busy}
                aria-label={`${entry.pinned ? 'Desfixar' : 'Fixar'} ${entry.family}`}
                aria-pressed={entry.pinned}
                onClick={() => perform(() => invokeSafe(entry.pinned ? COMMANDS.unpin_face : COMMANDS.pin_face, { faceId: entry.face_id }))}>
                {entry.pinned ? 'Desfixar' : 'Fixar'}
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-6 p-4 border border-border rounded-lg flex gap-3">
          <AlertTriangle size={20} className="text-warning" />
          <p className="text-sm text-muted">
            Photoshop, Illustrator e InDesign podem precisar ser reabertos para atualizar a lista de fontes. Ao fechar o Letra normalmente, as fontes da sessão são desativadas.
          </p>
        </div>
      </div>
    </div>
  )
}
