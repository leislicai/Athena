import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zstdCompressSync } from 'node:zlib'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { preparePersonal, personalPaths } from '../../adapters/dsh/desktop/profile.ts'
import { configureAthena } from '../../adapters/dsh/desktop/startup.ts'
import { projectKey } from '../../adapters/dsh/desktop/session-format.ts'

function setup(t) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'Athena 中文 ')))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'app')
  const roots = { privateDir: join(tmp, 'private', 'Athena'), documents: join(tmp, 'Documents'),
    cache: join(tmp, 'Caches'), logs: join(tmp, 'Logs') }
  const source = join(root, 'runtime', 'athena-home')
  const desktop = join(root, 'runtime', 'athena-desktop-userdata')
  const vendor = join(root, 'vendor', 'deepseek-harness')
  const work = join(vendor, '.tooling', 'm3a-acceptance', 'library')
  const log = join(source, 'sessions', projectKey(work), 'session-1')
  for (const path of [desktop, work, log, join(source, 'storages'), join(source, 'profiles', 'desktop', 'node_modules')]) {
    mkdirSync(path, { recursive: true })
  }
  const link = join(source, 'profiles', 'desktop', 'node_modules', 'plugin')
  symlinkSync(vendor, link, 'junction')
  writeFileSync(join(source, '.credentials.yaml'), 'test-only', { mode: 0o600 })
  writeFileSync(join(work, 'note.txt'), '原文')
  writeFileSync(join(desktop, 'Preferences'), '{}')
  const logPath = join(log, 'session.v4.jsonl.zstd')
  const event = JSON.stringify({ type: 'history', text: work })
  const frames = [JSON.stringify({ type: 'session', version: 4, id: 'session-1', cwd: work }), event, event]
  writeFileSync(logPath, Buffer.concat(frames.map(line => zstdCompressSync(line + '\n'))))
  const database = join(source, 'storages', 'athena-work.sqlite')
  const db = new DatabaseSync(database)
  db.exec('CREATE TABLE library_roots(root_kind TEXT, absolute_path TEXT); CREATE TABLE library_sources(source_key TEXT, source_path TEXT, display_path TEXT); CREATE TABLE session_default_cwds(default_cwd TEXT)')
  db.prepare('INSERT INTO library_roots VALUES (?,?)').run('managed', work)
  db.prepare('INSERT INTO library_roots VALUES (?,?)').run('external', work + '-outside')
  db.prepare('INSERT INTO library_sources VALUES (?,?,?)').run('file:' + work + '/note.txt', work + '/note.txt', 'note.txt')
  db.prepare('INSERT INTO session_default_cwds VALUES (?)').run(vendor)
  db.close()
  return { tmp, root, source, desktop, work, roots, vendor, logPath, event, database }
}

test('offline migration preserves all frames, files, indexes, external references and legacy data; restart is idempotent', t => {
  const { roots, root, work, vendor, logPath, event, database } = setup(t)
  const p = preparePersonal(roots, root)
  const log = join(p.home, 'sessions', projectKey(p.work), 'session-1', 'session.v4.jsonl')
  const lines = readFileSync(log, 'utf8').trimEnd().split('\n')
  assert.equal(JSON.parse(lines[0]).cwd, p.work)
  assert.deepEqual(lines.slice(1), [event, event])
  assert.equal(realpathSync(join(p.home, 'profiles', 'desktop', 'node_modules', 'plugin')), vendor)
  assert.equal(readFileSync(join(p.desktop, 'Preferences'), 'utf8'), '{}')
  assert.equal(readFileSync(join(p.work, 'note.txt'), 'utf8'), '原文')
  assert.ok(existsSync(logPath))
  const db = new DatabaseSync(join(p.home, 'storages', 'athena-work.sqlite'))
  assert.equal(db.prepare('SELECT default_cwd FROM session_default_cwds').get().default_cwd, p.work)
  assert.equal(db.prepare('SELECT source_key FROM library_sources').get().source_key, 'file:' + p.work + '/note.txt')
  assert.equal(db.prepare("SELECT absolute_path FROM library_roots WHERE root_kind='external'").get().absolute_path, work + '-outside')
  db.close()
  const original = new DatabaseSync(database, { readOnly: true })
  assert.equal(original.prepare("SELECT absolute_path FROM library_roots WHERE root_kind='managed'").get().absolute_path, work)
  original.close()
  writeFileSync(join(p.work, 'note.txt'), 'changed')
  preparePersonal(roots, root)
  assert.equal(readFileSync(join(p.work, 'note.txt'), 'utf8'), 'changed')
})

test('refuses a running profile, a corrupt second frame or a preexisting work directory without publishing', t => {
  const { roots, root, desktop, logPath } = setup(t)
  const lock = join(desktop, 'SingletonLock')
  symlinkSync('absent-owner-123', lock)
  assert.throws(() => preparePersonal(roots, root), /仍在运行/)
  rmSync(lock)
  const paths = personalPaths(roots)
  writeFileSync(logPath, readFileSync(logPath).subarray(0, -2))
  assert.throws(() => preparePersonal(roots, root), /压缩帧不完整/)
  assert.ok(!existsSync(paths.profile) && !existsSync(paths.work))
  mkdirSync(paths.work, { recursive: true })
  writeFileSync(join(paths.work, 'keep'), 'keep')
  assert.throws(() => preparePersonal(roots, root), /目标工作目录已存在/)
  assert.equal(readFileSync(join(paths.work, 'keep'), 'utf8'), 'keep')
})

