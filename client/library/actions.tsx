import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconCloseOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaLibraryFileValue as File } from '@athena/contracts'
import type { LibraryPageProps, LibraryRootView } from './types.ts'
import { formatSize, type Translate } from './records.tsx'
import { ConfirmDialog } from '../theme/confirm-dialog.tsx'
import { EditorDialog } from '../theme/editor-dialog.tsx'
import ui from '../theme/page.module.css'
import modal from '../theme/modal.module.css'
import css from './library.module.css'

export type Action = {kind:'create';files:readonly File[]}
  | {kind:'chooseVersion';file:File;changed:boolean;resume:(f:File)=>void}
  | {kind:'add'|'attach'|'copy'|'joinError'}
  | {kind:'more'|'update'|'remove'; file:File}
  | {kind:'newDirectory'|'directoryMenu'|'renameDirectory'|'deleteDirectory';path:string}
  | {kind:'moveFile';file:File}
  | {kind:'detach'|'reconnect'|'folderMenu'|'renameFolder'|'editFolder';root:LibraryRootView}
  | {kind:'drop';items:{name:string;path:string;folder:boolean}[]}
  | {kind:'save';root:LibraryRootView;path:string;name:string}

function Dialog({title,close,children,t,actions}:{title:string;close:()=>void;children:ReactNode;t:Translate;actions?:ReactNode}) {
  const ref = useRef<HTMLElement>(null)
  const heading = useId()
  useModalLayer(ref,true,close)
  return createPortal(<div className={ui.backdrop} onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <section role="dialog" aria-modal="true" aria-labelledby={heading} ref={ref} className={ui.dialog+' '+modal.frame}>
      <header className={modal.header}>
        <h2 id={heading}>{title}</h2>
        {!actions&&<button type="button" aria-label={t('reply.close')} className={modal.close} onClick={close}>
          <IconCloseOutlineRegular size={18}/></button>}
      </header>
      <div className={modal.body+' '+css.choices}>{children}</div>
      {actions&&<footer className={modal.footer}>
        <button type="button" data-modal-autofocus onClick={close}>{t('library.cancel')}</button>
        {actions}
      </footer>}
    </section>
  </div>,document.body)
}

