import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../../service/library/store.ts'
import {
  copyVerified, programDirectories, rebaseExternalRoots, rebaseLibraryPaths, rebaseProjectPaths,
} from '../../service/library/relocate.ts'
import { AthenaWorkingDirectory } from '../../service/working-directory.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

function file(db: DatabaseSync, fileId: string): void {
  db.prepare(
    "INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at) VALUES (?,?,'imported','','','')")
    .run(fileId, fileId)
}

function source(db: DatabaseSync, fileId: string, path: string): void {
  file(db, fileId)
  db.prepare('INSERT INTO library_sources(file_id,source_key,display_path,source_path,root_id,relative_path) VALUES (?,?,?,?,?,?)')
    .run(fileId, `imported:${path}`, path, path, null, null)
}

describe('working directory relocation', () => {
  let base: string
  let db: DatabaseSync
  let wd: AthenaWorkingDirectory
  let library: LibraryStore
  let current: string
  beforeEach(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'athena-move-')))
    db = await openWorkDatabase(join(base, 'work.sqlite'))
    current = join(base, 'library_a')
    wd = new AthenaWorkingDirectory(current)
    library = new LibraryStore(db, wd)
    await library.recordManagedRoot()
    mkdirSync(join(current, '03_工作文件', '示例_1', '03_成果'), { recursive: true })
    writeFileSync(join(current, '03_工作文件', '示例_1', '03_成果', '报告.md'), '内容')
  })
  afterEach(async () => {
    db.close()
    chmodSync(base, 0o755)
    await rm(base, { recursive: true, force: true })
  })

  it('moves into a folder whose name has spaces and Chinese', async () => {
    const target = join(base, 'Athena 演示')
    const result = await library.relocateManagedRoot(target, [])
    expect(result).toEqual({ root: target, oldRootRemoved: true })
    expect(readFileSync(join(target, '03_工作文件', '示例_1', '03_成果', '报告.md'), 'utf8')).toBe('内容')
    expect(existsSync(current)).toBe(false)
    expect(LibraryStore.recordedManagedRoot(db)).toBe(target)
    expect(wd.root()).toBe(target)
  })

  it('rebases only paths inside the old root', () => {
    source(db, 'inside', join(current, '00_待整理', 'a.md'))
    source(db, 'sibling', join(base, 'library_ab', 'b.md'))
    expect(rebaseLibraryPaths(db, current, join(base, 'new'))).toBe(1)
    const rows = db.prepare('SELECT file_id, source_path, source_key FROM library_sources ORDER BY file_id')
      .all() as { file_id: string; source_path: string; source_key: string }[]
    expect(rows).toEqual([
      {
        file_id: 'inside', source_path: join(base, 'new', '00_待整理', 'a.md'),
        source_key: `imported:${join(base, 'new', '00_待整理', 'a.md')}`,
      },
      {
        file_id: 'sibling', source_path: join(base, 'library_ab', 'b.md'),
        source_key: `imported:${join(base, 'library_ab', 'b.md')}`,
      },
    ])
    expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
  })

  it('rebases project folders inside the old root and keeps the others', () => {
    const selection = db.prepare(
      'INSERT INTO project_request_selections(request_id,session_id,source_path,display_name,display_path,selection_revision,'
      + 'task_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
    selection.run('inside', 's', join(current, '项目'), '项目', join(current, '项目'), 1, null, '')
    selection.run('outside', 's', join(base, 'library_ab', '项目'), '项目', join(base, 'library_ab', '项目'), 1, null, '')
    db.prepare('INSERT INTO project_execution_bindings(execution_id,task_id,project_root,plan_id,plan_version,scope_json,approved_at)'
      + ' VALUES (?,?,?,?,?,?,?)')
      .run('e1', 't1', join(current, '项目'), 'p1', 1, '{}', '')
    expect(rebaseProjectPaths(db, current, join(base, 'new'))).toBe(2)
    const selections = db.prepare('SELECT request_id, source_path, display_path FROM project_request_selections ORDER BY request_id').all()
    expect(selections).toEqual([
      { request_id: 'inside', source_path: join(base, 'new', '项目'), display_path: join(base, 'new', '项目') },
      {
        request_id: 'outside', source_path: join(base, 'library_ab', '项目'),
        display_path: join(base, 'library_ab', '项目'),
      },
    ])
    expect(db.prepare('SELECT project_root FROM project_execution_bindings').get()).toEqual({ project_root: join(base, 'new', '项目') })
  })

  it('refuses a folder that is not empty', async () => {
    const target = join(base, 'busy')
    mkdirSync(target)
    writeFileSync(join(target, 'x.txt'), 'x')
    await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({
      code: 'athena-working-directory/invalid-target', details: { reason: 'not-empty' },
    })
    expect(wd.root()).toBe(current)
  })

  it('refuses a symlink that points inside the current root', async () => {
    const link = join(base, 'link')
    symlinkSync(join(current, '03_工作文件'), link)
    await expect(library.relocateManagedRoot(link, [])).rejects.toMatchObject({ details: { reason: 'nested' } })
  })

  it('refuses a location inside a protected directory', async () => {
    const home = join(base, 'dsh-home')
    mkdirSync(home)
    await expect(library.relocateManagedRoot(join(home, 'w'), [home])).rejects.toMatchObject({ details: { reason: 'program-directory' } })
  })

  it('copy failure leaves everything as it was', async () => {
    const unreadable = join(current, '03_工作文件', '示例_1', '03_成果', '报告.md')
    chmodSync(unreadable, 0o000)
    const target = join(base, 'target')
    await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({ code: 'athena-working-directory/copy-failed' })
    chmodSync(unreadable, 0o644)
    expect(existsSync(target)).toBe(false)
    expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
    expect(readFileSync(unreadable, 'utf8')).toBe('内容')
  })

  it('reports a kept old folder without failing', async () => {
    const target = join(base, 'kept')
    const result = await library.relocateManagedRoot(target, [], async () => { throw new Error('EPERM') })
    expect(result).toEqual({ root: target, oldRootRemoved: false })
    expect(LibraryStore.recordedManagedRoot(db)).toBe(target)
    expect(existsSync(current)).toBe(true)
  })

  describe('target checks', () => {
    it('refuses a relative path', async () => {
      await expect(library.relocateManagedRoot('relative/Athena', [])).rejects.toMatchObject({
        code: 'athena-working-directory/invalid-target', details: { path: 'relative/Athena', reason: 'not-absolute' },
      })
    })

    it('refuses a file, a path below a file and a location whose parent folder is missing', async () => {
      const plain = join(base, 'a-file')
      writeFileSync(plain, 'x')
      for (const target of [plain, join(plain, 'Athena'), join(base, 'missing', 'Athena')]) {
        await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({ details: { path: target, reason: 'not-directory' } })
      }
      expect(readFileSync(plain, 'utf8')).toBe('x')
      expect(existsSync(join(base, 'missing'))).toBe(false)
      expect(wd.root()).toBe(current)
    })

    it('refuses the current root, a folder inside it and a folder around it before looking at what they hold', async () => {
      for (const target of [current, join(current, '03_工作文件'), base]) {
        await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({ details: { path: target, reason: 'nested' } })
      }
      expect(wd.root()).toBe(current)
    })

    it('refuses a missing location below a symlink that points inside the current root', async () => {
      const link = join(base, 'link')
      symlinkSync(join(current, '03_工作文件'), link)
      await expect(library.relocateManagedRoot(join(link, 'Athena'), [])).rejects.toMatchObject({ details: { reason: 'nested' } })
      expect(existsSync(join(current, '03_工作文件', 'Athena'))).toBe(false)
    })

    it('refuses to move a working directory that contains a protected directory, before looking at the target', async () => {
      const inside = join(current, 'dsh-home')
      mkdirSync(inside)
      const target = join(base, 'target')
      for (const protectedRoot of [inside, current]) {
        await expect(library.relocateManagedRoot(target, [protectedRoot])).rejects.toMatchObject({
          code: 'athena-working-directory/invalid-target', details: { path: current, reason: 'contains-program-directory' },
        })
      }
      await expect(library.relocateManagedRoot('relative', [inside])).rejects.toMatchObject({
        details: { path: current, reason: 'contains-program-directory' },
      })
      expect(existsSync(target)).toBe(false)
      expect(existsSync(inside)).toBe(true)
      expect(readFileSync(join(current, '03_工作文件', '示例_1', '03_成果', '报告.md'), 'utf8')).toBe('内容')
      expect(wd.root()).toBe(current)
      expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
    })

    it('moves a working directory that lies inside a protected directory and deletes only the working directory', async () => {
      const protectedRoot = join(base, 'dsh-home')
      const inner = join(protectedRoot, 'Athena')
      mkdirSync(inner, { recursive: true })
      writeFileSync(join(protectedRoot, 'athena-work.sqlite'), 'database')
      const other = await openWorkDatabase(join(base, 'other.sqlite'))
      try {
        const store = new LibraryStore(other, new AthenaWorkingDirectory(inner))
        await store.recordManagedRoot()
        const target = join(base, 'target')
        expect(await store.relocateManagedRoot(target, [protectedRoot, join(base, 'unrelated')]))
          .toEqual({ root: target, oldRootRemoved: true })
        expect(existsSync(inner)).toBe(false)
        expect(readFileSync(join(protectedRoot, 'athena-work.sqlite'), 'utf8')).toBe('database')
      } finally { other.close() }
    })

    it('refuses to move a working directory that is missing', async () => {
      await rm(current, { recursive: true })
      await expect(library.relocateManagedRoot(join(base, 'target'), [])).rejects.toMatchObject({
        code: 'athena-working-directory/invalid-target', details: { path: current, reason: 'source-missing' },
      })
      expect(existsSync(join(base, 'target'))).toBe(false)
    })
  })

  describe('copy', () => {
    it('moves into an existing empty folder, ignoring Finder metadata on both sides', async () => {
      const target = join(base, 'empty')
      mkdirSync(target)
      writeFileSync(join(target, '.DS_Store'), 'finder of the new folder')
      writeFileSync(join(current, '.DS_Store'), 'finder of the old folder')
      writeFileSync(join(current, '03_工作文件', '.DS_Store'), 'nested')
      expect(await library.relocateManagedRoot(target, [])).toEqual({ root: target, oldRootRemoved: true })
      expect(readFileSync(join(target, '03_工作文件', '示例_1', '03_成果', '报告.md'), 'utf8')).toBe('内容')
      expect(readFileSync(join(target, '.DS_Store'), 'utf8')).toBe('finder of the new folder')
      expect(existsSync(join(target, '03_工作文件', '.DS_Store'))).toBe(false)
    })

    it('copy failure empties a folder that existed before and leaves it in place', async () => {
      const unreadable = join(current, '03_工作文件', '示例_1', '03_成果', '报告.md')
      chmodSync(unreadable, 0o000)
      const target = join(base, 'empty')
      mkdirSync(target)
      await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({
        code: 'athena-working-directory/copy-failed', details: { path: target },
      })
      chmodSync(unreadable, 0o644)
      expect(readdirSync(target)).toEqual([])
      expect(wd.root()).toBe(current)
    })

    it('copies a symlink as a symlink instead of following it', async () => {
      const results = join(current, '03_工作文件', '示例_1', '03_成果')
      symlinkSync('报告.md', join(results, '链接.md'))
      const target = join(base, 'target')
      await library.relocateManagedRoot(target, [])
      const copied = join(target, '03_工作文件', '示例_1', '03_成果', '链接.md')
      expect(lstatSync(copied).isSymbolicLink()).toBe(true)
      expect(readlinkSync(copied)).toBe('报告.md')
    })

    it('rejects a copy that does not list the same files as the original', async () => {
      const dirty = join(base, 'dirty')
      mkdirSync(dirty)
      writeFileSync(join(dirty, 'extra.txt'), 'x')
      await expect(copyVerified(current, dirty)).rejects.toThrow(/does not match the original/)
    })
  })

  describe('stored paths', () => {
    it('rewrites a path equal to the old root and keeps a source that lives outside it', () => {
      const outside = join(base, 'Downloads', 'a.pdf')
      file(db, 'imported')
      db.prepare('INSERT INTO library_sources(file_id,source_key,display_path,source_path,root_id,relative_path) VALUES (?,?,?,?,?,?)')
        .run('imported', `imported:${outside}`, join(current, '00_待整理', 'a.pdf'), outside, null, null)
      file(db, 'external')
      db.prepare('INSERT INTO library_sources(file_id,source_key,display_path,source_path,root_id,relative_path) VALUES (?,?,?,?,?,?)')
        .run('external', 'external:none', current, null, null, null)
      db.prepare('INSERT INTO project_request_selections(request_id,session_id,source_path,display_name,display_path,'
        + 'selection_revision,created_at) VALUES (?,?,?,?,?,?,?)').run('whole', 's', current, 'Athena', current, 1, '')
      const next = join(base, 'new')
      expect(rebaseLibraryPaths(db, current, next)).toBe(2)
      expect(rebaseProjectPaths(db, current, next)).toBe(1)
      expect(db.prepare('SELECT file_id, source_key, display_path, source_path FROM library_sources ORDER BY file_id').all()).toEqual([
        { file_id: 'external', source_key: 'external:none', display_path: next, source_path: null },
        { file_id: 'imported', source_key: `imported:${outside}`, display_path: join(next, '00_待整理', 'a.pdf'), source_path: outside },
      ])
      expect(db.prepare('SELECT source_path, display_path FROM project_request_selections').get())
        .toEqual({ source_path: next, display_path: next })
    })

    it('rewrites each path of a project selection on its own and keeps a binding outside the old root', () => {
      const selection = db.prepare('INSERT INTO project_request_selections(request_id,session_id,source_path,display_name,display_path,'
        + 'selection_revision,created_at) VALUES (?,?,?,?,?,?,?)')
      const shortcut = join(base, 'shortcut', '项目')
      selection.run('canonical-inside', 's', join(current, '项目'), '项目', shortcut, 1, '')
      selection.run('display-inside', 's', join(base, 'elsewhere'), '项目', join(current, '项目'), 1, '')
      db.prepare('INSERT INTO project_execution_bindings(execution_id,task_id,project_root,plan_id,plan_version,scope_json,approved_at)'
        + ' VALUES (?,?,?,?,?,?,?)').run('e1', 't1', join(base, 'elsewhere'), 'p1', 1, '{}', '')
      const next = join(base, 'new')
      expect(rebaseProjectPaths(db, current, next)).toBe(2)
      expect(db.prepare('SELECT request_id, source_path, display_path FROM project_request_selections ORDER BY request_id').all()).toEqual([
        { request_id: 'canonical-inside', source_path: join(next, '项目'), display_path: shortcut },
        { request_id: 'display-inside', source_path: join(base, 'elsewhere'), display_path: join(next, '项目') },
      ])
      expect(db.prepare('SELECT project_root FROM project_execution_bindings').get()).toEqual({ project_root: join(base, 'elsewhere') })
    })

    it('rewrites attached external roots under the old folder and leaves the managed root and other folders alone', () => {
      const insert = db.prepare('INSERT INTO library_roots(root_id,root_kind,display_name,absolute_path,status,attached_at)'
        + " VALUES (?,'external',?,?,'online','')")
      insert.run('equal', 'equal', base)
      insert.run('inside', 'inside', join(base, 'refs'))
      insert.run('deep', 'deep', join(base, 'refs', '资料'))
      insert.run('sibling', 'sibling', `${base}-other`)
      insert.run('elsewhere', 'elsewhere', '/elsewhere')
      expect(rebaseExternalRoots(db, base, '/moved')).toBe(3)
      expect(db.prepare('SELECT root_id, root_kind, absolute_path FROM library_roots ORDER BY root_id').all()).toEqual([
        { root_id: 'athena-managed-library', root_kind: 'managed', absolute_path: current },
        { root_id: 'deep', root_kind: 'external', absolute_path: '/moved/refs/资料' },
        { root_id: 'elsewhere', root_kind: 'external', absolute_path: '/elsewhere' },
        { root_id: 'equal', root_kind: 'external', absolute_path: '/moved' },
        { root_id: 'inside', root_kind: 'external', absolute_path: '/moved/refs' },
        { root_id: 'sibling', root_kind: 'external', absolute_path: `${base}-other` },
      ])
    })

    it('an attached external folder inside the old folder follows the move and a folder beside it does not', async () => {
      const refs = join(current, '外部资料')
      mkdirSync(refs)
      writeFileSync(join(refs, 'a.md'), 'alpha')
      const inside = await library.attachRoot(refs)
      const registered = await library.registerExternalFile(inside.rootId, 'a.md')
      const beside = join(base, 'library_ab', '外部资料')
      mkdirSync(beside, { recursive: true })
      writeFileSync(join(beside, 'b.md'), 'beta')
      const outside = await library.attachRoot(beside)
      const target = join(base, 'Athena 演示')
      await library.relocateManagedRoot(target, [])
      const roots = await library.roots()
      expect(roots.find(root => root.rootId === inside.rootId))
        .toMatchObject({ kind: 'external', displayPath: join(target, '外部资料'), status: 'online' })
      expect(roots.find(root => root.rootId === outside.rootId)).toMatchObject({ kind: 'external', displayPath: beside, status: 'online' })
      expect((await library.browse(inside.rootId)).items.map(item => item.name)).toEqual(['a.md'])
      expect(library.file(registered.file.fileId).displayPath).toBe(join(target, '外部资料', 'a.md'))
      expect((await library.registerExternalFile(inside.rootId, 'a.md')).created).toBe(false)
      expect((await library.browse(outside.rootId)).items.map(item => item.name)).toEqual(['b.md'])
    })

    it('a library file imported before the move is listed and readable at the new location', async () => {
      const original = join(base, 'notes.md')
      writeFileSync(original, '第一行\n第二行')
      const imported = await library.importFile(original)
      const target = join(base, 'Athena 演示')
      await library.relocateManagedRoot(target, [])
      const moved = library.file(imported.file.fileId)
      expect(moved.displayPath.startsWith(join(target, '00_待整理'))).toBe(true)
      expect(moved.sourcePath).toBe(original)
      expect(existsSync(moved.displayPath)).toBe(true)
      expect(await library.readAllText(imported.file.fileId, imported.version.versionId)).toBe('第一行\n第二行')
      expect((await library.roots())[0]).toMatchObject({ kind: 'managed', displayPath: target, status: 'online' })
    })

    it('rewrites paths recorded under a symlinked spelling of the root and under its canonical path', async () => {
      const real = join(base, 'real_root')
      const link = join(base, 'link_root')
      mkdirSync(join(real, '00_待整理'), { recursive: true })
      symlinkSync(real, link)
      const other = await openWorkDatabase(join(base, 'other.sqlite'))
      try {
        const store = new LibraryStore(other, new AthenaWorkingDirectory(link))
        await store.recordManagedRoot()
        const insert = other.prepare(
          'INSERT INTO library_sources(file_id,source_key,display_path,source_path,root_id,relative_path) VALUES (?,?,?,?,?,?)')
        const download = join(base, 'Downloads', 'a.pdf')
        file(other, 'copy')
        insert.run('copy', `imported:${download}`, join(link, '00_待整理', 'a.pdf'), download, null, null)
        file(other, 'inner')
        insert.run('inner', `imported:${join(real, 'b.md')}`, join(link, '00_待整理', 'b.md'), join(real, 'b.md'), null, null)
        const target = join(base, 'target')
        await store.relocateManagedRoot(target, [])
        expect(other.prepare('SELECT file_id, source_key, display_path, source_path FROM library_sources ORDER BY file_id').all()).toEqual([
          {
            file_id: 'copy', source_key: `imported:${download}`,
            display_path: join(target, '00_待整理', 'a.pdf'), source_path: download,
          },
          {
            file_id: 'inner', source_key: `imported:${join(target, 'b.md')}`,
            display_path: join(target, '00_待整理', 'b.md'), source_path: join(target, 'b.md'),
          },
        ])
        expect(LibraryStore.recordedManagedRoot(other)).toBe(target)
      } finally { other.close() }
    })

    it('a failed database update rolls back every rewritten path and cleans the copy', async () => {
      const inside = join(current, '00_待整理', 'a.md')
      source(db, 'inside', inside)
      const target = join(base, 'target')
      db.prepare('INSERT INTO library_roots(root_id,root_kind,display_name,absolute_path,status,attached_at)'
        + " VALUES ('ext','external','ext',?,'online','')").run(target)
      await expect(library.relocateManagedRoot(target, [])).rejects.toThrow(/UNIQUE/)
      expect(existsSync(target)).toBe(false)
      expect(existsSync(join(current, '03_工作文件', '示例_1', '03_成果', '报告.md'))).toBe(true)
      expect(wd.root()).toBe(current)
      expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
      expect(db.prepare('SELECT source_path, display_path FROM library_sources').get())
        .toEqual({ source_path: inside, display_path: inside })
    })
  })

  describe('exclusive use', () => {
    it('refuses a second move while one runs and accepts one afterwards', async () => {
      const first = join(base, 'first')
      let refused: unknown
      const result = await library.relocateManagedRoot(first, [], async () => {
        refused = await library.relocateManagedRoot(join(base, 'second'), []).catch((error: unknown) => error)
      })
      expect(result).toEqual({ root: first, oldRootRemoved: true })
      expect(refused).toMatchObject({ code: 'athena-working-directory/busy', details: { taskIds: [] } })
      expect(existsSync(join(base, 'second'))).toBe(false)
      expect(await library.relocateManagedRoot(join(base, 'third'), [])).toMatchObject({ root: join(base, 'third') })
    })

    it('accepts a move after a refused one', async () => {
      await expect(library.relocateManagedRoot('relative', [])).rejects.toMatchObject({ details: { reason: 'not-absolute' } })
      expect(await library.relocateManagedRoot(join(base, 'target'), [])).toMatchObject({ root: join(base, 'target') })
    })

    it('refuses to commit when a work is active once the copy is done, and cleans the copy', async () => {
      const work = new WorkStore(db)
      const guarded = new LibraryStore(db, wd, work)
      const task = work.createTask({ title: 'Quarterly report', objective: 'Draft it', complex: false, sessionId: 'session-1' })
      const target = join(base, 'target')
      await expect(guarded.relocateManagedRoot(target, [])).rejects.toMatchObject({
        code: 'athena-working-directory/busy', details: { taskIds: [task.task_id] },
      })
      expect(existsSync(target)).toBe(false)
      expect(existsSync(join(current, '03_工作文件', '示例_1', '03_成果', '报告.md'))).toBe(true)
      expect(wd.root()).toBe(current)
      expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
      work.updateTask(task.task_id, { status: 'confirmed' })
      expect(await guarded.relocateManagedRoot(target, [])).toMatchObject({ root: target, oldRootRemoved: true })
    })

    it('refuses a move while a document is being read', async () => {
      const document = join(base, 'a.docx')
      writeFileSync(document, 'office fixture')
      const imported = await library.importFile(document)
      let finish!: () => void
      const gate = new Promise<void>((resolve) => { finish = resolve })
      const reading = library.readDocument({ fileId: imported.file.fileId, versionId: imported.version.versionId },
        { name: 'slow', version: '1', extract: async () => { await gate; return [] } })
      const target = join(base, 'target')
      await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({
        code: 'athena-working-directory/busy', details: { taskIds: [] },
      })
      expect(existsSync(target)).toBe(false)
      finish()
      await reading
      expect(await library.relocateManagedRoot(target, [])).toMatchObject({ root: target })
    })
  })
})

