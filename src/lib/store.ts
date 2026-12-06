import { create } from 'zustand'
import { nextDailyPhrase } from './phrases'
import { subscribeWithSelector } from 'zustand/middleware'
import { invokeSafe, COMMANDS } from './tauri'

export interface Folder {
  id: number
  path: string
  addedAt: string
  watch: boolean
}

export interface FontFace {
  id: number
  fileId: number
  faceIndex: number
  family: string
  subfamily: string
  fullName: string
  postscriptName: string
  weight: number
  width: number
  italic: boolean
  classification: string | null
  isVariable: boolean
  glyphCount: number
  designer: string | null
  foundry: string | null
  version: string | null
  license: string | null
  embeddingFlags: number | null
  scripts: string[]
  axes: Record<string, { min: number; max: number; default: number }>
  features: Record<string, boolean>
  filePath: string
  fileSize: number
  fileMtime: number
  fileHash: string
  format: string
  status: 'ok' | 'corrupt' | 'duplicate' | 'missing'
  active: boolean
  error: string | null
  source?: string | null
  licenseHint?: string | null
  /** Fonte de uma pasta do Windows: já instalada, aparece sem o botão de ativar. */
  system?: boolean
}

export interface FamilyGroup {
  family: string
  faces: FontFace[]
  faceCount: number
  formats: string[]
  hasVariable: boolean
  activeCount: number
  favoriteCount: number
}

export interface Collection {
  id: number
  name: string
  color: string
  icon: string | null
  sortOrder: number
  createdAt: string
  faceIds: number[]
}

export interface Tag {
  id: number
  name: string
  /** Cor em hex ou null (cor padrão). */
  color: string | null
  /** Quantas faces têm a tag. */
  count: number
  /** Alguma marcação veio das tags automáticas. */
  auto: boolean
}

export type GroupBy = 'none' | 'classification' | 'format' | 'folder' | 'tag' | 'foundry'
export type SortBy = 'name' | 'recent' | 'styles' | 'foundry'
export type GlyphMode = 'filled' | 'all' | 'glyphs'

export interface LibraryFilters {
  classification: string[]
  variableOnly: boolean
  activeOnly: boolean
  favoritesOnly: boolean
  ptBrOnly: boolean
  /** Só fontes livres para uso comercial (Google/Fontsource, OFL/Apache, ou selo do DaFont). */
  commercialOnly: boolean
  supportsText: string
  weightRange: [number, number]
  widthRange: [number, number]
  italic: boolean | null
  /** Formatos aceitos (OTF, TTF…); vazio = todos. */
  formats: string[]
  /** Tags exigidas (todas); vazio = sem filtro. */
  tagIds: number[]
  /** Só fontes dentro desta pasta (caminho). */
  folder: string | null
}

/** Coleção inteligente: busca + filtros salvos, avaliados ao vivo. */
export interface SmartCollection {
  id: number
  name: string
  color: string
  rules: { query: string; filters: LibraryFilters }
}

export interface IndexingStatus {
  running: boolean
  total_files: number
  processed_files: number
  /** Últimas famílias lidas (até 12), mostradas na primeira abertura. */
  recent_families?: string[]
}

export interface GlyphProject {
  id: number
  sourceFaceId: number
  newFamilyName: string
  createdAt: string
  updatedAt: string
}

export interface GlyphEdit {
  projectId: number
  glyphId: string
  unicode: number
  pathData: string
  advanceWidth: number
  lsb: number
  editedAt: string
}

interface AppState {
  // UI
  theme: 'light' | 'dark' | 'system'
  sidebarCollapsed: boolean
  rightPanelOpen: boolean
  rightPanelTab: 'glyphs' | 'opentype' | 'info' | 'studio'

