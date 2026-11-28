import { useStore } from '@lib/store'
import { Slider, Input } from '@components'
import { Maximize2, Minimize2, Palette, Type } from 'lucide-react'
import { clsx } from 'clsx'

export function Preview() {
  const {
    previewText,
    setPreviewText,
    previewSize,
    setPreviewSize,
    previewLineHeight,
    setPreviewLineHeight,
    previewTracking,
    setPreviewTracking,
    previewBgColor,
    previewFgColor,
    setPreviewColors,
    compareFaceIds,
    toggleCompare,
    clearCompare,
    posterFaceId,
    setPosterMode,
    families,
    activeFaceIds,
  } = useStore()

  const activeFamilies = families.filter((f) => f.faces.some((face) => activeFaceIds.has(face.id)))

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-border bg-bg-elevated/50">
        <div className="flex-1 min-w-[200px]">
          <Input
            value={previewText}
            onChange={(e) => setPreviewText(e.target.value)}
            placeholder="Texto de prévia…"
            leftIcon={<Type size={18} />}
            className="max-w-md"
          />
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted w-16">Tamanho</span>
            <Slider
              value={previewSize}
              onChange={(e) => setPreviewSize(Number(e.target.value))}
              min={8}
              max={300}
              step={1}
              showValue
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-sm text-muted w-20">Entrelinha</span>
            <Slider
              value={previewLineHeight}
              onChange={(e) => setPreviewLineHeight(Number(e.target.value))}
              min={0.5}
              max={3}
              step={0.1}
              showValue
              valueLabel={(v) => v.toFixed(1)}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-sm text-muted w-20">Tracking</span>
            <Slider
              value={previewTracking}
              onChange={(e) => setPreviewTracking(Number(e.target.value))}
              min={-200}
              max={200}
              step={10}
              showValue
              valueLabel={(v) => `${v}`}
            />
          </div>

          <div className="flex items-center gap-2">
            <Palette size={18} className="text-muted" />
            <input
              type="color"
              value={previewBgColor || '#faf9f7'}
              onChange={(e) => setPreviewColors(e.target.value, previewFgColor)}
              className="w-8 h-8 rounded border border-border cursor-pointer"
              aria-label="Cor de fundo"
              title="Cor de fundo"
            />
            <input
              type="color"
              value={previewFgColor || '#1a1816'}
              onChange={(e) => setPreviewColors(previewBgColor, e.target.value)}
              className="w-8 h-8 rounded border border-border cursor-pointer"
              aria-label="Cor do texto"
              title="Cor do texto"
            />
          </div>

          {compareFaceIds.length > 0 && (
            <button
              onClick={clearCompare}
              className="px-3 py-1.5 text-sm text-danger hover:text-danger-hover transition-fast"
            >
              Limpar comparação ({compareFaceIds.length})
            </button>
          )}
        </div>
      </div>

      {/* Área de Prévia */}
      <div className="flex-1 overflow-auto p-6" style={{ backgroundColor: previewBgColor || 'transparent', color: previewFgColor || 'inherit' }}>
        {posterFaceId ? (
          <PosterView faceId={posterFaceId} onExit={() => setPosterMode(null)} />
        ) : compareFaceIds.length > 0 ? (
          <CompareView faceIds={compareFaceIds} />
        ) : (
          <StandardView families={activeFamilies} />
        )}
      </div>
    </div>
  )
}

function StandardView({ families }: { families: ReturnType<typeof useStore.getState>['families'] }) {
  const { previewText, previewSize, previewLineHeight, previewTracking } = useStore()

  if (families.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center text-muted">
        <Type size={48} className="mb-4 opacity-30" />
        <p className="text-lg">Nenhuma fonte ativa</p>
        <p className="text-sm mt-1">Ative fontes na biblioteca para ver a prévia</p>
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      {families.flatMap((family) =>
        family.faces
          .filter((face) => face.id) // placeholder for active check
          .map((face) => (
            <div key={face.id} className="space-y-2">
              <div className="flex items-baseline gap-3">
                <span className="font-medium text-fg">{family.family}</span>
                <span className="text-sm text-muted">{face.subfamily}</span>
              </div>
              <div
                className="prose prose-neutral max-w-none"
                style={{
                  fontFamily: `"${family.family}", sans-serif`,
                  fontSize: `${previewSize}px`,
                  lineHeight: previewLineHeight,
                  letterSpacing: `${previewTracking / 1000}em`,
                  fontWeight: face.weight,
                  fontStyle: face.italic ? 'italic' : 'normal',
                  fontStretch: `${face.width}%`,
                }}
              >
                <p>{previewText || 'A rápida raposa marrom salta sobre o cão preguiçoso.'}</p>
              </div>
            </div>
          ))
      )}
    </div>
  )
}

function CompareView({ faceIds }: { faceIds: number[] }) {
  const { previewText, previewSize, previewLineHeight, previewTracking } = useStore()
  const { families } = useStore()

  const faces = faceIds
    .map((id) => families.flatMap((f) => f.faces).find((face) => face.id === id))
    .filter(Boolean) as any[]

  return (
    <div className="max-w-5xl mx-auto">
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {faces.map((face) => (
          <div key={face.id} className="space-y-2 p-4 bg-bg-elevated/50 rounded-lg border border-border">
            <div className="flex items-baseline gap-2">
              <span className="font-medium text-fg truncate">{face.family}</span>
              <span className="text-sm text-muted">{face.subfamily}</span>
            </div>
            <div
              style={{
                fontFamily: `"${face.family}", sans-serif`,
                fontSize: `${previewSize}px`,
                lineHeight: previewLineHeight,
                letterSpacing: `${previewTracking / 1000}em`,
                fontWeight: face.weight,
                fontStyle: face.italic ? 'italic' : 'normal',
                fontStretch: `${face.width}%`,
              }}
            >
              {previewText}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function PosterView({ faceId, onExit }: { faceId: number; onExit: () => void }) {
  const { previewText, previewSize, previewLineHeight, previewTracking } = useStore()
  const { families } = useStore()

  const face = families.flatMap((f) => f.faces).find((f) => f.id === faceId)

  if (!face) return null

  return (
    <div className="flex-1 flex flex-col">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-2xl font-semibold">{face.family}</h2>
          <p className="text-muted">{face.subfamily}</p>
        </div>
        <button onClick={onExit} className="p-2 rounded-lg hover:bg-bg-hover transition-fast" aria-label="Sair do modo pôster">
          <Minimize2 size={20} />
        </button>
      </div>
      <div className="flex-1 flex items-center justify-center p-8">
        <div
          style={{
            fontFamily: `"${face.family}", sans-serif`,
            fontSize: 'clamp(48px, 8vw, 200px)',
            lineHeight: previewLineHeight,
            letterSpacing: `${previewTracking / 1000}em`,
            fontWeight: face.weight,
            fontStyle: face.italic ? 'italic' : 'normal',
            fontStretch: `${face.width}%`,
            textAlign: 'center',
            maxWidth: '90%',
          }}
        >
          {previewText}
        </div>
      </div>
    </div>
  )
}