import type { RemoteResult } from '@athena/platform/typert-protocol'

/** A disconnected transport may throw before a typed result arrives. Never propagate its private details into UI state. */
export async function readRemote<T>(read: () => Promise<RemoteResult<T>>) {
  try {
    return await read()
  } catch {
    return { ok: false, error: { code: 'transport-unavailable' } } as const
  }
}