  // Library
  folders: Folder[]
  families: FamilyGroup[]
  selectedFaceIds: number[]
  searchQuery: string
  filters: LibraryFilters
  /** Famílias selecionadas na lista (seleção múltipla). */
  selectedFamilies: string[]
  /** Família aberta no painel lateral. */
  panelFamily: string | null
  /** Coleção inteligente aplicada como filtro na Biblioteca. */
  activeSmartCollectionId: number | null
  smartCollections: SmartCollection[]
  /** face_id -> ids das tags */
  faceTags: Map<number, number[]>
  indexing: IndexingStatus | null
  /** Apps Adobe abertos na última ativação (dica de reabrir). */
  adobeHint: string[] | null
  viewMode: 'list' | 'grid' | 'poster'
  groupBy: GroupBy
  sortBy: SortBy
  /** Grupos recolhidos na Biblioteca (chave do grupo). */
  collapsedGroups: string[]
  /** Textos de prévia salvos pelo usuário. */
  customPreviewTexts: string[]
  /** Velocidade da roda do mouse na lista (Ajustes). */
  scrollSpeed: 'slow' | 'normal' | 'fast'
  /** Filtro "suporta meu texto": faces com todos os caracteres da prévia (null = desligado). */
  supportsTextIds: Set<number> | null
  /** Faces enviadas para o Conversor (clique direito → Converter para…). */
  converterFaceIds: number[]
  /** Conversor aberto como folha sobre a biblioteca. */
  converterOpen: boolean
  /** Avisos de saúde por caminho de arquivo (selos na lista). */
  healthIssues: Record<string, 'duplicate' | 'conflict' | 'corrupt' | 'missing'>

  // Activation
  activeFaceIds: Set<number>
  pinnedFaceIds: Set<number>
  activating: Set<number>
  activationError: string | null

  // Collections
  collections: Collection[]
  activeCollectionId: number | null

  // Tags/Favorites
  tags: Tag[]
  favoriteFaceIds: Set<number>

  // Preview
  /** Texto digitado pelo usuário; vazio = frase do dia. */
  previewText: string
  /** Frase sorteada nesta abertura (muda a cada abertura). */
  dailyPhrase: string
  /** Lateral: seção Coleções aberta (recolhe a Biblioteca). */
  collectionsExpanded: boolean
  /** Barra de filtros aberta pelo ícone da busca. */
  filtersOpen: boolean
  previewSize: number
  previewLineHeight: number
  previewTracking: number
  previewBgColor: string
  previewFgColor: string
  compareFaceIds: number[]
  posterFaceId: number | null

  // Studio
  currentProject: GlyphProject | null
  glyphEdits: Map<string, GlyphEdit>

  // Converter
  converting: boolean
  conversionProgress: number

  // Online


  // Health
  duplicates: FontFace[][]
  conflicts: FontFace[][]
  corruptFonts: FontFace[]
  missingFonts: FontFace[]

  // Actions
  setTheme: (theme: 'light' | 'dark' | 'system') => void
  toggleSidebar: () => void
  setRightPanel: (open: boolean, tab?: AppState['rightPanelTab']) => void
  setViewMode: (mode: AppState['viewMode']) => void
  setGroupBy: (groupBy: GroupBy) => void
  setSortBy: (sortBy: SortBy) => void
  toggleGroup: (key: string) => void
  setCustomPreviewTexts: (texts: string[]) => void

  setFolders: (folders: Folder[]) => void
  addFolder: (folder: Folder) => void
  removeFolder: (id: number) => void

  setFamilies: (families: FamilyGroup[]) => void
  updateFace: (face: FontFace) => void
  removeFace: (faceId: number) => void

  setSearchQuery: (query: string) => void
  setFilters: (filters: Partial<AppState['filters']>) => void
  clearFilters: () => void

