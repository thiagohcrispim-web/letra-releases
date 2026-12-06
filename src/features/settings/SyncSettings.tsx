import { useCallback, useEffect, useState } from 'react'
import { Cloud, FolderOpen, RefreshCw } from 'lucide-react'
import { Button, Input, Toggle } from '@components'
import { invokeSafe, COMMANDS, createEventListener } from '@lib/tauri'

interface Report { at: number; sent: number; received: number; pending: number; devices: string[]; error: string | null }
interface Status { enabled: boolean; folder: string | null; device: string; last: Report | null }

const when = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const n = (v: number, um: string, varios: string) => `${v.toLocaleString('pt-BR')} ${v === 1 ? um : varios}`

/** Fase 12: coleções, tags e favoritos iguais em casa e na agência, por uma pasta do Google Drive. */
export function SyncSettings() {
  const [status, setStatus] = useState<Status | null>(null)
  const [device, setDevice] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(() => invokeSafe<Status>(COMMANDS.sync_status).then((s) => { setStatus(s); setDevice(s.device) }), [])
  useEffect(() => {
    load().catch((e) => setMessage(String(e)))
    let off: (() => void) | undefined
    createEventListener<Report>('sync-changed', (e) => setStatus((s) => (s ? { ...s, last: e.payload } : s))).then((fn) => { off = fn }).catch(console.error)
    return () => off?.()
  }, [load])

  const configure = async (patch: { enabled?: boolean; folder?: string }) => {
    if (!status) return
    setMessage(null)
    try {
      await invokeSafe(COMMANDS.sync_configure, { enabled: patch.enabled ?? status.enabled, folder: patch.folder ?? status.folder, device: device.trim() || status.device })
      await load()
    } catch (e) { setMessage(String(e)) }
  }
  const pick = async () => {
    const folder = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
    if (folder) await configure({ folder })
  }
  const now = async () => {
    setBusy(true); setMessage(null)
    try { await invokeSafe(COMMANDS.sync_now) } catch (e) { setMessage(String(e)) } finally { setBusy(false) }
  }

  if (!status) return null
  const last = status.last
  return (
    <section className="card">
      <h2>Sincronizar entre PCs</h2>
      <p className="muted">
        Coleções, tags e favoritos iguais em casa e na agência, por uma pasta do Google Drive (ou qualquer pasta compartilhada).
        As fontes não são copiadas: cada PC usa as que já tem, reconhecidas pelo conteúdo do arquivo.
      </p>
      <div className="row">
        <Button size="sm" variant="outline" leftIcon={<FolderOpen size={14} />} onClick={() => { pick().catch(console.error) }}>
          {status.folder ? 'Trocar pasta' : 'Escolher pasta'}
        </Button>
        <span className="muted">{status.folder ?? 'Nenhuma pasta escolhida'}</span>
      </div>
      <Input label="Nome deste PC" hint="Aparece no arquivo da pasta (ex.: casa, agencia)" value={device} maxLength={40}
        onChange={(e) => setDevice(e.target.value)}
        onBlur={() => { if (device.trim() && device.trim() !== status.device) configure({}).catch(console.error) }} />
      <Toggle label="Sincronizar" checked={status.enabled} disabled={!status.folder} onChange={(v) => { configure({ enabled: v }).catch(console.error) }}
        description="Envia as mudanças daqui e aplica as dos outros PCs, sozinho, poucos segundos depois." />
      {status.enabled && (
        <div className="row">
          <Button size="sm" variant="ghost" leftIcon={<RefreshCw size={14} />} loading={busy} onClick={() => { now().catch(console.error) }}>Sincronizar agora</Button>
          {last && !last.error && (
            <span className="muted" role="status">
              <Cloud size={13} aria-hidden="true" /> {when(last.at)} · {last.devices.length ? `com ${last.devices.join(', ')}` : 'nenhum outro PC ainda'}
              {' · '}{n(last.sent, 'mudança enviada', 'mudanças enviadas')} · {n(last.received, 'recebida', 'recebidas')}
              {last.pending > 0 && ` · ${n(last.pending, 'fonte que este PC não tem', 'fontes que este PC não tem')} (entram quando aparecerem)`}
            </span>
          )}
          {last?.error && <span role="alert" style={{ color: 'var(--color-danger)' }}>{last.error}</span>}
        </div>
      )}
      {message && <p className="muted" role="alert">{message}</p>}
      <p className="muted">Ativações, pastas e projetos do Studio continuam separados em cada PC.</p>
    </section>
  )
}