export function Actions({p,t,action,set,run,join,organize}:{
  p:LibraryPageProps;t:Translate;action:Action;set:(a?:Action)=>void;run:(fn:()=>Promise<void>,reload?:boolean)=>void
  join:(files:readonly File[],prompt?:string)=>void;organize:(files:readonly File[],action:'pin'|'unpin'|'remove'|'restore')=>void
}) {
  const close=()=>set()
  const {labels:l,store}=p
  const local=p.roots.find(root=>root.kind==='managed')
  const target=p.mode==='folders'&&local&&p.selectedRootId===local.rootId&&p.relativePath?.split('/')[0]!=='03_工作文件'
    ? p.relativePath??'' : undefined
  const dialog=(title:string,body:ReactNode,actions?:ReactNode)=>
    <Dialog key={action.kind} title={title} close={close} t={t} actions={actions}>{body}</Dialog>
  const menu=(name:string,body:ReactNode)=>dialog(t('library.more'),<>
    <strong className={css.itemName}>{name}</strong>{body}
  </>)
  const confirm=(title:string,info:ReactNode,label:string,fn:()=>void)=>dialog(title,info,
    <button className={modal.primary} onClick={()=>{close();fn()}}>{label}</button>)
  const details=(name:string,hint:string)=><><strong className={css.itemName}>{name}</strong><p>{hint}</p></>
  switch(action.kind){
    case 'drop':return confirm(t('library.drop'),details(action.items.map(i=>i.name).join(' · '),t('library.dropHint')),t('library.add'),()=>run(async()=>{
      if(!store)return
      for(const item of action.items) {
        if(item.folder) { if(!await store.attachRoot(item.path))throw new Error('attach') }
        else { await store.importFile(item.path,target); if(store.getSnapshot().error)throw new Error('import') }
      }
      if(target===undefined)p.onModeChange('all')
    }))
    case 'reconnect':return confirm(t('library.reattach'),details(action.root.name,t('library.relinkHint')),t('library.choose'),()=>run(async()=>{
      if(!await p.onReconnect?.(action.root.rootId))throw new Error('reconnect')
    },false))
    case 'joinError':return dialog(t('library.join'),<p>{t('library.unsupportedRef')}</p>)
    case 'chooseVersion':return dialog(t('library.version'),details(action.file.name,t(action.changed?'library.changedHint':'library.checkFailed')),<>
      <button className={action.changed?undefined:modal.primary} onClick={()=>{close();action.resume(action.file)}}>{t('library.savedCopy')}</button>
      {action.changed&&<button className={modal.primary} onClick={()=>run(async()=>{
        const {rootId,relativePath}=action.file
        if(rootId&&relativePath&&store)action.resume(await store.adopt(rootId,relativePath))
      })}>{t('library.newCopy')}</button>}
    </>)
    case 'create':return dialog(t('library.create'),<>
      {action.files.length>0&&<p>{t('library.fromSelection')} · {action.files.map(file=>file.name).join('、')}</p>}
      <p>{t('library.pickNote')}</p>
      {(['askDoc','askSheet','askSlides'] as const).map((key,i)=><button key={key} onClick={()=>{close();join(action.files,t(`library.${key}`))}}>
        {i===0?t('library.document'):i===1?t('library.sheet'):t('library.slides')}</button>)}</>)
    case 'add':return dialog(t('library.add'),<>
      <button disabled={!p.canImportFile} onClick={()=>set({kind:'copy'})}>{target===undefined?l.importFile:t('library.importHere')}<small>{t(!p.canImportFile?'library.notAvailable':target===undefined?'library.copyHint':'library.importHint')}</small></button>
      <button disabled={!p.canAttachFolder} onClick={()=>set({kind:'attach'})}>{l.attachFolder}<small>{t(p.canAttachFolder?'library.attachHint':'library.folderUnavailable')}</small></button></>)
    case 'attach':return confirm(l.attachFolder,<p>{t('library.attachHint')}</p>,t('library.choose'),p.onPickRoot)
    case 'copy':return confirm(target===undefined?l.importFile:t('library.importHere'),
      target===undefined?<p>{t('library.copyHint')}</p>:details([local?.name,target].filter(Boolean).join(' / '),t('library.importHint')),l.importFile,()=>p.onPickFile(target))
    case 'directoryMenu':{
      const {path}=action
      if(path.split('/')[0]==='03_工作文件')return menu(path,<>
        <p>{t('library.workFolderHint')}</p>
        <button onClick={()=>{close();p.onModeChange('work')}}>{l.work}</button>
      </>)
      return menu(path,<>
        {path==='00_待整理'&&<p>{t('library.inboxHint')}</p>}
        <button onClick={()=>{close();p.onOpenDirectory(path)}}>{l.artifactOpen}</button>
        <button onClick={()=>set({kind:'newDirectory',path})}>{t('library.newFolder')}</button>
        {path!=='00_待整理'&&<>
          <button onClick={()=>set({kind:'renameDirectory',path})}>{t('library.renameFolder')}</button>
          <button className={css.warning} onClick={()=>set({kind:'deleteDirectory',path})}>{t('library.deleteDirectory')}</button>
        </>}
      </>)
    }
    case 'newDirectory':
    case 'renameDirectory':
    case 'deleteDirectory':
    case 'moveFile':return local&&<LocalEditor p={p} t={t} action={action} local={local} close={close}/>
    case 'folderMenu':{
      const {root}=action
      if(root.kind==='managed')return menu(root.name,<>
        <p>{root.displayPath} · {formatSize(root.totalVersionBytes??0)}</p>
        <button onClick={()=>set({kind:'renameFolder',root})}>{t('library.renameFolder')}</button>
        {root.customLabel&&<button onClick={()=>store&&run(()=>store.editManaged({action:'reset'}),false)}>{t('library.resetRoot')}</button>}
        <button onClick={()=>set({kind:'newDirectory',path:''})}>{t('library.newFolder')}</button>
        <button onClick={()=>{close();p.onMove?.()}}>{t('library.moveRoot')}</button>
        <button onClick={()=>store&&run(()=>store.editManaged({action:root.sidebarHidden?'show':'hide'}),false)}>
          {t(root.sidebarHidden?'library.showRoot':'library.hideRoot')}<small>{t('library.localHint')}</small></button>
      </>)
      return menu(root.name,<>
        <p>{root.displayPath}</p>
        <button onClick={()=>set({kind:'renameFolder',root})}>{t('library.renameFolder')}</button>
        <button onClick={()=>set({kind:'editFolder',root})}>{t('library.editFolder')}</button>
        {root.status==='offline'&&<button disabled={!p.canAttachFolder} onClick={()=>set({kind:'reconnect',root})}>{t('library.reattach')}</button>}
        {root.status==='offline'&&!p.canAttachFolder&&<p>{t('library.folderUnavailable')}</p>}
        <button className={css.warning} onClick={()=>set({kind:'detach',root})}>{t('library.removeFolder')}</button>
      </>)
    }
    case 'renameFolder':
    case 'editFolder':return <FolderEditor p={p} t={t} root={action.root} edit={action.kind==='editFolder'} close={close}/>
    case 'detach':return <ConfirmDialog t={t} title={t('library.removeFolder')} target={action.root.name}
      cancel={t('library.cancel')} confirm={t('library.removeFolder')} onClose={close}
      onConfirm={()=>{run(async()=>{await p.onDetachRoot(action.root.rootId)},false)}}>
      <p>{t('library.detachHint')} {formatSize(action.root.savedBytes??0)}</p>
      <small>{action.root.displayPath}</small>
    </ConfirmDialog>
    case 'save':return confirm(t('library.save'),details(action.name,t('library.saveHint')),t('library.save'),()=>run(async()=>{
      if(!store)return
      const file=await store.adopt(action.root.rootId,action.path)
      p.onOpenLinkedFile(file.fileId,file.currentVersionId)
    }))
    case 'remove':return <ConfirmDialog t={t} title={t('library.remove')} target={action.file.name}
      cancel={t('library.cancel')} confirm={t('library.remove')} onClose={close}
      onConfirm={()=>{organize([action.file],'remove')}}>
      <p>{t('library.removeHint')}</p>
    </ConfirmDialog>
    case 'update':return confirm(t('library.adopt'),details(action.file.name,t('library.adoptHint')),t('library.adopt'),()=>run(async()=>{
      const {rootId,relativePath}=action.file
      if(rootId && relativePath)await store?.adopt(rootId,relativePath)
    }))
    case 'more':{
      const f=action.file
      return menu(f.name,<>
        <p>{formatSize(f.bytes??0)} · {f.displayPath}</p>
        {f.sourcePath && f.sourcePath!==f.displayPath && <p>{l.origin}　{f.sourcePath}</p>}
        {f.workId&&f.workTitle&&<button onClick={()=>{close();p.onOpenRelatedWork(f.workId!)}}>{t('library.workSource')} · {f.workTitle} ›</button>}
        {f.supported===false&&<p>{t('library.previewOnly')}</p>}
        {f.sourceStatus==='missing'&&<p>{l.missing}</p>}
        {f.removedAt ? <button onClick={()=>organize([f],'restore')}>{t('library.restore')}</button> : <>
          {f.sourceChange==='changed'&&f.rootId&&<button onClick={()=>set({kind:'update',file:f})}>{t('library.adopt')}</button>}
          {local&&f.rootId===local.rootId&&f.sourceKind==='imported'&&<button onClick={()=>set({kind:'moveFile',file:f})}>{t('library.moveFile')}</button>}
          <button onClick={()=>organize([f],f.pinnedAt?'unpin':'pin')}>{f.pinnedAt?t('library.unpin'):t('library.pin')}</button>
          <button disabled={f.supported===false||f.kind==='unsupported'} onClick={()=>{close();join([f])}}>{t('library.join')}</button>
          <button className={css.warning} onClick={()=>set({kind:'remove',file:f})}>{t('library.remove')}</button>
        </>}
      </>)
    }
  }
}

