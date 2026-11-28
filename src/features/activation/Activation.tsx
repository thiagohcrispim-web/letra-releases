import { useStore } from '@lib/store'
import { Zap, Pin, PinOff, RefreshCw, AlertTriangle, CheckCircle } from 'lucide-react'
import { clsx } from 'clsx'

export function Activation() {
  const {
    activeFaceIds,
    pinnedFaceIds,
    families,
    toggleFaceActivation,
    togglePin,
  } = useStore()

  const activeFaces = families.flatMap((f) => f.faces).filter((face) => activeFaceIds.has(face.id))
  const pinnedFaces = families.flatMap((f) => f.faces).filter((face) => pinnedFaceIds.has(face.id))

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Ativação de Fontes</h1>
        <div className="flex items-center gap-3 text-sm text-muted">
          <span className="flex items-center gap-1">
            <Zap size={16} className="text-accent" />
            {activeFaceIds.size} ativas na sessão
          </span>
          <span className="flex items-center gap-1">
            <Pin size={16} className="text-accent" />
            {pinnedFaceIds.size} fixadas
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {activeFaces.length === 0 && pinnedFaces.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="max-w-4xl mx-auto space-y-8">
            {activeFaces.length > 0 && (
              <Section title="Fontes Ativas na Sessão" count={activeFaces.length} icon={<Zap size={18} className="text-accent" />}>
                <FaceGrid faces={activeFaces} showPin={true} />
              </Section>
            )}

            {pinnedFaces.length > 0 && (
              <Section title="Fontes Fixadas (Iniciam com o Letra)" count={pinnedFaces.length} icon={<Pin size={18} className="text-accent" />}>
                <FaceGrid faces={pinnedFaces} showPin={false} isPinned />
              </Section>
            )}

            <AdobeNotice />
          </div>
        )}
      </div>
    </div>
  )
}

function Section({ title, count, icon, children }: { title: string; count: number; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="font-medium text-fg">{title}</h2>
          <span className="px-2 py-0.5 text-xs bg-accent-muted text-accent rounded-full">{count}</span>
        </div>
      </div>
      {children}
    </section>
  )
}

function FaceGrid({ faces, showPin, isPinned }: { faces: any[]; showPin?: boolean; isPinned?: boolean }) {
  const { toggleFaceActivation, togglePin, pinnedFaceIds, activeFaceIds } = useStore()

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {faces.map((face) => (
        <FaceCard
          key={face.id}
          face={face}
          isActive={activeFaceIds.has(face.id)}
          isPinned={pinnedFaceIds.has(face.id)}
          showPin={showPin}
          onToggleActive={() => toggleFaceActivation(face.id)}
          onTogglePin={() => togglePin(face.id)}
        />
      ))}
    </div>
  )
}

function FaceCard({ face, isActive, isPinned, showPin, onToggleActive, onTogglePin }: any) {
  return (
    <div className="flex items-center gap-3 p-3 bg-bg-elevated border border-border rounded-lg hover:border-border-strong transition-fast">
      <div className="w-10 h-10 flex items-center justify-center bg-bg rounded-lg border border-border font-medium text-fg">
        {face.family.charAt(0)}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-medium truncate">{face.family}</p>
        <p className="text-sm text-muted truncate">{face.subfamily}</p>
      </div>
      <div className="flex items-center gap-1">
        <button
          onClick={onToggleActive}
          className={clsx(
            'p-1.5 rounded transition-fast',
            isActive ? 'bg-accent-muted text-accent' : 'text-muted hover:text-fg hover:bg-bg-hover'
          )}
          aria-label={isActive ? 'Desativar' : 'Ativar'}
          aria-pressed={isActive}
        >
          <Zap size={16} />
        </button>
        {showPin && (
          <button
            onClick={onTogglePin}
            className={clsx(
              'p-1.5 rounded transition-fast',
              isPinned ? 'bg-accent-muted text-accent' : 'text-muted hover:text-fg hover:bg-bg-hover'
            )}
            aria-label={isPinned ? 'Desfixar' : 'Fixar (ativar ao iniciar)'}
            aria-pressed={isPinned}
          >
            {isPinned ? <Pin size={16} /> : <PinOff size={16} />}
          </button>
        )}
      </div>
    </div>
  )
}

function EmptyState() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center text-muted">
      <Zap size={48} className="mb-4 opacity-30" />
      <h3 className="text-lg font-medium mb-1">Nenhuma fonte ativa</h3>
      <p className="text-sm mb-4">Ative fontes na biblioteca para vê-las aqui</p>
      <p className="text-xs opacity-60">Fontes fixadas permanecem ativas ao reiniciar o Letra</p>
    </div>
  )
}

function AdobeNotice() {
  return (
    <div className="mt-8 p-4 bg-warning-muted border border-warning/30 rounded-lg">
      <div className="flex items-start gap-3">
        <AlertTriangle size={20} className="text-warning flex-shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-warning mb-1">Apps da Adobe</p>
          <p className="text-sm text-muted">
            Photoshop, Illustrator e InDesign podem precisar ser reiniciados
            para reconhecer fontes ativadas por sessão.
          </p>
        </div>
      </div>
    </div>
  )
}