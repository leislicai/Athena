/**
 * Athena working directory: the user-chosen folder holding `00_待整理`, `03_工作文件` and `.athena`.
 * One instance is shared by the library store and the work runtime, so a completed relocation moves both.
 * @module @deepseek-ai/dsh-athena-app-api/working-directory
 */

import { mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

/** Folder under the working directory that holds one folder per work. */
export const WORK_FILES_DIR = '03_工作文件'

/** Inputs for choosing the working directory when the app starts. */
export interface WorkingDirectoryRequest {
  /** Location recorded in the work database; authoritative when present. */
  readonly recorded: string | undefined
  /** `workingDirectory` from the app-api plugin config; the initial location for a data set that has not recorded one. */
  readonly configured: string | undefined
  /** Home directory for the built-in default `~/Documents/Athena`. */
  readonly home: string
}

/**
 * Resolve the working directory for this data set.
 * @param request - recorded location, configured initial location and home directory.
 * @returns the absolute working directory.
 */
export function resolveWorkingDirectory(request: WorkingDirectoryRequest): string {
  const chosen = request.recorded ?? request.configured ?? join(request.home, 'Documents', 'Athena')
  if (!isAbsolute(chosen)) throw new Error(`athena-working-directory: location must be absolute: ${JSON.stringify(chosen)}`)
  return chosen
}

/** Current working directory; `moveTo` is called only after a relocation has committed. */
export class AthenaWorkingDirectory {
  /** @param path - absolute working directory. */
  constructor(private path: string) {}

  /**
   * Current location, which follows a completed relocation.
   * @returns the absolute path of the working directory.
   */
  root(): string { return this.path }

  /**
   * Folder that holds one folder per work.
   * @returns the absolute path of `03_工作文件` under the working directory.
   */
  workFilesRoot(): string { return join(this.path, WORK_FILES_DIR) }

  /**
   * Create the working directory when it is missing.
   * @returns its canonical absolute path.
   */
  async ensure(): Promise<string> {
    await mkdir(this.path, { recursive: true, mode: 0o700 })
    return realpath(this.path)
  }

  /**
   * Point this instance at the location a committed relocation moved the working directory to.
   * @param path - absolute location the working directory now lives in.
   */
  moveTo(path: string): void { this.path = path }
}