  /** Clique numa família: simples, Ctrl (alterna) ou Shift (intervalo em `ordered`). */
  selectFamily: (family: string, mode: 'single' | 'toggle' | 'range', ordered: string[]) => void
  setPanelFamily: (family: string | null) => void
  /** Ativa ou desativa várias faces num único pedido ao núcleo. */
  setFacesActive: (faceIds: number[], active: boolean) => Promise<void>
  setFavorites: (faceIds: number[], favorite: boolean) => Promise<void>
  /** Mostra a dica da Adobe se algum app estiver aberto (e o aviso ligado). */
  checkAdobe: () => Promise<void>
  refreshCollections: () => Promise<void>
  refreshTags: () => Promise<void>
  /** Restringe a Biblioteca a uma coleção comum (ou nenhuma). */
  showCollection: (id: number | null) => void
  /** Aplica as regras de uma coleção inteligente na Biblioteca. */
  applySmartCollection: (id: number | null) => void
  toggleFaceSelection: (faceId: number, multi?: boolean) => void
  clearSelection: () => void
  selectAllVisible: (faceIds: number[]) => void

  setActiveFaces: (faceIds: number[]) => void
  toggleFaceActivation: (faceId: number) => Promise<void>
  setActivating: (faceId: number, activating: boolean) => void
  togglePin: (faceId: number) => Promise<void>

  setCollections: (collections: Collection[]) => void
  addCollection: (collection: Collection) => void
  updateCollection: (id: number, updates: Partial<Collection>) => void
  deleteCollection: (id: number) => void
  setActiveCollection: (id: number | null) => void
  addFaceToCollection: (collectionId: number, faceId: number) => void
  removeFaceFromCollection: (collectionId: number, faceId: number) => void

  setTags: (tags: Tag[]) => void
  toggleFavorite: (faceId: number) => Promise<void>

  setPreviewText: (text: string) => void
  setPreviewSize: (size: number) => void
  setPreviewLineHeight: (lh: number) => void
  setPreviewTracking: (tracking: number) => void
  setPreviewColors: (bg: string, fg: string) => void
  toggleCompare: (faceId: number) => void
  clearCompare: () => void
  setPosterMode: (faceId: number | null) => void

  setCurrentProject: (project: GlyphProject | null) => void
  updateGlyphEdit: (edit: GlyphEdit) => Promise<void>
  removeGlyphEdit: (glyphId: string) => void

  setConverting: (converting: boolean) => void
  setConversionProgress: (progress: number) => void


  setDuplicates: (groups: FontFace[][]) => void
  setConflicts: (groups: FontFace[][]) => void
  setCorruptFonts: (fonts: FontFace[]) => void
  setMissingFonts: (fonts: FontFace[]) => void

  reset: () => void
}

const defaultFilters: LibraryFilters = {
  classification: [] as string[],
  variableOnly: false,
  activeOnly: false,
  favoritesOnly: false,
  ptBrOnly: false,
  commercialOnly: false,
  supportsText: '',
  weightRange: [100, 900] as [number, number],
  widthRange: [50, 200] as [number, number],
  italic: null as boolean | null,
  formats: [] as string[],
  tagIds: [] as number[],
  folder: null as string | null,
}

const defaultState: Omit<AppState, keyof AppActions> = {
  theme: 'light', // Começa claro; escuro ou do Windows só se a pessoa escolher.
  sidebarCollapsed: false,
  rightPanelOpen: false,
  rightPanelTab: 'glyphs',
  folders: [],
  families: [],
  selectedFaceIds: [],
  searchQuery: '',
  filters: defaultFilters,
  selectedFamilies: [],
  panelFamily: null,
  activeSmartCollectionId: null,
  smartCollections: [],
  faceTags: new Map(),
  supportsTextIds: null,
  converterFaceIds: [],
  converterOpen: false,
  healthIssues: {},
  indexing: null,
  adobeHint: null,
  viewMode: 'list',
  groupBy: 'none',
  sortBy: 'name',
  collapsedGroups: [],
  customPreviewTexts: [],
  scrollSpeed: 'normal',
  activeFaceIds: new Set(),
  pinnedFaceIds: new Set(),
  activating: new Set(),
  activationError: null,
  collections: [],
  activeCollectionId: null,
  tags: [],
  favoriteFaceIds: new Set(),
  previewText: '',
  dailyPhrase: nextDailyPhrase(),
  collectionsExpanded: false,
  filtersOpen: false,
  previewSize: 48,
  previewLineHeight: 1.5,
  previewTracking: 0,
  previewBgColor: 'transparent',
  previewFgColor: 'currentColor',
  compareFaceIds: [],
  posterFaceId: null,
  currentProject: null,
  glyphEdits: new Map(),
  converting: false,
  conversionProgress: 0,
  duplicates: [],
  conflicts: [],
  corruptFonts: [],
  missingFonts: [],
}

