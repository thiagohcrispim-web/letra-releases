import { useCallback, useRef, useState } from 'react'
import { FolderPlus, Zap, AlertTriangle, Check } from 'lucide-react'
import { Button } from '@components/Button'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useFocusTrap } from '@lib/useFocusTrap'
import './onboarding.css'

/** Chave salva nas configurações quando o usuário conclui ou pula a apresentação. */
export const ONBOARDING_KEY = 'onboarding_done'

interface Props { onClose: () => void }

/** Apresentação da primeira abertura: pastas, ativar sem instalar e o aviso da Adobe. */
export function Onboarding({ onClose }: Props) {
  const [step, setStep] = useState(0)
  const [added, setAdded] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  const finish = useCallback(() => {
    invokeSafe(COMMANDS.set_setting, { key: ONBOARDING_KEY, value: 'true' }).catch(console.error)
    onClose()
  }, [onClose])
  useFocusTrap(ref, true, finish)

  const addFolder = async () => {
    setError(null)
    try {
      const path = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
      if (!path) return
      await invokeSafe(COMMANDS.add_folder, { path, watch: true })
      setAdded((a) => [...a, path])
    } catch (e) { setError(String(e)) }
  }

  const steps = [
    {
      icon: <FolderPlus size={28} />,
      title: 'Onde estão suas fontes?',
      body: (
        <>
          <p>Escolha as pastas com seus arquivos .ttf, .otf e afins. O Letra só lê esses arquivos: nunca move, renomeia ou apaga nada.</p>
          <p className="ob-hint">Lugares comuns: Documentos\Fontes, uma pasta da agência no servidor, Downloads.</p>
          {added.length > 0 && (
            <ul className="ob-list">{added.map((p) => <li key={p}><Check size={14} aria-hidden="true" /> {p}</li>)}</ul>
          )}
          <Button variant={added.length ? 'outline' : 'primary'} leftIcon={<FolderPlus size={16} />} onClick={addFolder}>
            {added.length ? 'Adicionar outra pasta' : 'Adicionar pasta'}
          </Button>
          {error && <p className="ob-error" role="alert">{error}</p>}
        </>
      ),
    },
    {
      icon: <Zap size={28} />,
      title: 'Ativar sem instalar',
      body: (
        <>
          <p>Use o botão de cada fonte para ativá-la. Ela aparece na hora nos seus programas e some quando você desativa, sem passar pela pasta do Windows.</p>
          <p className="ob-hint">Fixe as fontes que você usa sempre: elas voltam ativas quando o Letra abre.</p>
        </>
      ),
    },
    {
      icon: <AlertTriangle size={28} />,
      title: 'Photoshop e InDesign',
      body: (
        <>
          <p>Alguns programas da Adobe só enxergam fontes novas depois de reabertos. O Letra avisa quando um deles estiver aberto.</p>
          <p className="ob-hint">Atalhos: Ctrl+K abre os comandos, Ctrl+F busca na biblioteca, Ctrl+Shift+F busca também online.</p>
        </>
      ),
    },
  ]
  const current = steps[step]
  const last = step === steps.length - 1

  return (
    <div className="ob-backdrop">
      <div ref={ref} className="ob" role="dialog" aria-modal="true" aria-labelledby="ob-title" tabIndex={-1}>
        <div className="ob-icon" aria-hidden="true">{current.icon}</div>
        <p className="ob-step">Passo {step + 1} de {steps.length}</p>
        <h2 id="ob-title">{current.title}</h2>
        <div className="ob-body">{current.body}</div>
        <div className="ob-actions">
          <Button variant="ghost" onClick={finish}>Pular</Button>
          <div className="ob-dots" aria-hidden="true">
            {steps.map((_, i) => <span key={i} className={i === step ? 'is-on' : ''} />)}
          </div>
          {step > 0 && <Button variant="outline" onClick={() => setStep(step - 1)}>Voltar</Button>}
          <Button variant="primary" onClick={() => (last ? finish() : setStep(step + 1))}>{last ? 'Começar' : 'Próximo'}</Button>
        </div>
      </div>
    </div>
  )
}
