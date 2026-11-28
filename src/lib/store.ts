import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'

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
  error: string | null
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
  filters: {
    classification: string[]
    variableOnly: boolean
    activeOnly: boolean
    favoritesOnly: boolean
    supportsText: string
    weightRange: [number, number]
    widthRange: [number, number]
    italic: boolean | null
  }
  viewMode: 'list' | 'grid' | 'poster'

  // Activation
  activeFaceIds: Set<number>
  pinnedFaceIds: Set<number>
  activating: Set<number>

  // Collections
  collections: Collection[]
  activeCollectionId: number | null

  // Tags/Favorites
  tags: Tag[]
  favoriteFaceIds: Set<number>

  // Preview
  previewText: string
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
  googleFontsResults: FontFace[]
  fontsourceResults: FontFace[]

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

  setFolders: (folders: Folder[]) => void
  addFolder: (folder: Folder) => void
  removeFolder: (id: number) => void

  setFamilies: (families: FamilyGroup[]) => void
  updateFace: (face: FontFace) => void
  removeFace: (faceId: number) => void

  setSearchQuery: (query: string) => void
  setFilters: (filters: Partial<AppState['filters']>) => void
  clearFilters: () => void

  toggleFaceSelection: (faceId: number, multi?: boolean) => void
  clearSelection: () => void
  selectAllVisible: (faceIds: number[]) => void

  setActiveFaces: (faceIds: number[]) => void
  toggleFaceActivation: (faceId: number) => void
  setActivating: (faceId: number, activating: boolean) => void
  togglePin: (faceId: number) => void

  setCollections: (collections: Collection[]) => void
  addCollection: (collection: Collection) => void
  updateCollection: (id: number, updates: Partial<Collection>) => void
  deleteCollection: (id: number) => void
  setActiveCollection: (id: number | null) => void
  addFaceToCollection: (collectionId: number, faceId: number) => void
  removeFaceFromCollection: (collectionId: number, faceId: number) => void

  setTags: (tags: Tag[]) => void
  toggleFavorite: (faceId: number) => void

  setPreviewText: (text: string) => void
  setPreviewSize: (size: number) => void
  setPreviewLineHeight: (lh: number) => void
  setPreviewTracking: (tracking: number) => void
  setPreviewColors: (bg: string, fg: string) => void
  toggleCompare: (faceId: number) => void
  clearCompare: () => void
  setPosterMode: (faceId: number | null) => void

  setCurrentProject: (project: GlyphProject | null) => void
  updateGlyphEdit: (edit: GlyphEdit) => void
  removeGlyphEdit: (glyphId: string) => void

  setConverting: (converting: boolean) => void
  setConversionProgress: (progress: number) => void

  setGoogleFontsResults: (results: FontFace[]) => void
  setFontsourceResults: (results: FontFace[]) => void

  setDuplicates: (groups: FontFace[][]) => void
  setConflicts: (groups: FontFace[][]) => void
  setCorruptFonts: (fonts: FontFace[]) => void
  setMissingFonts: (fonts: FontFace[]) => void

  reset: () => void
}

const defaultFilters = {
  classification: [] as string[],
  variableOnly: false,
  activeOnly: false,
  favoritesOnly: false,
  supportsText: '',
  weightRange: [100, 900] as [number, number],
  widthRange: [50, 200] as [number, number],
  italic: null as boolean | null,
}

const defaultState: Omit<AppState, keyof AppActions> = {
  theme: 'system',
  sidebarCollapsed: false,
  rightPanelOpen: false,
  rightPanelTab: 'glyphs',
  folders: [],
  families: [],
  selectedFaceIds: [],
  searchQuery: '',
  filters: defaultFilters,
  viewMode: 'list',
  activeFaceIds: new Set(),
  pinnedFaceIds: new Set(),
  activating: new Set(),
  collections: [],
  activeCollectionId: null,
  tags: [],
  favoriteFaceIds: new Set(),
  previewText: 'A rápida raposa marrom salta sobre o cão preguiçoso.',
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
  googleFontsResults: [],
  fontsourceResults: [],
  duplicates: [],
  conflicts: [],
  corruptFonts: [],
  missingFonts: [],
}

type AppActions = Pick<AppState, keyof AppState & {
  setTheme: any; toggleSidebar: any; setRightPanel: any; setViewMode: any;
  setFolders: any; addFolder: any; removeFolder: any;
  setFamilies: any; updateFace: any; removeFace: any;
  setSearchQuery: any; setFilters: any; clearFilters: any;
  toggleFaceSelection: any; clearSelection: any; selectAllVisible: any;
  setActiveFaces: any; toggleFaceActivation: any; setActivating: any; togglePin: any;
  setCollections: any; addCollection: any; updateCollection: any; deleteCollection: any;
  setActiveCollection: any; addFaceToCollection: any; removeFaceFromCollection: any;
  setTags: any; toggleFavorite: any;
  setPreviewText: any; setPreviewSize: any; setPreviewLineHeight: any; setPreviewTracking: any;
  setPreviewColors: any; toggleCompare: any; clearCompare: any; setPosterMode: any;
  setCurrentProject: any; updateGlyphEdit: any; removeGlyphEdit: any;
  setConverting: any; setConversionProgress: any;
  setGoogleFontsResults: any; setFontsourceResults: any;
  setDuplicates: any; setConflicts: any; setCorruptFonts: any; setMissingFonts: any;
  reset: any;
}>

export const useStore = create<AppState>()(
  subscribeWithSelector((set, get) => ({
    ...defaultState,

    setTheme: (theme) => set({ theme }),
    toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
    setRightPanel: (open, tab = 'glyphs') => set({ rightPanelOpen: open, rightPanelTab: tab }),
    setViewMode: (viewMode) => set({ viewMode }),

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

    setActiveFaces: (faceIds) => set({ activeFaceIds: new Set(faceIds) }),
    toggleFaceActivation: (faceId) =>
      set((s) => {
        const next = new Set(s.activeFaceIds)
        if (next.has(faceId)) next.delete(faceId)
        else next.add(faceId)
        return { activeFaceIds: next }
      }),
    setActivating: (faceId, activating) =>
      set((s) => {
        const next = new Set(s.activating)
        if (activating) next.add(faceId)
        else next.delete(faceId)
        return { activating: next }
      }),
    togglePin: (faceId) =>
      set((s) => {
        const next = new Set(s.pinnedFaceIds)
        if (next.has(faceId)) next.delete(faceId)
        else next.add(faceId)
        return { pinnedFaceIds: next }
      }),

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
    toggleFavorite: (faceId) =>
      set((s) => {
        const next = new Set(s.favoriteFaceIds)
        if (next.has(faceId)) next.delete(faceId)
        else next.add(faceId)
        return { favoriteFaceIds: next }
      }),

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
    updateGlyphEdit: (edit) =>
      set((s) => {
        const next = new Map(s.glyphEdits)
        next.set(edit.glyphId, edit)
        return { glyphEdits: next }
      }),
    removeGlyphEdit: (glyphId) =>
      set((s) => {
        const next = new Map(s.glyphEdits)
        next.delete(glyphId)
        return { glyphEdits: next }
      }),

    setConverting: (converting) => set({ converting }),
    setConversionProgress: (conversionProgress) => set({ conversionProgress }),

    setGoogleFontsResults: (googleFontsResults) => set({ googleFontsResults }),
    setFontsourceResults: (fontsourceResults) => set({ fontsourceResults }),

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