// Use a simpler approach for action types
type AppActionKeys =
  | 'setTheme' | 'toggleSidebar' | 'setRightPanel' | 'setViewMode'
  | 'setFolders' | 'addFolder' | 'removeFolder'
  | 'setGroupBy' | 'setSortBy' | 'toggleGroup' | 'setCustomPreviewTexts'
  | 'setFamilies' | 'updateFace' | 'removeFace'
  | 'setSearchQuery' | 'setFilters' | 'clearFilters'
  | 'selectFamily' | 'setPanelFamily' | 'setFacesActive' | 'setFavorites'
  | 'checkAdobe' | 'refreshCollections' | 'refreshTags' | 'showCollection' | 'applySmartCollection'
  | 'toggleFaceSelection' | 'clearSelection' | 'selectAllVisible'
  | 'setActiveFaces' | 'toggleFaceActivation' | 'setActivating' | 'togglePin'
  | 'setCollections' | 'addCollection' | 'updateCollection' | 'deleteCollection'
  | 'setActiveCollection' | 'addFaceToCollection' | 'removeFaceFromCollection'
  | 'setTags' | 'toggleFavorite'
  | 'setPreviewText' | 'setPreviewSize' | 'setPreviewLineHeight' | 'setPreviewTracking'
  | 'setPreviewColors' | 'toggleCompare' | 'clearCompare' | 'setPosterMode'
  | 'setCurrentProject' | 'updateGlyphEdit' | 'removeGlyphEdit'
  | 'setConverting' | 'setConversionProgress'
 
  | 'setDuplicates' | 'setConflicts' | 'setCorruptFonts' | 'setMissingFonts'
  | 'reset';

type AppActions = Pick<AppState, AppActionKeys>;

