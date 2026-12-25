/**
 * Bind only the transport error type imported by the two library modules.
 * Folder relocation and the DSH gateway never run in the isolated lab.
 * The file catalog, immutable blobs and integrity checks are Athena's LibraryStore.
 */
import {registerHooks} from 'node:module'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

const bindings = new Set(['store.ts','relocate.ts'].map(name=>new URL('../../../service/library/'+name,import.meta.url).href))
const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==='@athena/platform/typert-protocol'&&bindings.has(context.parentURL)){
    return {shortCircuit:true,url:new URL('./transport-error.mjs',import.meta.url).href}
  }
  return next(specifier,context)
}})
let LibraryStore
try {({LibraryStore}=await import('../../../service/library/store.ts'))}
finally {hook.deregister()}

const drafts=[
  '周二 · 核实需求\n周四 · 提交方案\n周五 · 电话回访',
  '周二 · 核实需求 · 林知夏\n周四 · 提交方案 · 陈予安\n周五 · 电话回访 · 周岚\n\n本版已补充每项工作的负责人。',
]

export async function fixtureLibrary(db,store){
  const directory=await mkdtemp(join(tmpdir(),'athena-android-lab-'))
  const close=()=>rm(directory,{recursive:true,force:true})
  try {
    const library=new LibraryStore(db,join(directory,'managed'),store)
    const input=join(directory,'回访安排.txt')
    const versions=[]
    // Prepare both fixtures before handling requests. A v1 review must open the exact
    // submitted version even though the file library already has a newer working copy.
    for(const draft of drafts){
      await writeFile(input,draft,{mode:0o600})
      const {file,version}=await library.importFile(input)
      versions.push({fileId:file.fileId,versionId:version.versionId,number:version.versionNumber})
    }
    if(versions[0].fileId!==versions[1].fileId||versions.some((v,i)=>v.number!==i+1))throw new Error('Invalid sample file versions')
    return {library,versions,close}
  }catch(error){await close();throw error}
}
