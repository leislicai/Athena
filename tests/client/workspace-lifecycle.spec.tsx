// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useWorkspaceNavigation } from '../../client/shell/use-workspace-navigation.tsx'
import { useSplitView } from '../../client/shell/use-split-view.tsx'

it('releases every subscription after twenty split-view and quick-panel cycles without sending a prompt', () => {
  const listeners = new Set<() => void>()
  const send = vi.fn()
  function store(snapshot: object) {
    return {
      getSnapshot: () => snapshot,
      subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
      setDraft: vi.fn(), useSession: vi.fn(), send,
    }
  }
  const pane = () => ({
    chat: store({ sessionId: 'other', draft: '', sending: false, messages: [] }),
    records: store({ index: null }),
  })
  const props = {
    ...pane(), conversation: store({ sessionId: 'main', draft: '', messages: [], streaming: [] }),
    approvals: store({ pending: [] }), panel: store({ mode: 'workspace' }),
    work: store({ drawerTaskId: null, index: null, sideChats: [] }),
    library: store({ versions: [], selectedFile: null }), goals: store({}), memory: store({}),
    assistants: store({ assistants: [] }), modelConnections: store({}), shortcut: pane(), alongside: pane(),
    t: (key: string) => key,
  }
  const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal('matchMedia', () => media)
  try {
    const view = renderHook(() => {
      const nav = useWorkspaceNavigation(props as unknown as Parameters<typeof useWorkspaceNavigation>[0])
      const split = useSplitView({ ...props, ...nav } as unknown as Parameters<typeof useSplitView>[0])
      return { ...nav, ...split }
    })
    const baseline = listeners.size
    expect(baseline).toBeGreaterThan(0)
    for (let i = 0; i < 20; i++) {
      act(() => view.result.current.toggleSplit())
      expect(view.result.current.split).toBe(true)
      expect(view.result.current.rightId).not.toBeNull()
      act(() => view.result.current.toggleSplit())
      expect(view.result.current.split).toBe(false)
      act(() => view.result.current.toggleQuick())
      expect(view.result.current.quickVisible).toBe(true)
      act(() => view.result.current.closeQuick())
      expect(view.result.current.quickVisible).toBe(false)
      expect(listeners.size).toBe(baseline)
    }
    expect(send).not.toHaveBeenCalled()
    expect(props.alongside.chat.useSession).toHaveBeenCalledTimes(20)
    view.unmount()
    expect(listeners.size).toBe(0)
    expect(media.removeEventListener).toHaveBeenCalledTimes(media.addEventListener.mock.calls.length)
  } finally {
    vi.unstubAllGlobals()
  }
})
