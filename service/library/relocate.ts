/**
 * Moving the Athena working directory: target checks, verified copy and rebasing of library paths.
 * @module @deepseek-ai/dsh-athena-app-api/library/relocate
 */

import { existsSync } from 'node:fs'
import { cp, lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { RemoteError } from '@athena/platform/typert-protocol'
import type { RelocationRefusal } from '../../contracts/types.ts'

/** Finder view metadata: neither blocks an otherwise empty target nor is copied, so a `.DS_Store` on both sides cannot collide. */
const IGNORED_ENTRIES = new Set(['.DS_Store'])

/**
 * Build the failure for a move that is refused: the chosen location cannot hold the working directory, or the current root cannot move.
 * @param path - the location the user chose, or the current root for `source-missing` and `contains-program-directory`.
 * @param reason - why the move is refused.
 * @param cause - the failure behind the refusal, when there is one.
 * @returns the typed error to throw.
 */
export function refuseTarget(
  path: string,
  reason: RelocationRefusal,
  cause?: unknown,
): RemoteError<'athena-working-directory/invalid-target'> {
  return new RemoteError('athena-working-directory/invalid-target', `athena-working-directory: ${reason}: ${path}`, { path, reason },
    cause === undefined ? undefined : { cause })
}

function within(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

async function entryKind(path: string): Promise<'directory' | 'file' | 'missing'> {
  try { return (await stat(path)).isDirectory() ? 'directory' : 'file' } catch (missing) {
    // Nothing at this path can be inspected, so it is a new location; the parent decides below.
    void missing
    return 'missing'
  }
}

async function canonicalParent(target: string): Promise<string> {
  let parent: string
  try { parent = await realpath(dirname(target)) } catch (missingParent) {
    throw refuseTarget(target, 'not-directory', missingParent)
  }
  if (await entryKind(parent) !== 'directory') throw refuseTarget(target, 'not-directory')
  return parent
}

/**
 * Check that the current root may be moved to a user-chosen location and return the canonical form of that location.
 * @param check - canonical current root, chosen path and the protected directories: the working directory must stay out of
 * them, and the current root must not contain them, because a move deletes the current root.
 * @returns the canonical target; its parent exists and the target itself is missing or empty.
 * @throws an `athena-working-directory/invalid-target` failure naming the first rule that is broken: the current root contains
 * a protected directory (checked before the chosen path is looked at), the chosen path is not absolute, not a directory,
 * inside or around the current root, inside a protected directory, or not empty.
 */
export async function checkRelocationTarget(check: {
  readonly current: string
  readonly target: string
  readonly protectedRoots: readonly string[]
}): Promise<string> {
  if (check.protectedRoots.some(root => within(check.current, root))) throw refuseTarget(check.current, 'contains-program-directory')
  if (!isAbsolute(check.target)) throw refuseTarget(check.target, 'not-absolute')
  const kind = await entryKind(check.target)
  if (kind === 'file') throw refuseTarget(check.target, 'not-directory')
  const canonical = kind === 'directory' ? await realpath(check.target) : join(await canonicalParent(check.target), basename(check.target))
  if (within(check.current, canonical) || within(canonical, check.current)) throw refuseTarget(check.target, 'nested')
  if (check.protectedRoots.some(root => within(root, canonical))) throw refuseTarget(check.target, 'program-directory')
  if (kind === 'directory') {
    const entries = (await readdir(canonical)).filter(name => !IGNORED_ENTRIES.has(name))
    if (entries.length > 0) throw refuseTarget(check.target, 'not-empty')
  }
  return canonical
}

async function inventory(root: string): Promise<Map<string, number>> {
  const files = new Map<string, number>()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() || IGNORED_ENTRIES.has(entry.name)) continue
    const path = join(entry.parentPath, entry.name)
    files.set(relative(root, path), entry.isSymbolicLink() ? -1 : (await lstat(path)).size)
  }
  return files
}

/**
 * Copy every entry of `from` into `to` and check that names and sizes match.
 * Entries are copied one by one because `cp` with `errorOnExist` refuses a destination folder that already exists, empty or not.
 * @param from - canonical current root.
 * @param to - canonical target, missing or empty; created when missing.
 * @throws when an entry cannot be copied or the copy does not list the same files and sizes as the original.
 */
export async function copyVerified(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true, mode: 0o700 })
  for (const name of await readdir(from)) {
    await cp(join(from, name), join(to, name), {
      recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true,
      filter: source => !IGNORED_ENTRIES.has(basename(source)),
    })
  }
  const [source, copy] = await Promise.all([inventory(from), inventory(to)])
  const mismatch = source.size !== copy.size || [...source].some(([path, size]) => copy.get(path) !== size)
  if (mismatch) throw new Error(`athena-working-directory: copy of ${from} does not match the original`)
}