test('Dock development launch selects the new profile and leaves the demo alone', t => {
  const { tmp, vendor, roots, source, desktop } = setup(t)
  const original = { ...process.env }
  t.after(() => { process.env = original })
  const paths = { appData: join(tmp, 'private'), home: tmp, documents: roots.documents }
  const switches = {}
  const app = { isPackaged: false, getAppPath: () => join(vendor, 'apps', 'desktop'),
    getPath: k => paths[k], setPath: (k,v) => { paths[k] = v },
    commandLine: { removeSwitch: k => delete switches[k], appendSwitch: (k,v) => { switches[k] = v } } }
  delete process.env.DSH_ATHENA_PERSONAL
  process.env.DSH_HOME = join(tmp, 'demo')
  assert.equal(configureAthena(app), undefined)
  assert.equal(process.env.DSH_HOME, join(tmp, 'demo'))
  process.env.DSH_HOME = source
  process.env.DSH_DESKTOP_USER_DATA_DIR = desktop
  configureAthena(app)
  const p = personalPaths(roots)
  assert.equal(paths.userData, p.desktop)
  assert.equal(paths.sessionData, p.desktop)
  assert.equal(switches['user-data-dir'], p.desktop)
  assert.equal(process.env.DSH_HOME, p.home)
  assert.equal(process.env.ATHENA_PERSONAL_HOME, p.home)
  delete process.env.DSH_HOME
  delete process.env.DSH_DESKTOP_USER_DATA_DIR
  process.env.DSH_ATHENA_PERSONAL = '1'
  configureAthena(app)
  assert.equal(process.env.DSH_HOME, p.home)
  assert.equal(process.env.DSH_DESKTOP_USER_DATA_DIR, p.desktop)
})

test('new platform-provided directories initialize without a checkout and unknown profiles are left alone', t => {
  const { roots } = setup(t)
  const p = preparePersonal(roots)
  assert.ok(existsSync(p.home))
  writeFileSync(join(p.profile, 'profile.json'), '{"version":99}')
  assert.throws(() => preparePersonal(roots), /不兼容/)
})

test('untrusted links in documents are refused and a clean retry succeeds', t => {
  const { roots, root, work, tmp } = setup(t)
  const link = join(work, 'outside')
  symlinkSync(tmp, link, 'junction')
  assert.throws(() => preparePersonal(roots, root), /符号链接/)
  assert.ok(!existsSync(personalPaths(roots).work))
  rmSync(link)
  const p = preparePersonal(roots, root)
  assert.equal(readFileSync(join(p.work, 'note.txt'), 'utf8'), '原文')
})

test('never initialize a personal dataset in the code checkout', t => {
  const { roots, root } = setup(t)
  assert.throws(() => preparePersonal({ ...roots, privateDir: root }, root), /程序内/)
  assert.throws(() => preparePersonal({ ...roots, documents: root }, root), /程序内/)
})

test('a development selection requires a matching external profile and ignores retired data', t => {
  const { root, tmp, source, desktop, vendor } = setup(t)
  const original = { ...process.env }
  t.after(() => { process.env = original })
  const external = join(tmp, 'external')
  const profile = join(external, 'Personal')
  for (const child of ['desktop','dsh-home']) mkdirSync(join(profile, child),{ recursive: true })
  mkdirSync(join(root, '.tooling'))
  writeFileSync(join(root, '.tooling', 'personal-root.json'), JSON.stringify({root:external,profileId:'chosen'}))
  const paths = { home:tmp, appData:join(tmp,'mac'), documents:join(tmp,'docs') }
  const app = { isPackaged:false,getAppPath:()=>join(vendor,'apps','desktop'),getPath:k=>paths[k],
    setPath:(k,v)=>{paths[k]=v},commandLine:{removeSwitch(){},appendSwitch(){}} }
  process.env.DSH_HOME = source
  process.env.DSH_DESKTOP_USER_DATA_DIR = desktop
  const file=join(profile,'profile.json')
  writeFileSync(file, JSON.stringify({version:1,sessions:'jsonl',profileId:'wrong'}))
  assert.throws(()=>configureAthena(app),/指定/)
  writeFileSync(file, JSON.stringify({version:1,sessions:'jsonl',profileId:'chosen'}))
  configureAthena(app)
  assert.equal(process.env.DSH_HOME,join(profile,'dsh-home'))
  assert.equal(paths.userData,join(profile,'desktop'))
  assert.equal(process.env.ATHENA_DOCUMENTS_ROOT,join(external,'工作资料','Athena'))
  // A development menu restart retains the resolved environment but the
  // launcher hands Electron its old command-line userData directory again.
  process.env.DSH_DESKTOP_DEV_APP = '1'
  paths.userData = desktop
  paths.sessionData = desktop
  configureAthena(app)
  assert.equal(paths.userData,join(profile,'desktop'))
  assert.equal(paths.sessionData,join(profile,'desktop'))
  assert.equal(process.env.DSH_HOME,join(profile,'dsh-home'))
  writeFileSync(file, JSON.stringify({version:1,sessions:'jsonl',profileId:'changed'}))
  assert.throws(()=>configureAthena(app),/指定/)
})