function FolderEditor({p,t,root,edit,close}:{
  p:LibraryPageProps;t:Translate;root:LibraryRootView;edit:boolean;close:()=>void
}) {
  const [name,setName]=useState(root.name)
  const [path,setPath]=useState(root.displayPath)
  const [error,setError]=useState('')
  const [pending,setPending]=useState(false)
  const displayName=name.trim()
  const changed=path!==root.displayPath
  const canSave=!!p.store && !pending && !!displayName && (changed || displayName!==root.name)
  async function pick(){
    setError('')
    try {
      const next=await p.pickRootPath?.()
      if(next)setPath(next)
    } catch { setError(t('library.error.pickFolder')) }
  }
  async function submit(){
    if(!canSave || !p.store)return
    setPending(true)
    setError('')
    try {
      if(root.kind==='managed')await p.store.editManaged({action:'label',name:displayName})
      else await p.store.updateRoot({rootId:root.rootId,displayName,...changed?{sourcePath:path}:{}})
      close()
    } catch {
      setError(t(changed?'library.locationError':'library.folderSaveError'))
      setPending(false)
    }
  }
  return <EditorDialog title={t(edit?'library.editFolder':'library.renameFolder')} fields={css.folderForm}
    cancel={t('library.cancel')} submit={pending?p.labels.loading:t('library.folderSave')} busy={pending}
    disabled={!canSave} error={error} onCancel={close} onSubmit={()=>void submit()}>
      <label>{t('library.folderName')}
        <input data-modal-autofocus required maxLength={128} value={name} onFocus={e=>e.currentTarget.select()}
          disabled={pending} onChange={e=>{setName(e.target.value);setError('')}}/>
      </label>
      <p>{t('library.nameHint')}</p>
      {edit&&<>
        <div className={css.pathRow}><span>{p.labels.location}</span>
          <button type="button" disabled={pending||!p.canAttachFolder||!p.pickRootPath} onClick={()=>void pick()}>{t('library.changeLocation')}</button>
        </div>
        <strong className={modal.target}>{path}</strong>
        <p>{t(p.canAttachFolder&&p.pickRootPath?'library.locationHint':'library.folderUnavailable')}</p>
      </>}
  </EditorDialog>
}