type SourceRow = { rowid: number; source_key: string; display_path: string | null; source_path: string | null }
type SelectionRow = { request_id: string; source_path: string; display_path: string }
type BindingRow = { execution_id: string; project_root: string }
type RootRow = { root_id: string; absolute_path: string }

function rebase(value: string | null, from: string, to: string): string | null {
  if (value === null) return null
  if (value === from) return to
  return value.startsWith(`${from}${sep}`) ? `${to}${value.slice(from.length)}` : null
}

/**
 * Point library source records under `from` at `to`. Runs inside the caller's transaction; `library_roots` is left to the caller.
 * @param db - work database.
 * @param from - canonical old folder.
 * @param to - canonical new folder.
 * @returns how many source rows changed.
 */
export function rebaseLibraryPaths(db: DatabaseSync, from: string, to: string): number {
  const rows = db.prepare('SELECT rowid, source_key, display_path, source_path FROM library_sources').all() as SourceRow[]
  const update = db.prepare('UPDATE library_sources SET source_key=?, display_path=?, source_path=? WHERE rowid=?')
  let changed = 0
  for (const row of rows) {
    const colon = row.source_key.indexOf(':')
    const keyPath = rebase(row.source_key.slice(colon + 1), from, to)
    const sourcePath = rebase(row.source_path, from, to)
    const displayPath = rebase(row.display_path, from, to)
    if (keyPath === null && sourcePath === null && displayPath === null) continue
    update.run(keyPath === null ? row.source_key : `${row.source_key.slice(0, colon + 1)}${keyPath}`,
      displayPath ?? row.display_path, sourcePath ?? row.source_path, row.rowid)
    changed += 1
  }
  return changed
}

/**
 * Point pending project selections and project bindings under `from` at `to`. Runs inside the caller's transaction.
 * Command results and context snapshots keep their recorded paths.
 * @param db - work database.
 * @param from - canonical old folder.
 * @param to - canonical new folder.
 * @returns how many project rows changed.
 */
export function rebaseProjectPaths(db: DatabaseSync, from: string, to: string): number {
  let changed = 0
  const selections = db.prepare('SELECT request_id, source_path, display_path FROM project_request_selections').all() as SelectionRow[]
  const updateSelection = db.prepare('UPDATE project_request_selections SET source_path=?, display_path=? WHERE request_id=?')
  for (const row of selections) {
    const sourcePath = rebase(row.source_path, from, to)
    const displayPath = rebase(row.display_path, from, to)
    if (sourcePath === null && displayPath === null) continue
    updateSelection.run(sourcePath ?? row.source_path, displayPath ?? row.display_path, row.request_id)
    changed += 1
  }
  const bindings = db.prepare('SELECT execution_id, project_root FROM project_execution_bindings').all() as BindingRow[]
  const updateBinding = db.prepare('UPDATE project_execution_bindings SET project_root=? WHERE execution_id=?')
  for (const row of bindings) {
    const projectRoot = rebase(row.project_root, from, to)
    if (projectRoot === null) continue
    updateBinding.run(projectRoot, row.execution_id)
    changed += 1
  }
  return changed
}

/**
 * Point attached external roots under `from` at `to`. Runs inside the caller's transaction; the managed root row is left to the caller.
 * @param db - work database.
 * @param from - canonical old folder.
 * @param to - canonical new folder.
 * @returns how many external root rows changed.
 */
export function rebaseExternalRoots(db: DatabaseSync, from: string, to: string): number {
  const roots = db.prepare("SELECT root_id, absolute_path FROM library_roots WHERE root_kind='external'").all() as RootRow[]
  const update = db.prepare('UPDATE library_roots SET absolute_path=? WHERE root_id=?')
  let changed = 0
  for (const row of roots) {
    const absolutePath = rebase(row.absolute_path, from, to)
    if (absolutePath === null) continue
    update.run(absolutePath, row.root_id)
    changed += 1
  }
  return changed
}

/**
 * Directories the working directory must stay out of: `DSH_HOME` and the folder this program runs from.
 * @param moduleUrl - `import.meta.url` of the calling module.
 * @param dshHome - `DSH_HOME` of this data set.
 * @returns canonical directories that exist.
 */
export async function programDirectories(moduleUrl: string, dshHome: string): Promise<string[]> {
  const found: string[] = []
  for (const candidate of [dshHome, programRoot(fileURLToPath(moduleUrl))]) {
    try { found.push(await realpath(candidate)) } catch (missing) {
      // A directory that does not exist yet cannot contain the target.
      void missing
    }
  }
  return found
}

/** The `.app` bundle or the workspace checkout holding the module; the module's own folder when neither encloses it. */
function programRoot(modulePath: string): string {
  let directory = dirname(modulePath)
  for (;;) {
    if (directory.endsWith('.app') || existsSync(join(directory, 'pnpm-workspace.yaml'))) return directory
    const parent = dirname(directory)
    if (parent === directory) return dirname(modulePath)
    directory = parent
  }
}
