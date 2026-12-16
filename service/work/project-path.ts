import { isAbsolute, relative, resolve, sep } from 'node:path'

/** Convert an approved project file path to a stable project-relative path. */
export function normalizeProjectPath(projectRoot: string, path: string): string {
  if (path.trim().length === 0) throw new Error('athena-project: scope paths must be non-empty')
  const target = resolve(projectRoot, path)
  const rel = relative(projectRoot, target)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('athena-project: scope path must stay inside the selected project')
  }
  return rel.split(sep).join('/')
}

/** Force paths to the selected project root and normalize every scope entry. */
export function normalizeProjectScope<T extends { readonly paths: readonly string[]; readonly displayPath: string }>(
  projectRoot: string,
  scope: T,
): T {
  return { ...scope, displayPath: projectRoot, paths: scope.paths.map(path => normalizeProjectPath(projectRoot, path)) }
}
