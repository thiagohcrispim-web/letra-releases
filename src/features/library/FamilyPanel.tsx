import { useCallback, useRef, useState } from 'react'
import { Pin, Star, X, FolderOpen, Columns, Eye, Grid, MoreHorizontal, PenTool, RefreshCw } from 'lucide-react'
import { useFocusTrap } from '@lib/useFocusTrap'
import { effectivePreviewText } from '@lib/phrases'
import { useLoadedFamily } from '@features/preview/useFontDetails'
import { useNavigate } from 'react-router-dom'
import { useStore, type FontFace } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { PreviewText } from './PreviewText'
import { WindowsBadge } from './WindowsBadge'
import { representativeFace, licenseCategory } from './filtering'
import { TagEditor } from './TagEditor'
import '../pages.css'
import './library.css'

const CLASS_LABEL: Record<string, string> = { serif: 'Serif', sans: 'Sans', script: 'Script', display: 'Display', mono: 'Mono' }

type PanelTab = 'preview' | 'glyphs' | 'info'
const GLYPH_SAMPLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÁÃÂÇÉÊÍÓÕÔÚàãçéõ&?!@#%$€£.,;:()"\''

/** Painel à direita: prévia, glifos e ficha da família; ações embaixo. A lista não sai do lugar. */
export function FamilyPanel() {
  const familyName = useStore((s) => s.panelFamily)
  const family = useStore((s) => s.families.find((f) => f.family === s.panelFamily))
  const previewText = useStore((s) => s.previewText)
  const dailyPhrase = useStore((s) => s.dailyPhrase)
  const activeFaceIds = useStore((s) => s.activeFaceIds)
  const pinnedFaceIds = useStore((s) => s.pinnedFaceIds)
  const favoriteFaceIds = useStore((s) => s.favoriteFaceIds)
  const activating = useStore((s) => s.activating)
  const navigate = useNavigate()
  const [tab, setTab] = useState<PanelTab>('preview')
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeMenu = useCallback(() => setMenu(false), [])
  useFocusTrap(menuRef, menu, closeMenu)
  const { setPanelFamily, toggleFaceActivation, togglePin, setFavorites, setFacesActive } = useStore.getState()

  if (!familyName || !family) {
    return <p style={{ padding: 'var(--space-4)', color: 'var(--color-fg-muted)', fontSize: 'var(--text-sm)' }}>Clique no nome de uma família para ver os detalhes.</p>
  }

  const rep = representativeFace(family)
  const ids = family.faces.map((f) => f.id)
  const allActive = ids.every((id) => activeFaceIds.has(id))
  const isFavorite = ids.some((id) => favoriteFaceIds.has(id))
  const allPinned = ids.every((id) => pinnedFaceIds.has(id))
  const busy = ids.some((id) => activating.has(id))
  const system = family.faces.every((f) => f.system)
  const text = effectivePreviewText(previewText, dailyPhrase)
  const classLabel = rep.classification ? CLASS_LABEL[rep.classification] ?? rep.classification : null

  const pinAll = async () => {
    for (const face of family.faces) if (pinnedFaceIds.has(face.id) === allPinned) await togglePin(face.id)
  }
  const go = (path: string, before?: () => void) => { before?.(); setMenu(false); navigate(path) }

  return (
    <div className="fam-panel">
      <div className="fam-panel__head">
        <div className="fam-panel__title">
          <h2>{family.family}</h2>
          <span>{[classLabel, family.formats.join(', ')].filter(Boolean).join(' · ')} · {family.faceCount} {family.faceCount === 1 ? 'estilo' : 'estilos'}</span>
        </div>
        <button type="button" className="lib-icon" aria-pressed={isFavorite} aria-label={isFavorite ? 'Remover dos favoritos' : 'Favoritar família'}
          onClick={() => setFavorites(ids, !isFavorite).catch(console.error)}>
          <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
        </button>
        <button type="button" className="lib-icon" aria-label="Fechar painel" onClick={() => setPanelFamily(null)}><X size={16} /></button>
      </div>

      <div className="fam-panel__hero"><PreviewText faceId={rep.id} text="Aa Gg" size={64} /></div>

      <div className="fam-tabs" role="tablist" aria-label="Detalhes da família">
        {([['preview', 'Prévia'], ['glyphs', 'Glifos'], ['info', 'Ficha']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      <div className="fam-panel__body" role="tabpanel">
        {tab === 'preview' && (
          <>
            <PreviewText faceId={rep.id} text={text} size={28} editable />
            <section className="fam-panel__section" aria-label="Estilos">
              <h3>{family.faceCount} {family.faceCount === 1 ? 'estilo' : 'estilos'}</h3>
              {family.faces.map((face) => (
                <FaceRow key={face.id} face={face} text={text}
                  active={activeFaceIds.has(face.id)} pinned={pinnedFaceIds.has(face.id)} busy={activating.has(face.id)}
                  onToggle={() => toggleFaceActivation(face.id)} onPin={() => togglePin(face.id)} />
              ))}
            </section>
            <button type="button" className="fam-link" onClick={() => go('/preview')}><Eye size={14} /> Testar com OpenType e eixos</button>
          </>
        )}

        {tab === 'glyphs' && (
          <>
            <GlyphSample faceId={rep.id} />
            <button type="button" className="fam-link" onClick={() => go('/preview?tab=glyphs')}><Grid size={14} /> Mapa completo de glifos ({rep.glyphCount.toLocaleString('pt-BR')})</button>
          </>
        )}

        {tab === 'info' && (
          <>
            <dl className="fam-info">
              {([
                ['Classificação', classLabel ?? '—'],
                ['Designer', rep.designer || '—'],
                ['Foundry', rep.foundry || '—'],
                ['Versão', rep.version || '—'],
                ['Licença', ({ free: 'Livre comercial', personal: 'Uso pessoal', check: 'Verificar licença' } as const)[licenseCategory(rep)]],
                ['Texto da licença', rep.license || '—'],
                ['Formatos', family.formats.join(', ')],
                ['Variável', family.hasVariable ? 'Sim' : 'Não'],
                ['Acentos PT-BR', rep.scripts.includes('pt-BR') ? 'Sim' : 'Não'],
                ['Glifos', rep.glyphCount.toLocaleString('pt-BR')],
                ['Origem', rep.system ? 'Windows' : rep.source || 'Local'],
                ['Arquivo', rep.filePath],
              ] as const).map(([label, value]) => (
                <div key={label} style={{ display: 'contents' }}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <section className="fam-panel__section" aria-label="Tags">
              <h3>Tags</h3>
              <TagEditor faceIds={ids} />
            </section>
            <button type="button" className="fam-link" onClick={() => invokeSafe(COMMANDS.show_face_in_folder, { faceId: rep.id }).catch(console.error)}>
              <FolderOpen size={14} /> Mostrar na pasta
            </button>
          </>
        )}
      </div>

      <div className="fam-panel__foot">
        {system ? (
          <p className="fam-panel__system"><WindowsBadge /> Já instalada no Windows</p>
        ) : (
          <>
            <button type="button" className="fam-btn fam-btn--primary" disabled={busy} onClick={() => setFacesActive(ids, !allActive)}>
              {allActive ? 'Desativar família' : 'Ativar família'}
            </button>
            <button type="button" className="fam-btn" aria-pressed={allPinned} title="Fixar: volta ativa ao abrir o Letra" onClick={() => pinAll().catch(console.error)}>
              <Pin size={14} fill={allPinned ? 'currentColor' : 'none'} /> {allPinned ? 'Fixada' : 'Fixar'}
            </button>
          </>
        )}
        <div className="fam-more">
          <button type="button" className="fam-btn fam-btn--icon" aria-label="Mais ações" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <MoreHorizontal size={16} />
          </button>
          {menu && (
            <div ref={menuRef} className="lib-menu fam-more__menu" role="menu" aria-label="Mais ações da família">
              <button type="button" role="menuitem" onClick={() => go('/preview?tab=compare', () => useStore.getState().toggleCompare(rep.id))}><Columns size={14} /> Comparar</button>
              <button type="button" role="menuitem" onClick={() => go('/studio')}><PenTool size={14} /> Abrir no Studio</button>
              <button type="button" role="menuitem" onClick={() => { useStore.setState({ converterFaceIds: ids, converterOpen: true }); setMenu(false) }}><RefreshCw size={14} /> Converter…</button>
              <button type="button" role="menuitem" onClick={() => { setMenu(false); invokeSafe(COMMANDS.show_face_in_folder, { faceId: rep.id }).catch(console.error) }}><FolderOpen size={14} /> Mostrar na pasta</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** Amostra de caracteres desenhada na própria fonte. */
function GlyphSample({ faceId }: { faceId: number }) {
  const family = useLoadedFamily(faceId)
  return (
    <div className="fam-glyphs" style={{ fontFamily: family ? `"${family}"` : undefined, opacity: family ? 1 : 0 }} aria-label="Amostra de glifos">
      {Array.from(GLYPH_SAMPLE).map((ch, i) => <span key={i}>{ch}</span>)}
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
        {face.system ? <WindowsBadge /> : <button type="button" className="act-switch" role="switch" aria-checked={active} disabled={busy}
          aria-label={active ? `Desativar ${face.fullName}` : `Ativar ${face.fullName}`} onClick={onToggle} />}
      </div>
      <div className="fam-face__preview">
        <PreviewText faceId={face.id} text={text} size={22} />
      </div>
    </div>
  )
}
