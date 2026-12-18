import {
  closeSync, constants, copyFileSync, openSync, readSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { sessionFile } from './sessions.ts'

export interface Roots {
  privateDir: string
  documents: string
  cache: string
  logs: string
}

export function personalPaths(roots: Roots) {
  for (const path of Object.values(roots)) if (!isAbsolute(path)) throw new Error('存储目录必须是绝对路径')
  const profile = join(roots.privateDir, 'Personal')
  return { profile, home: join(profile, 'dsh-home'), desktop: join(profile, 'desktop'),
    work: join(roots.documents, 'Athena'), cache: roots.cache, logs: roots.logs }
}

function inside(root: string, path: string) {
  const part = relative(root, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}
function mkdir(path: string) { mkdirSync(path, { recursive: true, mode: 0o700 }) }
function write(file: string, data: Buffer | string) {
  mkdir(dirname(file))
  writeFileSync(file, data, { flag: 'wx', mode: 0o600, flush: true })
}
function hash(file: string) {
  const digest = createHash('sha256')
  const buffer = Buffer.allocUnsafe(128 * 1024)
  const fd = openSync(file, 'r')
  try {
    for (;;) {
      const n = readSync(fd, buffer, 0, buffer.length, null)
      if (!n) return digest.digest('hex')
      digest.update(buffer.subarray(0, n))
    }
  } finally { closeSync(fd) }
}

// Detect standalone hosts changing the database, WAL, or other files during cold migration.
function sourceState(roots: string[]) {
  const digest = createHash('sha256')
  function visit(path: string) {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
    if (!stat) return
    digest.update(JSON.stringify([path, String(stat.ino), String(stat.size), String(stat.mtimeNs)]))
    if (stat.isDirectory()) for (const child of readdirSync(path).sort()) visit(join(path, child))
  }
  for (const root of roots) visit(root)
  return digest.digest('hex')
}
function present(path: string) { return !!lstatSync(path, { throwIfNoEntry: false }) }

function copyTree(source: string, target: string, select: (part: string) => boolean = () => true, links?: string) {
  function walk(part: string) {
    if (!select(part)) return
    const from = join(source, part)
    const to = join(target, part)
    const entry = lstatSync(from)
    if (entry.isDirectory()) {
      mkdir(to)
      for (const name of readdirSync(from)) walk(join(part, name))
    } else if (entry.isFile()) {
      copyFileSync(from, to, constants.COPYFILE_EXCL)
      if (hash(from) !== hash(to)) throw new Error('文件复制校验失败')
    } else if (links && part.split(sep)[0] === 'profiles' && part.split(sep).includes('node_modules') && entry.isSymbolicLink()) {
      const code = realpathSync(from)
      if (!inside(links, code)) throw new Error('未知的插件链接')
      symlinkSync(code, to, 'junction')
    } else throw new Error('检测到特殊文件或符号链接，已停止迁移')
  }
  walk('')
}

function checkedDb<T>(file: string, operation: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE')
    const result = operation(db)
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('数据库校验失败')
    db.exec('COMMIT')
    return result
  } finally { db.close() }
}

function rebase(db: DatabaseSync, map: (path: string) => string) {
  // Only live filesystem fields. Never replace fragments in user messages or historical results.
  const tables: Record<string, string[]> = {
    library_roots: ['absolute_path'], library_sources: ['source_key', 'display_path', 'source_path'],
    project_request_selections: ['source_path', 'display_path'], project_execution_bindings: ['project_root'],
    session_default_cwds: ['default_cwd'], memory_requests: ['workspace'],
  }
  for (const [table, fields] of Object.entries(tables)) {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table)) continue
    for (const field of fields) {
      const update = db.prepare('UPDATE ' + table + ' SET ' + field + '=? WHERE rowid=?')
      for (const row of db.prepare('SELECT rowid AS rid,' + field + ' AS value FROM ' + table).all()) {
        if (typeof row.value !== 'string') continue
        const prefix = field === 'source_key' ? row.value.slice(0, row.value.indexOf(':') + 1) : ''
        const next = prefix + map(row.value.slice(prefix.length))
        if (next !== row.value) update.run(next, row.rid!)
      }
    }
  }
}

function sessions(source: string, target: string, map: (path: string) => string) {
  const stats = { files: 0, records: 0 }
  if (!existsSync(source)) return stats
  if (!lstatSync(source).isDirectory()) throw new Error('会话目录异常')
  for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    if (!entry.isFile()) throw new Error('会话目录中存在特殊文件')
    if (entry.name === 'session.lock' || entry.name === '.DS_Store') continue
    if (!/\.jsonl(\.zstd)?$/.test(entry.name)) throw new Error('发现无法迁移的会话文件')
    const file = sessionFile(readFileSync(join(entry.parentPath, entry.name)), entry.name, basename(entry.parentPath), map)
    const out = join(target, file.path)
    write(out, file.bytes)
    if (!file.bytes.equals(readFileSync(out))) throw new Error('会话写入校验失败')
    stats.records += file.records
    stats.files++
  }
  return stats
}

const transient = new Set(['Cache', 'Code Cache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUCache',
  'GraphiteDawnCache', 'GrShaderCache', 'GPUPersistentCache', 'DevToolsActivePort', 'SingletonCookie',
  'SingletonLock', 'SingletonSocket', 'Crashpad', 'ShaderCache', '.DS_Store'])