export const useStore = create<AppState>()(
  subscribeWithSelector((set, get) => ({
    ...defaultState,

    setTheme: (theme) => set({ theme }),
    toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
    setRightPanel: (open, tab = 'glyphs') => set({ rightPanelOpen: open, rightPanelTab: tab }),
    setViewMode: (viewMode) => set({ viewMode }),
    setGroupBy: (groupBy) => set({ groupBy, collapsedGroups: [] }),
    setSortBy: (sortBy) => set({ sortBy }),
    toggleGroup: (key) => set((s) => ({
      collapsedGroups: s.collapsedGroups.includes(key) ? s.collapsedGroups.filter((k) => k !== key) : [...s.collapsedGroups, key],
    })),
    setCustomPreviewTexts: (customPreviewTexts) => set({ customPreviewTexts }),

    setFolders: (folders) => set({ folders }),
    addFolder: (folder) => set((s) => ({ folders: [...s.folders, folder] })),
    removeFolder: (id) => set((s) => ({ folders: s.folders.filter((f) => f.id !== id) })),

    setFamilies: (families) => set({ families }),
    updateFace: (face) =>
      set((s) => ({
        families: s.families.map((fam) => ({
          ...fam,
          faces: fam.faces.map((f) => (f.id === face.id ? face : f)),
          activeCount: fam.faces.filter((f) => f.id === face.id ? face.active : f.active).length,
        })),
      })),
    removeFace: (faceId) =>
      set((s) => ({
        families: s.families
          .map((fam) => ({
            ...fam,
            faces: fam.faces.filter((f) => f.id !== faceId),
          }))
          .filter((fam) => fam.faces.length > 0),
      })),

    setSearchQuery: (searchQuery) => set({ searchQuery }),
    setFilters: (filters) => set((s) => ({ filters: { ...s.filters, ...filters } })),
    clearFilters: () => set({ filters: defaultFilters }),

    selectFamily: (family, mode, ordered) =>
      set((s) => {
        if (mode === 'single') return { selectedFamilies: [family] }
        if (mode === 'toggle') {
          return {
            selectedFamilies: s.selectedFamilies.includes(family)
              ? s.selectedFamilies.filter((f) => f !== family)
              : [...s.selectedFamilies, family],
          }
        }
        const anchor = s.selectedFamilies[s.selectedFamilies.length - 1]
        const from = anchor ? ordered.indexOf(anchor) : -1
        const to = ordered.indexOf(family)
        if (from < 0 || to < 0) return { selectedFamilies: [family] }
        const [a, b] = from < to ? [from, to] : [to, from]
        // Mantém a âncora por último para o próximo Shift+clique.
        const range = ordered.slice(a, b + 1).filter((f) => f !== anchor)
        return { selectedFamilies: [...new Set([...s.selectedFamilies, ...range, anchor])] }
      }),
    setPanelFamily: (panelFamily) => set({ panelFamily, rightPanelOpen: panelFamily !== null }),
    setFacesActive: async (faceIds, active) => {
      if (!faceIds.length) return
      get().setActivating(faceIds[0], true)
      set({ activationError: null })
      try {
        await invokeSafe(active ? COMMANDS.activate_family : COMMANDS.deactivate_family, { faceIds })
        if (active) get().checkAdobe()
      } catch (error) {
        set({ activationError: String(error) })
      } finally {
        // Mesmo com falha parcial, mostrar o estado confirmado pelo núcleo.
        get().setActiveFaces(await invokeSafe<number[]>(COMMANDS.get_active_faces).catch(() => [...get().activeFaceIds]))
        get().setActivating(faceIds[0], false)
      }
    },
    setFavorites: async (faceIds, favorite) => {
      if (!faceIds.length) return
      await invokeSafe(COMMANDS.set_favorites, { faceIds, favorite })
      set((s) => {
        const next = new Set(s.favoriteFaceIds)
        faceIds.forEach((id) => (favorite ? next.add(id) : next.delete(id)))
        const families = s.families.map((fam) => ({ ...fam, favoriteCount: fam.faces.filter((f) => next.has(f.id)).length }))
        return { favoriteFaceIds: next, families }
      })
    },
    checkAdobe: async () => {
      const apps = await invokeSafe<string[]>(COMMANDS.adobe_apps_running).catch(() => [])
      if (apps.length) set({ adobeHint: apps })
    },
    refreshCollections: async () => {
      const [collections, smartCollections] = await Promise.all([
        invokeSafe<Collection[]>(COMMANDS.list_collections),
        invokeSafe<SmartCollection[]>(COMMANDS.list_smart_collections),
      ])
      set({ collections, smartCollections })
    },
    refreshTags: async () => {
      const [tags, pairs] = await Promise.all([
        invokeSafe<Tag[]>(COMMANDS.list_tags),
        invokeSafe<Array<[number, number]>>(COMMANDS.list_face_tags),
      ])
      const faceTags = new Map<number, number[]>()
      for (const [faceId, tagId] of pairs) faceTags.set(faceId, [...(faceTags.get(faceId) ?? []), tagId])
      set({ tags, faceTags })
    },
    showCollection: (activeCollectionId) => set({ activeCollectionId, activeSmartCollectionId: null }),
    applySmartCollection: (id) => {
      const smart = get().smartCollections.find((c) => c.id === id)
      if (!smart) { set({ activeSmartCollectionId: null }); return }
      set({
        activeSmartCollectionId: id,
        activeCollectionId: null,
        searchQuery: smart.rules.query ?? '',
        filters: { ...defaultFilters, ...smart.rules.filters },
      })
    },
    toggleFaceSelection: (faceId, multi = false) =>
      set((s) => ({
        selectedFaceIds: multi
          ? s.selectedFaceIds.includes(faceId)
            ? s.selectedFaceIds.filter((id) => id !== faceId)
            : [...s.selectedFaceIds, faceId]
          : s.selectedFaceIds.includes(faceId)
          ? []
          : [faceId],
      })),
    clearSelection: () => set({ selectedFaceIds: [] }),
    selectAllVisible: (faceIds) => set({ selectedFaceIds: faceIds }),

    setActiveFaces: (faceIds) => set((state) => {
      const activeFaceIds = new Set(faceIds)
      return { activeFaceIds, families: state.families.map((family) => ({
        ...family,
        faces: family.faces.map((face) => ({ ...face, active: activeFaceIds.has(face.id) })),
        activeCount: family.faces.filter((face) => activeFaceIds.has(face.id)).length,
      })) }
    }),
    toggleFaceActivation: async (faceId) => {
      if (get().activating.has(faceId)) return
      get().setActivating(faceId, true)
      set({ activationError: null })
      try {
        const activating = !get().activeFaceIds.has(faceId)
        await invokeSafe(activating ? COMMANDS.activate_face : COMMANDS.deactivate_face, { faceId })
        if (activating) get().checkAdobe()
        const ids = await invokeSafe<number[]>(COMMANDS.get_active_faces)
        get().setActiveFaces(ids)
      } catch (error) {
        set({ activationError: String(error) })
      } finally {
        get().setActivating(faceId, false)
      }
    },
    setActivating: (faceId, activating) =>
      set((s) => {
        const next = new Set(s.activating)
        if (activating) next.add(faceId)
        else next.delete(faceId)
        return { activating: next }
      }),
    togglePin: async (faceId) => {
      if (get().activating.has(faceId)) return
      get().setActivating(faceId, true)
      set({ activationError: null })
      try {
        const wasPinned = get().pinnedFaceIds.has(faceId)
        await invokeSafe(wasPinned ? COMMANDS.unpin_face : COMMANDS.pin_face, { faceId })
        set((state) => {
          const pinnedFaceIds = new Set(state.pinnedFaceIds)
          if (wasPinned) pinnedFaceIds.delete(faceId)
          else pinnedFaceIds.add(faceId)
          return { pinnedFaceIds }
        })
      } catch (error) {
        set({ activationError: String(error) })
      } finally {
        get().setActivating(faceId, false)
      }
    },

    setCollections: (collections) => set({ collections }),
    addCollection: (collection) => set((s) => ({ collections: [...s.collections, collection] })),
    updateCollection: (id, updates) =>
      set((s) => ({
        collections: s.collections.map((c) => (c.id === id ? { ...c, ...updates } : c)),
      })),
    deleteCollection: (id) =>
      set((s) => ({
        collections: s.collections.filter((c) => c.id !== id),
        activeCollectionId: s.activeCollectionId === id ? null : s.activeCollectionId,
      })),
    setActiveCollection: (activeCollectionId) => set({ activeCollectionId }),
    addFaceToCollection: (collectionId, faceId) =>
      set((s) => ({
        collections: s.collections.map((c) =>
          c.id === collectionId && !c.faceIds.includes(faceId)
            ? { ...c, faceIds: [...c.faceIds, faceId] }
            : c
        ),
      })),
    removeFaceFromCollection: (collectionId, faceId) =>
      set((s) => ({
        collections: s.collections.map((c) =>
          c.id === collectionId
            ? { ...c, faceIds: c.faceIds.filter((id) => id !== faceId) }
            : c
        ),
      })),

    setTags: (tags) => set({ tags }),
    toggleFavorite: async (faceId) => {
      const favorite = await invokeSafe<boolean>(COMMANDS.toggle_favorite, { faceId })
      set((s) => {
        const next = new Set(s.favoriteFaceIds)
        if (favorite) next.add(faceId)
        else next.delete(faceId)
        return { favoriteFaceIds: next }
      })
    },

    setPreviewText: (previewText) => set({ previewText }),
    setPreviewSize: (previewSize) => set({ previewSize }),
    setPreviewLineHeight: (previewLineHeight) => set({ previewLineHeight }),
    setPreviewTracking: (previewTracking) => set({ previewTracking }),
    setPreviewColors: (previewBgColor, previewFgColor) => set({ previewBgColor, previewFgColor }),
    toggleCompare: (faceId) =>
      set((s) => ({
        compareFaceIds: s.compareFaceIds.includes(faceId)
          ? s.compareFaceIds.filter((id) => id !== faceId)
          : [...s.compareFaceIds, faceId].slice(0, 6),
      })),
    clearCompare: () => set({ compareFaceIds: [] }),
    setPosterMode: (posterFaceId) => set({ posterFaceId }),

    setCurrentProject: (currentProject) => set({ currentProject }),
    updateGlyphEdit: async (edit) => {
      await invokeSafe(COMMANDS.update_glyph_edit, { ...edit })
      set((s) => {
        const next = new Map(s.glyphEdits)
        next.set(edit.glyphId, edit)
        return { glyphEdits: next }
      })
    },
    removeGlyphEdit: (glyphId) =>
      set((s) => {
        const next = new Map(s.glyphEdits)
        next.delete(glyphId)
        return { glyphEdits: next }
      }),

    setConverting: (converting) => set({ converting }),
    setConversionProgress: (conversionProgress) => set({ conversionProgress }),


    setDuplicates: (duplicates) => set({ duplicates }),
    setConflicts: (conflicts) => set({ conflicts }),
    setCorruptFonts: (corruptFonts) => set({ corruptFonts }),
    setMissingFonts: (missingFonts) => set({ missingFonts }),

    reset: () => set(defaultState),
  }))
)

