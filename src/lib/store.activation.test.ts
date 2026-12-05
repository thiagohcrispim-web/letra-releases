import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useStore } from './store'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  useStore.setState({ activeFaceIds: new Set(), pinnedFaceIds: new Set(), activating: new Set(), activationError: null })
})

describe('ativação confirmada pelo núcleo', () => {
  it('aguarda o Windows e impede clique duplicado antes de exibir ativa', async () => {
    let complete!: () => void
    const pending = new Promise<void>((resolve) => { complete = resolve })
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'activate_face') return pending
      if (command === 'get_active_faces') return [7]
      throw new Error(`Comando inesperado: ${command}`)
    })
    const action = useStore.getState().toggleFaceActivation(7)
    expect(useStore.getState().activeFaceIds.has(7)).toBe(false)
    await useStore.getState().toggleFaceActivation(7)
    expect(invoke).toHaveBeenCalledTimes(1)
    complete()
    await action
    expect(invoke).toHaveBeenCalledWith('activate_face', { faceId: 7 })
    expect(useStore.getState().activeFaceIds.has(7)).toBe(true)
    expect(useStore.getState().activating.size).toBe(0)
  })

  it('mantém a fonte desativada e apresenta o erro quando o Windows recusa', async () => {
    vi.mocked(invoke).mockRejectedValue('Fonte inválida')
    await useStore.getState().toggleFaceActivation(7)
    expect(useStore.getState().activeFaceIds.size).toBe(0)
    expect(useStore.getState().activationError).toContain('Fonte inválida')
    expect(useStore.getState().activating.size).toBe(0)
  })

  it('preserva a indicação de ativa se a remoção falhar', async () => {
    useStore.setState({ activeFaceIds: new Set([7]) })
    vi.mocked(invoke).mockRejectedValue('Remoção falhou')
    await useStore.getState().toggleFaceActivation(7)
    expect(invoke).toHaveBeenCalledWith('deactivate_face', { faceId: 7 })
    expect(useStore.getState().activeFaceIds.has(7)).toBe(true)
  })

  it('persiste o pin e não exibe sucesso quando o banco recusa desfixar', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined)
    await useStore.getState().togglePin(7)
    expect(invoke).toHaveBeenCalledWith('pin_face', { faceId: 7 })
    expect(useStore.getState().pinnedFaceIds.has(7)).toBe(true)
    vi.mocked(invoke).mockRejectedValue('Banco indisponível')
    await useStore.getState().togglePin(7)
    expect(invoke).toHaveBeenLastCalledWith('unpin_face', { faceId: 7 })
    expect(useStore.getState().pinnedFaceIds.has(7)).toBe(true)
    expect(useStore.getState().activationError).toContain('Banco indisponível')
  })
})
