/**
 * Desktop panel mode for the single Athena window.
 *
 * The Electron preload owns `window.dshDesktop.panel`; this store only narrows
 * the panel contract in place and falls back to a browser preview query
 * when no bridge exists. `focusToken` advances on every mode event, including a
 * repeat of the same mode, so reopening the shortcut panel can return to its work list.
 * @module @deepseek-ai/dsh-athena-client/client/state/panel-mode
 */

/** Window presentation mode. */
export type PanelMode = 'workspace' | 'quick'

/** Bridge exposed by the desktop preload for the current window. */
export interface DesktopPanelBridge {
  setIndicators?(value: { pending: number; running: boolean; unread: boolean }): void
  /** Notify Desktop only after the React workspace has committed. */
  workspaceReady?(): void
  /** Read the current mode. */
  getMode(): Promise<PanelMode>
  /** Switch modes; resolves with the applied mode. */
  setMode(mode: PanelMode): Promise<PanelMode>
  /** Hide the window without destroying the renderer. */
  hide(): Promise<void>
  /** Subscribe to mode broadcasts; the returned function unsubscribes. */
  onModeChange(listener: (mode: PanelMode) => void): () => void
  onToggleQuick?(listener: (intent?: 'open') => void): () => void
  onOrbFiles?(listener: (paths: readonly string[]) => void): () => void
}

/** Task identity delivered by a native work notification click. */
export interface DesktopWorkNotificationTarget {
  readonly taskId: string
  readonly executionId?: string
}

/** Native notification contract exposed by current Desktop preloads. */
export interface DesktopWorkNotificationsBridge {
  isAvailable(): Promise<boolean>
  show(input: { readonly title: string; readonly body: string; readonly eventId: number; readonly target: DesktopWorkNotificationTarget }): Promise<boolean>
  onClick(listener: (target: DesktopWorkNotificationTarget) => void): () => void
}

declare global {
  interface Window {
    /** Desktop preload bridge; absent in a plain browser. */
    dshDesktop?: { panel?: DesktopPanelBridge; workNotifications?: DesktopWorkNotificationsBridge }
  }
}

/** Allow a paint before revealing the native window, even when hidden frames are throttled. */
export function signalWorkspaceReady(): (() => void) | undefined {
  const panel = window.dshDesktop?.panel
  if (!panel?.workspaceReady) return
  let frame: number | undefined
  const cancel = (): void => {
    window.clearTimeout(timer)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
  }
  const ready = (): void => {
    cancel()
    panel.workspaceReady?.()
  }
  const timer = window.setTimeout(ready, 250)
  if (typeof window.requestAnimationFrame === 'function') {
    frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(ready) })
  }
  return cancel
}

/** Mode plus a focus generation for repeat shows. */
export interface PanelModeState {
  readonly mode: PanelMode
  /** Advances on every bridge event including repeat shows of the same mode. */
  readonly focusToken: number
}

/** Browser preview query key. */
const PREVIEW_PARAM = 'panel'

/** @param value - candidate mode. @returns whether it is a supported mode. */
function isPanelMode(value: unknown): value is PanelMode {
  return value === 'workspace' || value === 'quick'
}

/** Read the bridge only when it exposes the complete contract. */
function readBridge(): DesktopPanelBridge | undefined {
  const panel = window.dshDesktop?.panel
  if (panel === undefined) return undefined
  const complete = typeof panel.getMode === 'function'
    && typeof panel.setMode === 'function'
    && typeof panel.hide === 'function'
    && typeof panel.onModeChange === 'function'
  return complete ? panel : undefined
}

/** Read the browser preview mode. */
function previewMode(): PanelMode {
  try {
    const value = new URLSearchParams(window.location.search).get(PREVIEW_PARAM)
    return value === 'quick' ? 'quick' : 'workspace'
  } catch {
    return 'workspace'
  }
}

/** Write the browser preview mode into the URL without navigating. */
function writePreviewMode(mode: PanelMode): void {
  const url = new URL(window.location.href)
  if (mode === 'quick') url.searchParams.set(PREVIEW_PARAM, 'quick')
  else url.searchParams.delete(PREVIEW_PARAM)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/** Readable store face used by the root frame. */
export interface PanelModeStore {
  /** @returns the current mode state. */
  getSnapshot(): PanelModeState
  /** @param listener - invalidation callback. @returns unsubscribe. */
  subscribe(listener: () => void): () => void
}

/** Panel mode plus bridge lifecycle. */
export class PanelModeController implements PanelModeStore {
  private readonly bridge = readBridge()
  private state: PanelModeState = {
    mode: this.bridge === undefined ? previewMode() : 'workspace',
    focusToken: 0,
  }
  private readonly listeners = new Set<() => void>()
  private unsubscribe: (() => void) | undefined

  /** @returns the current mode state. */
  getSnapshot = (): PanelModeState => this.state

  /** @param listener - invalidation callback. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Subscribe to the bridge and read its current mode. */
  start(): void {
    const bridge = this.bridge
    if (bridge === undefined) return
    this.unsubscribe = bridge.onModeChange((mode) => {
      if (!isPanelMode(mode)) return
      this.patch({ mode, focusToken: this.state.focusToken + 1 })
    })
    void bridge.getMode().then((mode) => {
      if (isPanelMode(mode)) this.patch({ mode })
    }, (error) => { console.warn('[athena-client] panel getMode failed', error) })
  }

  /** @param mode - target mode; browser preview rewrites the query instead. */
  setMode(mode: PanelMode): void {
    const bridge = this.bridge
    if (bridge === undefined) {
      writePreviewMode(mode)
      this.patch({ mode, focusToken: this.state.focusToken + 1 })
      return
    }
    void bridge.setMode(mode).catch((error) => { console.warn('[athena-client] panel setMode failed', error) })
  }

  /** Hide the window; a plain browser has nothing to hide. */
  hide(): void {
    const bridge = this.bridge
    if (bridge === undefined) return
    void bridge.hide().catch((error) => { console.warn('[athena-client] panel hide failed', error) })
  }

  /** Release the bridge subscription. */
  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.listeners.clear()
  }

  /** @param next - state fields to replace. */
  private patch(next: Partial<PanelModeState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) listener()
  }
}