type LocalAction = Extract<Action,{kind:'newDirectory'|'renameDirectory'|'deleteDirectory'|'directoryMenu'|'moveFile'}>
function LocalEditor({p,t,action,local,close}:{
  p:LibraryPageProps;t:Translate;action:LocalAction;local:LibraryRootView;close:()=>void
}){
  const moving=action.kind==='moveFile'
  const remove=action.kind==='deleteDirectory'
  const rename=action.kind==='renameDirectory'
  const [path,setPath]=useState(moving?'':action.path)
  const original=rename?path.split('/').at(-1)??'':''
  const [name,setName]=useState(original)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState(false)
  const [loading,setLoading]=useState(moving)
  const [children,setChildren]=useState<string[]>([])
  const [cursor,setCursor]=useState<string>()
  const [next,setNext]=useState<string>()
  const title=t(moving?'library.moveFile':remove?'library.deleteDirectory':rename?'library.renameFolder':'library.newFolder')
  const store=p.store
  useEffect(()=>{
    if(!moving||!store)return
    let alive=true
    setLoading(true)
    setError(false)
    if(!cursor)setChildren([])
    void store.managedChildren(path,cursor).then(page=>{
      if(!alive)return
      const names=page.items.filter(entry=>entry.kind==='directory'&&!entry.name.startsWith('.')&&entry.relativePath!=='03_工作文件').map(entry=>entry.name)
      setChildren(old=>cursor?[...old,...names]:names)
      setNext(page.nextCursor)
    }).catch(()=>{if(alive)setError(true)}).finally(()=>{if(alive)setLoading(false)})
    return ()=>{alive=false}
  },[store,path,moving,cursor])
  const navigate=(nextPath:string)=>{setCursor(undefined);setPath(nextPath)}
  const source=moving?action.file.relativePath?.split('/').slice(0,-1).join('/'):undefined
  const disabled=pending||!store||loading||(moving?source===path:!remove&&(!name.trim()||name.trim()===original))
  async function save(){
    if(disabled||!store)return
    setPending(true)
    setError(false)
    try{
      await store.editManaged(moving?{action:'moveFile',relativePath:path,fileId:action.file.fileId}
        :remove?{action:'deleteEmpty',relativePath:path}:{action:rename?'rename':'create',relativePath:path,name:name.trim()})
      if(p.mode==='folders'&&p.selectedRootId===local.rootId){
        p.onOpenDirectory(action.kind==='newDirectory'?path:p.relativePath??'')
      } else if(action.kind==='newDirectory')p.onSelectRoot(local.rootId)
      close()
    }catch{setPending(false);setError(true)}
  }
  return <EditorDialog title={title} fields={css.folderForm} cancel={t('library.cancel')} destructive={remove}
    submit={pending?p.labels.loading:t(moving?'library.moveHere':remove?'library.deleteDirectory':'library.folderSave')}
    busy={pending} disabled={disabled} error={error?t(remove?'library.deleteError':'library.directoryError'):undefined}
    onCancel={close} onSubmit={()=>void save()}>
      {moving&&<><strong>{action.file.name}</strong><p>{t('library.moveHint')}</p></>}
      <strong className={modal.target}>{[local.name,path].filter(Boolean).join(' / ')}</strong>
      {moving?<div className={css.destinations}>
        {path&&<button type="button" disabled={pending} onClick={()=>navigate(path.split('/').slice(0,-1).join('/'))}>‹ {p.labels.parent}</button>}
        {children.map(child=><button type="button" key={child} disabled={pending||loading} onClick={()=>navigate([path,child].filter(Boolean).join('/'))}>{child} ›</button>)}
        {loading?<p>{p.labels.loading}</p>:next&&<button type="button" disabled={pending} onClick={()=>setCursor(next)}>{p.labels.loadMore}</button>}
      </div>:remove?<p>{t('library.deleteHint')}</p>:<>
        <label>{t('library.directoryName')}<input data-modal-autofocus required maxLength={100} value={name}
          disabled={pending} onChange={e=>{setName(e.target.value);setError(false)}} onFocus={e=>e.currentTarget.select()}/></label>
        {rename&&<p>{t('library.directoryHint')}</p>}
      </>}
  </EditorDialog>
}
