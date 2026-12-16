// @vitest-environment jsdom
/** The Settings working directory section: location, confirmation before a move, messages, and its place in Settings. */

import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteError, type RemoteFailure, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AthenaLibraryRootValue,
  AthenaWorkingDirectoryRelocateRequest,
  AthenaWorkingDirectoryRelocateValue,
} from '@athena/contracts'
import { zh } from '../../client/locales.ts'
import { modelConnectionsFixture } from './model-connections-fixture.ts'
import { SettingsPage } from '../../client/settings/page.tsx'
import { WorkingDirectoryPage } from '../../client/settings/working-directory-page.tsx'
import { pickDirectory } from '../../client/shell/directory-picker.ts'
import { AssistantStore } from '../../client/state/assistants.ts'
import { LibraryStore } from '../../client/state/library.ts'
import type { ConversationState, SharedConversation } from '../../client/state/shared-conversation.ts'

type PageProps = Omit<ComponentProps<typeof WorkingDirectoryPage>, 't'>

const root: AthenaLibraryRootValue = {
  rootId: 'athena-managed-library', kind: 'managed', displayName: 'Athena资料库',
  displayPath: '/Users/u/Documents/Athena', status: 'online', attachedAt: '',
}
const picked = '/Users/u/Documents/Athena 演示'

afterEach(cleanup)

/** Click, then let the picker promise settle inside `act`. */
const click = (element: HTMLElement): Promise<void> => act(async () => { fireEvent.click(element) })

/** Mount the section with the Chinese dictionary. */
function renderPage(props: PageProps) {
  return { ...render(<WorkingDirectoryPage t={key => zh[key]} {...props} />), click }
}

