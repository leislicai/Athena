import { lstatSync, linkSync, mkdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AthenaLibraryManagedEditRequest } from '../../contracts/types.ts'
import { WORK_FILES_DIR } from '../working-directory.ts'
import { rebaseLibraryPaths, rebaseProjectPaths } from './relocate.ts'

function reject(): never { throw new Error('athena-library: unavailable local folder or name') }

function part(name: string) {
  if (!name || name !== name.trim() || name.startsWith('.') || /[\\/:*?"<>|\u0000-\u001f]/.test(name)
      || name.endsWith('.') || Buffer.byteLength(name)>255) reject()
  return name
}

function unused(path: string) {
  try { lstatSync(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  reject()
}

const protectedName = (name:string) => name.toLowerCase() === WORK_FILES_DIR.toLowerCase()

/** Validate every directory component before performing local writes. */
export function writableDirectory(db: DatabaseSync, recorded: string, path:string) {
  const base = realpathSync(recorded)
  const parts = path ? path.split('/').map(part) : []
  if (parts.length && protectedName(parts[0]!)) reject()
  let current = base
  for (const token of parts) {
    current = join(current,token)
    if (!lstatSync(current).isDirectory() || realpathSync(current).normalize() !== current.normalize()) reject()
  }
  const roots = db.prepare("SELECT absolute_path FROM library_roots WHERE root_kind='external'").all() as {absolute_path:string}[]
  if (roots.some(r=>current===r.absolute_path || current.startsWith(r.absolute_path + sep))) reject()
  return {base, parts, roots, current}
}

/** Only the library's visible folders are writable. Never follow a nested symlink. */
export function editLocalDirectory(db: DatabaseSync, recorded: string, rootId: string, inbox: string,
  request: AthenaLibraryManagedEditRequest, transaction: (operation:()=>void)=>void, busy:()=>boolean) {
  const {action,relativePath:path=''} = request
  const {base,parts,roots,current} = writableDirectory(db,recorded,path)
  if (action === 'rename' && !parts.length) reject()
  if (action === 'create' || action === 'rename') {
    const name = part(request.name?.trim() ?? '')
    const parent = action === 'create' ? current : dirname(current)
    if (parent === base && (protectedName(name) || name === inbox)) reject()
    if (action === 'create') {
      mkdirSync(join(current,name),{mode:0o700})
      return
    }
  }
  if (busy()) throw new Error('athena-library: work is running')
  if (action === 'moveFile') {
    const source = db.prepare("SELECT s.relative_path FROM library_sources s JOIN library_files f USING(file_id) WHERE s.file_id=? AND s.root_id=? AND f.source_kind='imported'")
      .get(request.fileId ?? '',rootId) as {relative_path:string}|undefined
    if (!source) reject()
    const tokens=source.relative_path.split('/')
    const file=part(tokens.pop() ?? '')
    if (tokens.length && protectedName(tokens[0]!)) reject()
    const from=join(writableDirectory(db,recorded,tokens.join('/')).current,file)
    if (!lstatSync(from).isFile()) reject()
    const to=join(current,file)
    if (from===to) return
    const next=relative(base,to).split(sep).join('/')
    if (db.prepare('SELECT 1 FROM library_sources WHERE root_id=? AND relative_path=?').get(rootId,next)) reject()
    // Creating a hard link fails on a conflict. The old copy remains until the metadata is committed.
    linkSync(from,to)
    try {
      transaction(()=>{db.prepare('UPDATE library_sources SET relative_path=?,display_path=? WHERE file_id=? AND root_id=?')
        .run(next,join(recorded,next),request.fileId!,rootId)})
    } catch (error) { unlinkSync(to); throw error }
    try { unlinkSync(from) } catch (error) {
      transaction(()=>{db.prepare('UPDATE library_sources SET relative_path=?,display_path=? WHERE file_id=? AND root_id=?')
        .run(source.relative_path,join(recorded,source.relative_path),request.fileId!,rootId)})
      unlinkSync(to)
      throw error
    }
    return
  }
  if (!parts.length || path===inbox || roots.some(r=>r.absolute_path.startsWith(current + sep))) reject()
  const prefix=path+'/'
  const hasSources=(scope:string)=>db.prepare('SELECT 1 FROM library_sources WHERE root_id=? AND instr(relative_path,?)=1').get(rootId,scope)
  if (action === 'deleteEmpty') {
    if (hasSources(prefix)) reject()
    // rmdir also refuses hidden and unregistered entries. Never recursively remove the user's files.
    rmdirSync(current)
    return
  }
  if (action !== 'rename') reject()
  const next=join(dirname(current),part(request.name?.trim() ?? ''))
  unused(next)
  const nextPath=relative(base,next).split(sep).join('/')
  if (hasSources(nextPath+'/') || roots.some(r=>r.absolute_path===next || r.absolute_path.startsWith(next+sep))) reject()
  renameSync(current,next)
  try {
    transaction(()=>{
      for(const root of new Set([base,recorded])){
        const before=join(root,path), after=join(root,nextPath)
        rebaseLibraryPaths(db,before,after)
        rebaseProjectPaths(db,before,after)
      }
      db.prepare('UPDATE library_sources SET relative_path=? || substr(relative_path,length(?)+1) WHERE root_id=? AND instr(relative_path,?)=1')
        .run(nextPath+'/',prefix,rootId,prefix)
    })
  } catch(error) { renameSync(next,current); throw error }
}