export function preparePersonal(roots: Roots, checkout?: string) {
  const paths = personalPaths(roots)
  const { profile, work } = paths
  if (checkout && (inside(checkout, profile) || inside(checkout, work))) throw new Error('数据目录不能位于程序内')
  const marker = join(profile, 'profile.json')
  if (present(profile)) {
    if (!lstatSync(profile).isDirectory() || !existsSync(marker)) throw new Error('个人目录已存在且无法确认归属，已停止启动')
    const state = JSON.parse(readFileSync(marker, 'utf8'))
    if (state.version !== 1 || state.sessions !== 'jsonl' || !existsSync(paths.home) || !existsSync(paths.desktop) ||
        (state.workDatabase && !existsSync(join(paths.home, 'storages', 'athena-work.sqlite')))) {
      throw new Error('个人数据不完整或版本不兼容，已停止启动')
    }
    return paths
  }
  const legacy = checkout && join(checkout, 'runtime', 'athena-home')
  const desktop = checkout && join(checkout, 'runtime', 'athena-desktop-userdata')
  const memory = checkout && join(checkout, 'runtime', 'personal-memory')
  const migrating = !!legacy && existsSync(legacy)
  if (!migrating && ((desktop && existsSync(desktop)) || (memory && existsSync(memory)))) throw new Error('旧个人数据不完整')
  function assertOffline() {
    if (desktop && present(join(desktop, 'SingletonLock'))) throw new Error('旧版 Athena 仍在运行，请完全退出后重试')
  }
  assertOffline()
  mkdir(roots.privateDir)
  if (checkout && inside(realpathSync(checkout), realpathSync(roots.privateDir))) throw new Error('数据目录不能位于程序内')
  const watched = migrating && legacy && memory && desktop
    ? [join(legacy, 'storages'), join(legacy, 'sessions'), join(legacy, 'attachments'), join(legacy, 'profiles'),
        join(legacy, '.credentials.yaml'), memory, join(desktop, 'Local Storage'), join(desktop, 'desktop')] : []
  const before = sourceState(watched)
  const staging = mkdtempSync(join(roots.privateDir, '.prepare-'))
  const home = join(staging, 'dsh-home')
  const workDb = join(home, 'storages', 'athena-work.sqlite')
  let stagedWork: string | undefined
  let publishedWork = false
  try {
    mkdir(home)
    mkdir(join(staging, 'desktop'))
    let stats = { files: 0, records: 0 }
    if (migrating && checkout && desktop && memory && legacy) {
      const vendor = join(checkout, 'vendor', 'deepseek-harness')
      copyTree(legacy, home, part => !['dsh-runtimes', 'cache', 'sessions', join('storages', 'session_projcache')].includes(part)
        && !part.endsWith('-shm') && !/^profiles[/\\][^/\\]+[/\\]lock$/.test(part), realpathSync(checkout))
      if (existsSync(desktop)) copyTree(desktop, join(staging, 'desktop'), part => !transient.has(part))
      if (existsSync(memory)) copyTree(memory, join(staging, 'personal-memory'), part => !part.endsWith('-shm'))
      let oldWork: string | undefined
      const map = (path: string) => {
        if (!isAbsolute(path)) return path
        if (oldWork && inside(oldWork, path)) return join(work, relative(oldWork, path))
        if (path === vendor || path === join(checkout, 'runtime', 'm0-verify') ||
            path === join(legacy, 'profiles', 'desktop')) return work
        if (inside(legacy, path)) return join(paths.home, relative(legacy, path))
        return path
      }
      if (existsSync(workDb)) checkedDb(workDb, db => {
        const root = db.prepare("SELECT absolute_path FROM library_roots WHERE root_kind='managed'").get()?.absolute_path
        if (typeof root === 'string' && inside(checkout, root)) {
          if (resolve(root) !== join(vendor, '.tooling', 'm3a-acceptance', 'library') || realpathSync(root) !== root)
            throw new Error('发现非标准的程序内工作目录，请先迁出')
          if (present(work)) throw new Error('目标工作目录已存在，未合并或覆盖任何文件')
          oldWork = root
          mkdir(dirname(work))
          if (inside(realpathSync(checkout), realpathSync(dirname(work)))) throw new Error('工作目录不能位于程序内')
          stagedWork = mkdtempSync(join(dirname(work), '.athena-work-'))
          const workState = sourceState([root])
          copyTree(root, stagedWork)
          if (sourceState([root]) !== workState) throw new Error('迁移期间工作文件发生变化，请重试')
        }
        rebase(db, map)
      })
      const requests = join(home, 'storages', 'athena-memory.sqlite')
      if (existsSync(requests)) checkedDb(requests, db => rebase(db, map))
      const engine = join(staging, 'personal-memory', '.dsh-meow', 'memory.db')
      if (existsSync(engine)) checkedDb(engine, () => {})
      stats = sessions(join(legacy, 'sessions'), join(home, 'sessions'), map)
    }
    write(join(staging, 'profile.json'), JSON.stringify({ version: 1, sessions: 'jsonl', workDatabase: existsSync(workDb),
      createdAt: new Date().toISOString(), migrated: migrating, initial: stats }, null, 2))
    assertOffline()
    if (sourceState(watched) !== before) throw new Error('迁移期间源数据发生变化，请退出其他实例再重试')
    if (present(profile) || (stagedWork && present(work))) throw new Error('目标已更改，请重试')
    if (stagedWork) { renameSync(stagedWork, work); publishedWork = true }
    renameSync(staging, profile)
    return paths
  } catch (error) {
    if (publishedWork && stagedWork) renameSync(work, stagedWork)
    throw error
  } finally {
    rmSync(staging, { recursive: true, force: true })
    if (stagedWork) rmSync(stagedWork, { recursive: true, force: true })
  }
}