describe('WorkingDirectoryPage', () => {
  it('shows the current location and asks before moving', async () => {
    const onRelocate = vi.fn()
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => picked, onRelocate })
    expect(view.getByText('/Users/u/Documents/Athena')).toBeTruthy()
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.getByText(picked)).toBeTruthy()
    expect(onRelocate).not.toHaveBeenCalled()
    await view.click(view.getByRole('button', { name: '移动' }))
    expect(onRelocate).toHaveBeenCalledWith(picked)
  })

  it('does nothing when the picker is cancelled', async () => {
    const onRelocate = vi.fn()
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => null, onRelocate })
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.queryByRole('button', { name: '移动' })).toBeNull()
  })

  it('disables the button while moving', () => {
    const view = renderPage({ root, relocation: { phase: 'moving' }, onPick: async () => null, onRelocate: vi.fn() })
    expect((view.getByRole('button', { name: '正在移动…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('explains a refused move', () => {
    const relocation = { phase: 'failed', code: 'athena-working-directory/busy' } as const
    const view = renderPage({ root, relocation, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('有工作正在进行，结束后再更改')).toBeTruthy()
  })

  it('explains a refused move of a folder that holds program data', () => {
    const relocation = { phase: 'failed', code: 'contains-program-directory' } as const
    const view = renderPage({ root, relocation, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('当前工作目录里有 Athena 程序或内部数据，不能移动')).toBeTruthy()
  })

  it('warns when the old folder was kept', () => {
    const relocation = { phase: 'moved', oldRootRemoved: false } as const
    const view = renderPage({ root, relocation, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('已移动，但旧文件夹没能删除，可以手动删除')).toBeTruthy()
  })

  it('marks a missing folder', () => {
    const view = renderPage({
      root: { ...root, status: 'offline' }, relocation: { phase: 'idle' }, onPick: async () => null, onRelocate: vi.fn(),
    })
    expect(view.getByText('找不到这个文件夹')).toBeTruthy()
  })

  it('confirms a completed move without the old folder warning', () => {
    const relocation = { phase: 'moved', oldRootRemoved: true } as const
    const view = renderPage({ root, relocation, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByRole('status').textContent).toBe('已移动到新位置')
  })

  it.each([
    ['athena-working-directory/copy-failed', '移动没有完成，文件仍在原位置'],
    ['not-empty', '请选择一个空文件夹'],
    ['nested', '新位置不能在当前工作目录里面，也不能包含它'],
    ['program-directory', '不能放在 Athena 程序或内部数据目录里'],
    ['not-directory', '没能更改位置'],
    ['gateway/internal', '没能更改位置'],
  ])('reports the failure %s as one message', (code, message) => {
    const view = renderPage({ root, relocation: { phase: 'failed', code }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByRole('alert').textContent).toBe(message)
  })

  it('reports a failure without a code in general terms', () => {
    const view = renderPage({ root, relocation: { phase: 'failed' }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByRole('alert').textContent).toBe('没能更改位置')
  })

  it('shows neither a location nor a report before the folder is known', () => {
    const view = renderPage({ root: undefined, relocation: { phase: 'idle' }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.queryByText('当前位置')).toBeNull()
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.getByRole('button', { name: '更改位置…' })).toBeTruthy()
  })

  it('drops the chosen folder without moving when the confirmation is cancelled', async () => {
    const onRelocate = vi.fn()
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => picked, onRelocate })
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    await view.click(view.getByRole('button', { name: '取消' }))
    expect(view.queryByText(picked)).toBeNull()
    expect(view.queryByRole('button', { name: '移动' })).toBeNull()
    expect(onRelocate).not.toHaveBeenCalled()
  })

  it('moves keyboard focus to the move button and back to the change button on cancel', async () => {
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => picked, onRelocate: vi.fn() })
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(document.activeElement).toBe(view.getByRole('button', { name: '移动' }))
    await view.click(view.getByRole('button', { name: '取消' }))
    expect(document.activeElement).toBe(view.getByRole('button', { name: '更改位置…' }))
  })

  it('names the destination for the move button', async () => {
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => picked, onRelocate: vi.fn() })
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.getByRole('button', { name: '移动' }).getAttribute('aria-describedby')?.split(' ').map(
      id => document.getElementById(id)?.textContent,
    )).toEqual(['把当前位置里的全部内容移动到', picked])
  })

  it('reports a folder picker that cannot open and clears the report on the next attempt', async () => {
    const onPick = vi.fn<() => Promise<string | null>>()
      .mockRejectedValueOnce(new Error('picker unavailable'))
      .mockResolvedValueOnce(picked)
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick, onRelocate: vi.fn() })
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.getByRole('alert').textContent).toBe('没能打开选择文件夹的窗口')
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.getByText(picked)).toBeTruthy()
  })

  it('hides a settled failure while a new folder awaits confirmation', async () => {
    const relocation = { phase: 'failed', code: 'not-empty' } as const
    const view = renderPage({ root, relocation, onPick: async () => picked, onRelocate: vi.fn() })
    expect(view.getByRole('alert').textContent).toBe('请选择一个空文件夹')

    await view.click(view.getByRole('button', { name: '更改位置…' }))

    expect(view.getByText(picked)).toBeTruthy()
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('hides the message of a clean move while a new folder awaits confirmation', async () => {
    const relocation = { phase: 'moved', oldRootRemoved: true } as const
    const view = renderPage({ root, relocation, onPick: async () => picked, onRelocate: vi.fn() })
    expect(view.getByRole('status').textContent).toBe('已移动到新位置')

    await view.click(view.getByRole('button', { name: '更改位置…' }))

    expect(view.getByText(picked)).toBeTruthy()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('names the old folder under its warning and keeps both while a new folder awaits confirmation', async () => {
    const previousPath = '/Volumes/旧盘/Athena'
    const relocation = { phase: 'moved', oldRootRemoved: false, previousPath } as const
    const view = renderPage({ root, relocation, onPick: async () => picked, onRelocate: vi.fn() })
    expect(view.getByRole('status').textContent).toBe(`已移动，但旧文件夹没能删除，可以手动删除${previousPath}`)

    await view.click(view.getByRole('button', { name: '更改位置…' }))

    expect(view.getByText(picked)).toBeTruthy()
    expect(view.getByText('已移动，但旧文件夹没能删除，可以手动删除')).toBeTruthy()
    expect(view.getByText(previousPath)).toBeTruthy()
  })
})

describe('SettingsPage working directory tab', () => {
  const conversationState: ConversationState = {
    phase: 'subscribed', sessionId: null, messages: [], activity: null, running: false, sending: false, error: null,
    draft: '', streaming: [], modelSelection: null, modelError: false,
  }

  /** Mount Settings over a library store whose Host calls are replaced by spies. */
  function renderSettings(roots: readonly AthenaLibraryRootValue[], pick: () => Promise<string | null> = async () => null) {
    const library = new LibraryStore({} as never)
    const start = vi.spyOn(library, 'start').mockResolvedValue(undefined)
    const relocate = vi.spyOn(library, 'relocateManagedRoot').mockResolvedValue(undefined)
    const assistants = new AssistantStore({} as never)
    vi.spyOn(assistants, 'load').mockResolvedValue(undefined)
    const view = render(
      <SettingsPage
        t={key => zh[key]}
        conversation={{ getSnapshot: () => conversationState } as SharedConversation}
        modelConnections={modelConnectionsFixture().store}
        assistantStore={assistants}
        assistantState={assistants.getSnapshot()}
        libraryStore={library}
        libraryState={{ ...library.getSnapshot(), roots }}
        pickDirectory={pick}
      />,
    )
    return { ...view, start, relocate, click }
  }

  it('loads the library roots when Settings opens without any', () => {
    expect(renderSettings([]).start).toHaveBeenCalledOnce()
  })

  it('does not reload roots that are already known', () => {
    expect(renderSettings([root]).start).not.toHaveBeenCalled()
  })

  it('shows the managed root under its own tab and moves it from there', async () => {
    const external: AthenaLibraryRootValue = { ...root, rootId: 'external-1', kind: 'external', displayPath: '/Volumes/资料' }
    const view = renderSettings([external, root], async () => picked)
    expect(view.queryByText(root.displayPath)).toBeNull()

    await view.click(view.getByRole('button', { name: '工作目录' }))
    expect(view.getByRole('button', { name: '工作目录' }).getAttribute('aria-current')).toBe('page')
    expect(view.getByText(root.displayPath)).toBeTruthy()
    expect(view.queryByText(external.displayPath)).toBeNull()

    await view.click(view.getByRole('button', { name: '更改位置…' }))
    await view.click(view.getByRole('button', { name: '移动' }))
    expect(view.relocate).toHaveBeenCalledWith(picked)
  })

  it('reports a missing picker bridge instead of doing nothing', async () => {
    const view = renderSettings([root], pickDirectory)

    await view.click(view.getByRole('button', { name: '工作目录' }))
    await view.click(view.getByRole('button', { name: '更改位置…' }))

    expect(view.getByRole('alert').textContent).toBe('没能打开选择文件夹的窗口')
  })

  describe('over the library store of the app', () => {
    type Reply = (request: AthenaWorkingDirectoryRelocateRequest) => RemoteResult<AthenaWorkingDirectoryRelocateValue>
    const ok = <T,>(value: T): RemoteResult<T> => ({ ok: true, value })
    const failure = (error: RemoteFailure): RemoteResult<AthenaWorkingDirectoryRelocateValue> => ({ ok: false, error })
    const notEmpty = (): RemoteResult<AthenaWorkingDirectoryRelocateValue> => failure(
      new RemoteError('athena-working-directory/invalid-target', 'not empty', { path: picked, reason: 'not-empty' }),
    )
    const moved = (oldRootRemoved: boolean): Reply => request => ok({ root: request.targetPath, oldRootRemoved, roots: [] })

    /** Settings over a real library store; the Host answers each move with `reply` and the roots follow completed moves. */
    async function liveSettings(reply: Reply) {
      let current = root
      const library = new LibraryStore({
        libraryRootList: async () => ok({ roots: [current] }),
        libraryManagedBrowse: async () => ok({ items: [] }),
        libraryList: async () => ok({ items: [] }),
        libraryManagedRootRelocate: async (request: AthenaWorkingDirectoryRelocateRequest) => {
          const result = reply(request)
          if (result.ok) current = { ...root, displayPath: result.value.root }
          return result
        },
      } as never)
      await library.start()
      const assistants = new AssistantStore({} as never)
    vi.spyOn(assistants, 'load').mockResolvedValue(undefined)
      function Live() {
        const libraryState = useSyncExternalStore(library.subscribe, library.getSnapshot, library.getSnapshot)
        return (
          <SettingsPage
            t={key => zh[key]}
            conversation={{ getSnapshot: () => conversationState } as SharedConversation}
            modelConnections={modelConnectionsFixture().store}
            assistantStore={assistants}
            assistantState={assistants.getSnapshot()}
            libraryStore={library}
            libraryState={libraryState}
            pickDirectory={async () => picked}
          />
        )
      }
      /** Open Settings on the working directory tab, as a user does on each visit. */
      const visit = async () => {
        const view = render(<Live />)
        await click(view.getByRole('button', { name: '工作目录' }))
        return { ...view, click }
      }
      return { visit }
    }

    type View = RenderResult & { readonly click: typeof click }
    const moveToPicked = async (view: View): Promise<void> => {
      await view.click(view.getByRole('button', { name: '更改位置…' }))
      await view.click(view.getByRole('button', { name: '移动' }))
    }
    const keptWarning = '已移动，但旧文件夹没能删除，可以手动删除'

    it('shows no refusal beside the next confirmation, nor after cancelling it', async () => {
      const view = await (await liveSettings(notEmpty)).visit()
      await moveToPicked(view)
      expect(view.getByRole('alert').textContent).toBe('请选择一个空文件夹')

      await view.click(view.getByRole('button', { name: '更改位置…' }))
      expect(view.getByText(picked)).toBeTruthy()
      expect(view.queryByRole('alert')).toBeNull()

      await view.click(view.getByRole('button', { name: '取消' }))
      expect(view.queryByRole('alert')).toBeNull()
    })

    it('shows no refusal after leaving and re-entering the section', async () => {
      const view = await (await liveSettings(notEmpty)).visit()
      await moveToPicked(view)
      expect(view.getByRole('alert')).toBeTruthy()

      await view.click(view.getByRole('button', { name: '助手设置' }))
      await view.click(view.getByRole('button', { name: '工作目录' }))

      expect(view.queryByRole('alert')).toBeNull()
    })

    it('shows no refusal on the next visit to Settings', async () => {
      const { visit } = await liveSettings(notEmpty)
      const first = await visit()
      await moveToPicked(first)
      expect(first.getByRole('alert')).toBeTruthy()
      first.unmount()

      expect((await visit()).queryByRole('alert')).toBeNull()
    })

    it('shows no message of a clean move on the next visit to Settings', async () => {
      const { visit } = await liveSettings(moved(true))
      const first = await visit()
      await moveToPicked(first)
      expect(first.getByRole('status').textContent).toBe('已移动到新位置')
      first.unmount()

      expect((await visit()).queryByRole('status')).toBeNull()
    })

    it('keeps the warning about an old folder, and where it is, until the next move starts', async () => {
      let moves = 0
      const { visit } = await liveSettings(request => moved(++moves > 1)(request))
      const first = await visit()
      await moveToPicked(first)
      expect(first.getByText(keptWarning)).toBeTruthy()
      expect(first.getByText(root.displayPath)).toBeTruthy()
      first.unmount()

      const second = await visit()
      expect(second.getByText(keptWarning)).toBeTruthy()
      expect(second.getByText(root.displayPath)).toBeTruthy()

      await second.click(second.getByRole('button', { name: '更改位置…' }))
      expect(second.getByText(keptWarning)).toBeTruthy()

      await second.click(second.getByRole('button', { name: '移动' }))
      expect(second.queryByText(keptWarning)).toBeNull()
      expect(second.getByRole('status').textContent).toBe('已移动到新位置')
    })
  })
})
