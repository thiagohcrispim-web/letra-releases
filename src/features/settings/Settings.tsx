import { useEffect, useState } from 'react'
import { Moon, Sun, Monitor, RefreshCw } from 'lucide-react'
import { checkForUpdate, installUpdate, type UpdateInfo } from '../../app/updates'
import { ONBOARDING_KEY } from '../../app/FirstRun/FirstRun'
import { Button, Toggle } from '@components'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { AutoTags } from './AutoTags'
import { SyncSettings } from './SyncSettings'
import { DisplaySettings, FolderSettings, PreviewTextsSettings } from './LibrarySettings'
import '../pages.css'

const THEMES = [
  { value: 'system', label: 'Sistema', icon: Monitor },
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
] as const

/** Ajustes: tema, ativação e bandeja, exibição, textos de prévia, pastas, tags, sync e atualizações. */
export function Settings() {
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [autostart, setAutostart] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateInfo | null | undefined>(undefined)
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)

  useEffect(() => {
    invokeSafe<Record<string, string>>(COMMANDS.get_settings).then(setSettings).catch((e) => setError(String(e)))
    invokeSafe<boolean>(COMMANDS.get_autostart).then(setAutostart).catch(() => {})
    invokeSafe<string>(COMMANDS.get_version).then(setVersion).catch(() => {})
  }, [])

  const flag = (key: string, fallback = true) => (settings[key] ?? String(fallback)) !== 'false'
  const setFlag = (key: string, value: boolean) => {
    setSettings((s) => ({ ...s, [key]: String(value) }))
    invokeSafe(COMMANDS.set_setting, { key, value: String(value) }).catch((e) => setError(String(e)))
  }
  const toggleAutostart = (value: boolean) => {
    setAutostart(value)
    invokeSafe(COMMANDS.set_autostart, { enabled: value }).catch((e) => { setAutostart(!value); setError(String(e)) })
  }

  const check = () => {
    setChecking(true); setError(null)
    checkForUpdate().then(setUpdate).catch((e) => setError(`Não foi possível procurar atualizações: ${e}`)).finally(() => setChecking(false))
  }
  const install = () => {
    setInstalling(true)
    installUpdate().catch((e) => { setInstalling(false); setError(String(e)) })
  }
  const replayOnboarding = () => {
    invokeSafe(COMMANDS.set_setting, { key: ONBOARDING_KEY, value: 'false' }).then(() => window.location.reload()).catch((e) => setError(String(e)))
  }

  return (
    <div className="page">
      <div className="page__head"><h1>Ajustes</h1></div>
      <div className="page__body">
        <div className="page__inner">
          {error && <p className="muted" role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}

          <section className="card">
            <h2>Aparência</h2>
            <div className="row">
              {THEMES.map(({ value, label, icon: Icon }) => (
                <Button key={value} size="sm" variant={theme === value ? 'primary' : 'outline'} aria-pressed={theme === value}
                  onClick={() => setTheme(value)}>
                  <Icon size={16} /> {label}
                </Button>
              ))}
            </div>
          </section>

          <section className="card">
            <h2>Ativação e bandeja</h2>
            <Toggle label="Iniciar com o Windows" checked={autostart} onChange={toggleAutostart}
              description="Abre junto com o Windows e reativa as fontes fixadas" />
            <Toggle label="Iniciar escondido" checked={flag('start_hidden')} onChange={(v) => setFlag('start_hidden', v)} disabled={!autostart}
              description="Ao abrir com o Windows, fica só na bandeja até você clicar no ícone" />
            <Toggle label="Fechar para a bandeja" checked={flag('close_to_tray')} onChange={(v) => setFlag('close_to_tray', v)}
              description="O X esconde a janela; as fontes ativas continuam ativas. Use Sair na bandeja para encerrar." />
            <Toggle label="Avisar quando apps da Adobe estiverem abertos" checked={flag('show_adobe_warning')}
              onChange={(v) => setFlag('show_adobe_warning', v)}
              description="Photoshop e InDesign só enxergam fontes novas depois de reabrir" />
            <p className="muted">Ao sair do Letra, as fontes ativas são desativadas. As fixadas voltam sozinhas na próxima abertura.</p>
          </section>

          <DisplaySettings />

          <PreviewTextsSettings />

          <FolderSettings />

          <AutoTags />

          <SyncSettings />

          <section className="card">
            <h2>Atualizações e sobre</h2>
            <p className="muted">Letra {version && `${version} `}— gerenciador de fontes para Windows. Funciona offline e nunca altera seus arquivos de fonte.</p>
            <Toggle label="Atualizar automaticamente" checked={flag('auto_update', false)} onChange={(v) => setFlag('auto_update', v)}
              description="Ao abrir, baixa a versão nova, confere a assinatura e reinicia o Letra sozinho" />
            <div className="row">
              <Button size="sm" variant="outline" leftIcon={<RefreshCw size={14} />} loading={checking} onClick={check}>Procurar atualizações</Button>
              {update && <Button size="sm" variant="primary" loading={installing} onClick={install}>Instalar {update.version} e reiniciar</Button>}
              <Button size="sm" variant="ghost" onClick={replayOnboarding}>Ver a apresentação de novo</Button>
            </div>
            {update === null && <p className="muted" role="status">Você já está na versão mais recente.</p>}
            {update && update.notes && <p className="muted" role="status">{update.notes}</p>}
          </section>
        </div>
      </div>
    </div>
  )
}
