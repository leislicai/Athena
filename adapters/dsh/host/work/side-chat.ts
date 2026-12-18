import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import type { AthenaSideChatChange, AthenaSideChatChangeValue, AthenaSideDeleteImpact } from '../../../../contracts/types.ts'
import type { WorkStore } from '../../../../service/work/store.ts'
import type { ScheduleManager } from './schedule-manager.ts'

interface SideChatHost {
  currentMain(): string | undefined
  activity(): Promise<readonly { kind: string; items?: readonly { id: string }[] }[]>
  stop(): Promise<void>
  schedules: Pick<ScheduleManager, 'deletionImpact'>
}

/** A preview grants no authority. Recompute it against the current user and work before stopping anything. */
export async function deleteSideChat(store: WorkStore, main: string, request: AthenaSideChatChange, host: SideChatHost): Promise<AthenaSideChatChangeValue> {
  const session = store.sideSession(main, request.id)
  if (!session || session === main || host.currentMain() !== main) throw new Error('athena: unknown side chat')
  if (store.isDeletedChat(session)) return { changed: request.action === 'delete' }
  if (store.chatUnavailable(session)) return { changed: false, reason: 'busy' }

  const before = store.deletionScope(session)
  const [schedules, activity] = await Promise.all([
    host.schedules.deletionImpact(main, session, before.exclusive), host.activity()
  ])
  const scope = store.deletionScope(session)
  if (store.chatUnavailable(session) || host.currentMain() !== main || before.exclusive.join() !== scope.exclusive.join()) {
    return { changed: false, reason: 'changed' }
  }
  const running = activity.filter(a => a.kind !== 'schedule').map(a => [a.kind, a.items?.map(i => i.id).sort()]).sort()
  const revision = createHash('sha256').update(JSON.stringify([main, request.id, scope.snapshot,
    schedules.pause, schedules.detach, running])).digest('hex')
  const impact: AthenaSideDeleteImpact = {
    revision, active: scope.active, pending: scope.pending, shared: scope.shared.length,
    files: scope.files, reports: scope.reports, processing: scope.processing || running.length > 0,
    pauseSchedules: schedules.pause.length, keepSchedules: schedules.detach.filter(i => i.active).length
  }
  if (request.action === 'previewDelete') return { changed: false, impact }
  if (request.action !== 'delete' || request.revision !== revision) return { changed: false, reason: 'changed', impact }

  const release = store.beginSideDeletion(session, scope.exclusive)
  try {
    // Pause targeted schedules first. DSH's general stop would otherwise delete them.
    await schedules.stop()
    const pending = await host.activity()
    if (pending.some(a => a.kind === 'schedule')) return { changed: false, reason: 'stop_failed' }
    if (pending.length || scope.processing) {
      await host.stop()
      // A stop request is asynchronous. Only commit deletion once the turn, jobs and subagents are idle.
      const deadline = Date.now() + 5000
      while ((await host.activity()).length) {
        if (Date.now() >= deadline) return { changed: false, reason: 'stop_failed' }
        await wait(50)
      }
    }
    const final = await host.schedules.deletionImpact(main, session, scope.exclusive)
    if (host.currentMain() !== main || final.pause.length || JSON.stringify(schedules.detach) !== JSON.stringify(final.detach)) {
      return { changed: false, reason: 'changed' }
    }
    store.changeSideChat(main, request, { session, detachSchedules: final.commit })
    return { changed: true }
  } catch {
    // An already stopped turn must never be replayed to compensate for a failed deletion.
    return { changed: false, reason: 'stop_failed' }
  } finally {
    release()
  }
}
