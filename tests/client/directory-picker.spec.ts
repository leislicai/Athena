// @vitest-environment jsdom
/** The Desktop folder picker bridge: the chosen folder, a cancelled dialog, and a page without the bridge. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { pickDirectory, pickLibraryFolder } from '../../client/shell/directory-picker.ts'

afterEach(() => { vi.unstubAllGlobals() })

describe('pickDirectory', () => {
  it('resolves the folder chosen in the Desktop dialog', async () => {
    vi.stubGlobal('__DSH_DIRECTORY_PICKER__', { pick: async () => '/Users/u/Documents/Athena 演示' })

    await expect(pickDirectory()).resolves.toBe('/Users/u/Documents/Athena 演示')
  })

  it('resolves null when the dialog is cancelled', async () => {
    vi.stubGlobal('__DSH_DIRECTORY_PICKER__', { pick: async () => null })

    await expect(pickDirectory()).resolves.toBeNull()
  })

  it('rejects without the Desktop bridge, so the page can report it', async () => {
    await expect(pickDirectory()).rejects.toThrow('directory picker unavailable')
  })
})

it('uses the file-visible picker only when connecting a library folder', async () => {
  const pick = vi.fn(async () => '/working')
  const pickForLibrary = vi.fn(async () => '/materials')
  vi.stubGlobal('__DSH_DIRECTORY_PICKER__', { pick, pickForLibrary })

  await expect(pickLibraryFolder()).resolves.toBe('/materials')
  expect(pick).not.toHaveBeenCalled()
  await expect(pickDirectory()).resolves.toBe('/working')
  expect(pickForLibrary).toHaveBeenCalledOnce()
})
