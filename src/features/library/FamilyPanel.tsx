import { Pin, Star, X, FolderOpen, Columns, Eye } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useStore, type FontFace } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { PreviewText } from './PreviewText'
import { representativeFace, licenseCategory } from './filtering'
import { TagEditor } from './TagEditor'
import '../pages.css'
import './library.css'

const CLASS_LABEL: Record<string, string> = { serif: 'Serif', sans: 'Sans', script: 'Script', display: 'Display', mono: 'Mono' }

/** Painel à direita: estilos da família, ativação por face, ficha. A lista não sai do lugar. */
export function FamilyPanel() {
  const familyName = useStore((s) => s.panelFamily)
  const family = useStore((s) => s.families.find((f) => f.family === s.panelFamily))
  const previewText = useStore((s) => s.previewText)
  const activeFaceIds = useStore((s) => s.activeFaceIds)
  const pinnedFaceIds = useStore((s) => s.pinnedFaceIds)
  const favoriteFaceIds = useStore((s) => s.favoriteFaceIds)
  const activating = useStore((s) => s.activating)
  const compareFaceIds = useStore((s) => s.compareFaceIds)
  const navigate = useNavigate()
  const { setPanelFamily, toggleFaceActivation, togglePin, setFavorites, setFacesActive, toggleCompare } = useStore.getState()

  if (!familyName || !family) {
    return <p style={{ padding: 'var(--space-4)', color: 'var(--color-fg-muted)', fontSize: 'var(--text-sm)' }}>Clique numa família para ver os detalhes.</p>
  }

  const rep = representativeFace(family)
  const ids = family.faces.map((f) => f.id)
  const allActive = ids.every((id) => activeFaceIds.has(id))
  const isFavorite = ids.some((id) => favoriteFaceIds.has(id))
  const busy = ids.some((id) => activating.has(id))

  return (
    <div className="fam-panel">
      <div className="fam-panel__head">
        <h2>{family.family}</h2>
        <button type="button" className="lib-icon" aria-pressed={isFavorite} aria-label={isFavorite ? 'Remover dos favoritos' : 'Favoritar família'}
          onClick={() => setFavorites(ids, !isFavorite).catch(console.error)}>
          <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
        </button>
        <button type="button" className="act-switch" role="switch" aria-checked={allActive} disabled={busy}
          data-partial={!allActive && ids.some((id) => activeFaceIds.has(id))}
          aria-label={allActive ? 'Desativar família' : 'Ativar família'}
          onClick={() => setFacesActive(ids, !allActive)} />
        <button type="button" className="lib-icon" aria-label="Fechar painel" onClick={() => setPanelFamily(null)}><X size={16} /></button>
      </div>
      <div className="fam-panel__body">
        <PreviewText faceId={rep.id} text={previewText || rep.family} size={40} wrap />
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="lib-icon" style={{ width: 'auto', padding: '0 8px', gap: 6, display: 'inline-flex', alignItems: 'center' }}
            onClick={() => navigate('/preview')}><Eye size={14} /> Testar</button>
          <button type="button" className="lib-icon" aria-pressed={compareFaceIds.includes(rep.id)}
            style={{ width: 'auto', padding: '0 8px', gap: 6, display: 'inline-flex', alignItems: 'center' }}
            title="Comparar lado a lado (até 6)" onClick={() => toggleCompare(rep.id)}>
            <Columns size={14} /> {compareFaceIds.includes(rep.id) ? 'Na comparação' : 'Comparar'}
          </button>
        </div>

        <section className="fam-panel__section" aria-label="Estilos">
          <h3>{family.faceCount} {family.faceCount === 1 ? 'estilo' : 'estilos'}</h3>
          {family.faces.map((face) => (
            <FaceRow key={face.id} face={face} text={previewText || face.fullName}
              active={activeFaceIds.has(face.id)} pinned={pinnedFaceIds.has(face.id)} busy={activating.has(face.id)}
              onToggle={() => toggleFaceActivation(face.id)} onPin={() => togglePin(face.id)} />
          ))}
        </section>

        <section className="fam-panel__section" aria-label="Tags">
          <h3>Tags</h3>
          <TagEditor faceIds={ids} />
        </section>

        <section className="fam-panel__section" aria-label="Ficha da fonte">
          <h3>Ficha</h3>
          <dl className="fam-info">
            {([
              ['Classificação', rep.classification ? CLASS_LABEL[rep.classification] ?? rep.classification : '—'],
              ['Designer', rep.designer || '—'],
              ['Foundry', rep.foundry || '—'],
              ['Versão', rep.version || '—'],
              ['Licença', ({ free: 'Livre comercial', personal: 'Uso pessoal', check: 'Verificar licença' } as const)[licenseCategory(rep)]],
              ['Texto da licença', rep.license || '—'],
              ['Formatos', family.formats.join(', ')],
              ['Variável', family.hasVariable ? 'Sim' : 'Não'],
              ['Acentos PT-BR', rep.scripts.includes('pt-BR') ? 'Sim' : 'Não'],
              ['Glifos', rep.glyphCount.toLocaleString('pt-BR')],
              ['Origem', rep.source || 'Local'],
              ['Arquivo', rep.filePath],
            ] as const).map(([label, value]) => (
              <div key={label} style={{ display: 'contents' }}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <button type="button" className="lib-icon" style={{ width: 'auto', padding: '0 8px', marginTop: 8, gap: 6, display: 'inline-flex', alignItems: 'center' }}
            onClick={() => invokeSafe(COMMANDS.show_face_in_folder, { faceId: rep.id }).catch(console.error)}>
            <FolderOpen size={14} /> Mostrar na pasta
          </button>
        </section>
      </div>
    </div>
  )
}

interface FaceRowProps {
  face: FontFace
  text: string
  active: boolean
  pinned: boolean
  busy: boolean
  onToggle: () => void
  onPin: () => void
}

function FaceRow({ face, text, active, pinned, busy, onToggle, onPin }: FaceRowProps) {
  return (
    <div className="fam-face">
      <div className="fam-face__top">
        <span title={face.fullName}>{face.subfamily}</span>
        <span className="lib-badge" style={{ flex: 'none' }}>{face.weight}</span>
        <button type="button" className="lib-icon" aria-pressed={pinned} disabled={busy}
          aria-label={pinned ? `Desafixar ${face.fullName}` : `Fixar ${face.fullName}`} title="Fixar: volta ativa ao abrir o Letra"
          onClick={onPin}>
          <Pin size={14} fill={pinned ? 'currentColor' : 'none'} />
        </button>
        <button type="button" className="act-switch" role="switch" aria-checked={active} disabled={busy}
          aria-label={active ? `Desativar ${face.fullName}` : `Ativar ${face.fullName}`} onClick={onToggle} />
      </div>
      <div className="fam-face__preview">
        <PreviewText faceId={face.id} text={text} size={22} />
      </div>
    </div>
  )
}
