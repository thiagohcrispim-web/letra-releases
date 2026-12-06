import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'
import { Button } from '@components/Button'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import { checkForUpdate, installUpdate, type UpdateInfo } from './updates'

/** Verifica atualização em silêncio 10 s depois de abrir e mostra um aviso discreto. */
export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [percent, setPercent] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Sem rede ou sem versão publicada: falha em silêncio, o usuário pode procurar em Ajustes.
    // Com "Atualizar automaticamente" ligado, procura logo ao abrir e já instala (reinicia sozinho).
    let t = 0
    invokeSafe<Record<string, string>>(COMMANDS.get_settings).catch(() => ({} as Record<string, string>)).then((settings) => {
      const auto = settings.auto_update === 'true'
      t = window.setTimeout(() => {
        checkForUpdate().then((found) => {
          setInfo(found)
          if (found && auto) {
            setBusy(true)
            installUpdate().catch((e) => { setBusy(false); setError(String(e)) })
          }
        }).catch(() => {})
      }, auto ? 3_000 : 10_000)
    })
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    if (!busy) return
    const off = createEventListener<{ received: number; total?: number | null }>('update-progress', (e) => {
      const { received, total } = e.payload
      if (total) setPercent(Math.round((received / total) * 100))
    })
    return () => { off.then((f) => f()) }
  }, [busy])

  if (!info) return null
  const install = () => {
    setBusy(true); setError(null)
    installUpdate().catch((e) => { setBusy(false); setError(String(e)) })
  }

  return (
    <div className="update-toast" role="status">
      <Download size={16} aria-hidden="true" />
      <span>
        {busy ? `Baixando a versão ${info.version}${percent !== null ? ` (${percent}%)` : '…'}` : `Letra ${info.version} disponível`}
        {error && <span className="update-toast__error"> · {error}</span>}
      </span>
      {!busy && <Button size="sm" variant="primary" onClick={install}>Atualizar e reiniciar</Button>}
      {!busy && <Button size="sm" variant="ghost" aria-label="Dispensar aviso de atualização" onClick={() => setInfo(null)}><X size={14} /></Button>}
    </div>
  )
}