export const useTheme = () => useStore((s) => s.theme)
export const useSidebarCollapsed = () => useStore((s) => s.sidebarCollapsed)
export const useFamilies = () => useStore((s) => s.families)
export const useSelectedFaces = () => useStore((s) => s.selectedFaceIds)
export const useActiveFaces = () => useStore((s) => s.activeFaceIds)
export const usePinnedFaces = () => useStore((s) => s.pinnedFaceIds)
export const useCollections = () => useStore((s) => s.collections)
export const usePreview = () =>
  useStore((s) => ({
    text: s.previewText,
    size: s.previewSize,
    lineHeight: s.previewLineHeight,
    tracking: s.previewTracking,
    bgColor: s.previewBgColor,
    fgColor: s.previewFgColor,
  }))

// Preferências da Biblioteca guardadas entre aberturas (só interface; nada de dados de fontes).
const PREFS_KEY = 'letra.prefs.v1'
const PREF_FIELDS = ['theme', 'previewSize', 'viewMode', 'groupBy', 'sortBy', 'customPreviewTexts', 'scrollSpeed'] as const
type Prefs = Partial<Pick<AppState, typeof PREF_FIELDS[number]>>

try {
  const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Prefs
  const clean: Prefs = {}
  for (const k of PREF_FIELDS) if (saved[k] !== undefined) (clean as Record<string, unknown>)[k] = saved[k]
  useStore.setState(clean)
} catch { /* preferências corrompidas: usa o padrão */ }

let prefsTimer: ReturnType<typeof setTimeout> | undefined
useStore.subscribe((s) => {
  clearTimeout(prefsTimer)
  prefsTimer = setTimeout(() => {
    const out: Prefs = {}
    for (const k of PREF_FIELDS) (out as Record<string, unknown>)[k] = s[k]
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(out)) } catch { /* sem espaço: ignora */ }
  }, 400)
})