describe('program directories', () => {
  let base: string
  beforeEach(() => { base = realpathSync(mkdtempSync(join(tmpdir(), 'athena-program-'))) })
  afterEach(async () => { await rm(base, { recursive: true, force: true }) })

  it('names DSH_HOME and the workspace checkout that holds the module', async () => {
    const checkout = join(base, 'checkout')
    mkdirSync(join(checkout, 'packages', 'app', 'lib'), { recursive: true })
    writeFileSync(join(checkout, 'pnpm-workspace.yaml'), '')
    const home = join(base, 'home')
    mkdirSync(home)
    const module = pathToFileURL(join(checkout, 'packages', 'app', 'lib', 'index.js')).href
    expect(await programDirectories(module, home)).toEqual([home, checkout])
  })

  it('names the application bundle and leaves out a DSH_HOME that does not exist yet', async () => {
    const bundle = join(base, 'Athena.app')
    mkdirSync(join(bundle, 'Contents', 'Resources'), { recursive: true })
    const module = pathToFileURL(join(bundle, 'Contents', 'Resources', 'index.js')).href
    expect(await programDirectories(module, join(base, 'home'))).toEqual([bundle])
  })

  it('names the folder of the module when no bundle or checkout encloses it', async () => {
    mkdirSync(join(base, 'loose'))
    expect(await programDirectories(pathToFileURL(join(base, 'loose', 'index.js')).href, base)).toEqual([base, join(base, 'loose')])
  })
})
