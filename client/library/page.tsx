import { useEffect, useRef, useState } from 'react'
import { IconFolderOpenOutlineRegular, IconSearchOutlineRegular, IconPinOutlineRegular,
  IconDeliverDocRegular, IconRefreshOutlineRegular, IconPlusOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaLibraryFileValue as File, AthenaLibraryListRequest as Query } from '@athena/contracts'
import type { LibraryPageProps,LibraryViewMode,LibraryRootView } from './types.ts'
import { Actions,type Action } from './actions.tsx'
import { Relations } from './relations.tsx'
import { FileButton,formatSize,type Translate } from './records.tsx'
import { useDirectory } from './use-directory.ts'
import { useCatalog } from './use-catalog.ts'
import ui from '../theme/page.module.css'
import css from './library.module.css'
export type * from './types.ts'

const formats = ['document','sheet','slides','pdf','image','text','other'] as const
const origins = {imported:'local',external:'external',work:'results',schedule:'schedule',chat:'chat'} as const

export function LibraryPage(props:LibraryPageProps) {
  const p=useDirectory(props)
  const {mode,labels:l,roots,store}=p
  const t:Translate=p.t??(key=>key)
  const catalog=useCatalog(p)
  const [action,set]=useState<Action>()
  const [layoutChoice,layout]=useState<boolean>()
  const grid=layoutChoice??(catalog.filters.format==='image')
  const [collapsed,collapse]=useState(false)
  const [nav,show]=useState(false)
  const [selection,select]=useState<File[]|null>(null)
  const [failed,fail]=useState(false)
  const [notice,notify]=useState('')
  const [pending,busy]=useState(false)
  const content=useRef<HTMLDivElement>(null)
  const folder=mode==='folders'
  const relations=mode==='work'||mode==='goal'
  const root=roots.find(r=>r.rootId===p.selectedRootId)
  const local=roots.find(r=>r.kind==='managed')
  const localFolder=folder&&root?.kind==='managed'
  const canOrganize=localFolder&&p.relativePath?.split('/')[0]!=='03_工作文件'
  const views={all:t('library.all'),recent:l.recent,pinned:t('library.pinned'),results:t('library.results'),
    work:l.work,goal:l.goals,manage:t('library.manage'),removed:t('library.removed'),folders:root?.name??l.folders}
  const entries=folder?p.entries.filter(e=>(e.kind==='directory'||root?.kind==='external')&&e.name.toLowerCase().includes(p.query.trim().toLowerCase())):[]
  const searchLabel=folder?t('library.searchFolder'):mode==='work'?t('library.searchWork'):mode==='goal'?t('library.searchGoal'):mode==='recent'?t('library.recentSearch'):l.search
  const filtered=!!(catalog.filters.format || catalog.filters.origin)
  const searching=!!(folder?p.query.trim():catalog.query.trim()) || !folder && filtered
  const empty=searching?t('library.noMatches'):mode==='pinned'?t('library.noPinned'):mode==='results'?t('library.noResults'):mode==='removed'?t('library.noRemoved'):(mode==='all'||canOrganize)
    ?t(p.canImportFile?'library.managedDesktop':'library.managedWeb'):l.emptyFiles
  const rows=folder?p.files:catalog.items
  const waiting=folder?p.loading:catalog.loading
  const isCatalog=!relations&&!folder&&mode!=='manage'
  const change=(next:LibraryViewMode)=>{
    show(false);select(null);fail(false);notify('');catalog.filter({});catalog.search('')
    p.onModeChange(next)
  }
  function openRoot(id:string){
    show(false);select(null);fail(false);catalog.search('')
    notify('');catalog.filter({});p.onSelectRoot(id)
  }
  useEffect(()=>{if(content.current)content.current.scrollTop=0;select(null)},[mode,folder?p.relativePath:null,folder?p.selectedRootId:null,catalog.query,catalog.filters])
  useEffect(()=>{show(false)},[mode])
  async function run(fn:()=>Promise<void>,reload=true){
    if(pending)return
    set(undefined);busy(true);fail(false);notify('')
    try{
      await fn()
      select(null)
      if(reload){
        if(folder)p.onOpenDirectory(p.relativePath??'')
        else catalog.refresh()
      }
    }
    catch(error){if(error instanceof Error&&error.message==='reconnect')notify(t('library.relinkError'));else fail(true)}finally{busy(false)}
  }
  useEffect(() => {
    if (mode !== 'manage' || !store?.refreshRoots) return
    let active = true
    void store.refreshRoots().catch(() => { if (active) fail(true) })
    return () => { active = false }
  }, [mode,store,p.revision])
  const organize=(files:readonly File[],operation:'pin'|'unpin'|'remove'|'restore')=>{
    if(store)void run(()=>store.organize({fileIds:files.map(file=>file.fileId),action:operation}))
  }
  const attempt=useRef(0)
  useEffect(()=>()=>{attempt.current++},[mode,folder?p.selectedRootId:null,folder?p.relativePath:null])
  function check(files:readonly File[], proceed:(selected:readonly File[])=>void) {
    if (mode==='results' || !store?.checkSource || !files.some(f=>f.sourceKind==='external' && f.rootId && !f.removedAt)) {
      proceed(files)
      return
    }
    const id=++attempt.current
    busy(true)
    const selected=[...files]
    async function next(start:number) {
      try {
        for(let index=start;index<selected.length;index++){
          const f=selected[index]!
          if(f.sourceKind!=='external'||!f.rootId||!f.relativePath||f.removedAt) continue
          const checked=await store!.checkSource(f).catch(()=>undefined)
          if(id!==attempt.current)return
          if(!checked || checked.sourceChange){
            set({kind:'chooseVersion',file:f,changed:checked?.sourceChange==='changed',
              resume:file=>{selected[index]=file;void next(index+1)}})
            return
          }
        }
        if(id===attempt.current)proceed(selected)
      } finally { busy(false) }
    }
    void next(0)
  }
  const join=(files:readonly File[],prompt?:string)=>{
    if(files.some(f=>f.supported===false||f.kind==='unsupported')){set({kind:'joinError'});return}
    check(files,chosen=>{p.onJoin?.(chosen,prompt);select(null)})
  }
  const tile=(file:File,recent=false)=><FileButton key={file.fileId} file={file} store={store} t={t} roots={roots} card={recent||grid} recent={recent||mode==='recent'} results={mode==='results'}
    selected={selection?.some(v=>v.fileId===file.fileId)}
    open={()=>{
      if(pending)return
      if(!selection){check([file],([chosen])=>{if(chosen)p.onOpenLinkedFile(chosen.fileId,chosen.currentVersionId)});return}
      if(selection.length>=500&&!selection.some(f=>f.fileId===file.fileId)){notify(t('library.batchSize'));return}
      select(selection.some(f=>f.fileId===file.fileId)?selection.filter(f=>f.fileId!==file.fileId):[...selection,file])
    }} {...selection||recent?{}:{more:()=>set({kind:'more',file})}}/>
  const moreRoot=(r:LibraryRootView)=><button className={css.rootMore}
    aria-label={t('library.more')+' · '+r.name} title={t('library.more')} aria-haspopup="dialog"
    disabled={pending} onClick={()=>set({kind:'folderMenu',root:r})}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
      {[3,9,15].map(x=><circle key={x} cx={x} cy="9" r="1.45"/>)}</svg>
  </button>
  const item=(id:LibraryViewMode)=><button key={id} aria-current={mode===id?'page':undefined} onClick={()=>change(id)}>
    {id==='pinned'?<IconPinOutlineRegular size={17}/>:id==='all'?<IconDeliverDocRegular size={17}/>:<Glyph id={id}/>} {views[id]}</button>
  return <section className={ui.page+' '+css.page}
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
    onDrop={e=>{
      e.preventDefault()
      if(action||pending)return
      const bridge=(window as Window & {__DSH_HOST_PATHS__?:{pathFor:(file:globalThis.File)=>string}}).__DSH_HOST_PATHS__
      const items=Array.from(e.dataTransfer.items).filter(item=>item.kind==='file').flatMap(item=>{
        const file=item.getAsFile()
        const path=file&&bridge?.pathFor(file)
        return path&&file?[{path,name:file.name,folder:item.webkitGetAsEntry?.()?.isDirectory===true}]:[]
      })
      if(items.length)set({kind:'drop',items})
      else notify(t('library.dropUnavailable'))
    }}
    onKeyDown={e=>{if(e.key==='Escape'){show(false);select(null)}}}>
    <div className={css.layout}>
      {nav&&<button aria-label={t('library.cancel')} onClick={()=>show(false)} className={css.scrim}/>}
      <aside className={css.nav} data-open={nav}>
        <h1>{l.title}</h1>
        <label className={css.search}><IconSearchOutlineRegular size={17}/>
          <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={folder?p.query:catalog.query}
            onKeyDown={e=>{if(e.key==='Enter')show(false)}}
            onChange={e=>{if(folder)p.onQueryChange(e.target.value);else{if(mode==='manage')change('all');catalog.search(e.target.value)}}}/>
        </label>
        {item('all')}{item('pinned')}{item('results')}
        <div className={css.group}>{t('library.related')}</div>
        {item('work')}{item('goal')}
        <div className={css.group}>{l.folders}<button aria-label={l.attachFolder} disabled={!p.canAttachFolder} onClick={()=>set({kind:'attach'})}><IconPlusOutlineRegular size={16}/></button></div>
        {!p.canAttachFolder&&<small className={css.pickerHint}>{t('library.folderUnavailable')}</small>}
        {roots.filter(r=>!r.sidebarHidden).map(r=><div key={r.rootId} className={css.rootRow}
          onContextMenu={e=>{if(!pending){e.preventDefault();set({kind:'folderMenu',root:r})}}}>
          <button title={r.displayPath} aria-current={folder&&r.rootId===p.selectedRootId?'page':undefined}
          onClick={()=>openRoot(r.rootId)}><IconFolderOpenOutlineRegular size={17}/><span>{r.name}</span>
          {r.status==='offline'&&<em>{t('library.offline')}</em>}</button>{moreRoot(r)}</div>)}
        <div className={css.bottom}>{item('manage')}</div>
      </aside>
      <div ref={content} className={css.content}>
        <header className={css.heading}>
          <button className={css.menu} aria-label={t('library.menu')} onClick={()=>show(true)}><Glyph id="list"/></button>
          <div className={css.pageTitle}><h1 title={views[mode]}>{views[mode]}</h1>{folder&&root&&moreRoot(root)}</div>
          {mode==='manage'?<button className={ui.primary} disabled={!p.canAttachFolder} onClick={()=>set({kind:'attach'})}>＋ {l.attachFolder}</button>:<>
            <button className={css.create} disabled={pending} onClick={()=>set({kind:'create',files:selection??[]})}><Glyph id="create"/>{t('library.create')}</button>
            <button className={ui.primary} onClick={()=>set({kind:'add'})}>＋ {t('library.add')}</button></>}
        </header>
        {pending&&<p role="status" className={ui.loading}>{l.loading}</p>}
        {notice&&<p role="status" className={ui.error}>{notice}</p>}
        {(failed||p.error||isCatalog&&catalog.error)&&<p role="alert" className={ui.error}>{l.error}</p>}
        {mode==='manage'?<div className={css.manage}>
          {!p.canAttachFolder&&<p className={css.pickerHint}>{t('library.folderUnavailable')}</p>}
          <h2>{t('library.storage')}</h2>
          <div className={css.storage}><div className={css.heading}><strong>{local?.name}</strong>
              {local&&<><button onClick={()=>openRoot(local.rootId)}>{l.artifactOpen}</button>
                {local.sidebarHidden&&<button onClick={()=>store&&run(()=>store.editManaged({action:'show'}),false)}>{t('library.showRoot')}</button>}
                {moreRoot(local)}</>}</div>
            <p>{local?.displayPath}</p>
            <div className={css.pathRow}><button onClick={p.onMove}>{t('library.moveRoot')}</button></div>
            <p>{t('library.saved')}　{formatSize(local?.totalVersionBytes??0)}</p></div>
          <div className={css.heading}><h2>{t('library.externalRoots')}</h2>
            <button disabled={pending} onClick={()=>store&&run(()=>store.refreshRoots())}><IconRefreshOutlineRegular size={15}/>{t('library.check')}</button>
          </div><p>{t('library.attachHint')}</p>
          {!roots.some(r=>r.kind==='external')&&<p className={ui.empty}>{t('library.noRoots')}</p>}
          {roots.filter(r=>r.kind==='external').map(r=><div className={css.location} key={r.rootId}>
            <IconFolderOpenOutlineRegular size={21}/><button className={css.locationName} onClick={()=>openRoot(r.rootId)}>
              {r.name}<small title={r.displayPath}>{r.displayPath}</small>
              <small>{r.unavailableReason?t(r.unavailableReason==='permission'?'library.permission':r.unavailableReason==='redirected'?'library.redirected':'library.moved'):r.status==='offline'?t('library.offline'):t('library.readOnly')} · {r.savedFiles??0} {t('library.fileCount')} · {formatSize(r.savedBytes??0)}</small>
              {r.lastCheckedAt&&<small>{t('library.checked')} · {new Date(r.lastCheckedAt).toLocaleString()}</small>}</button>
            {r.status==='offline'?<button disabled={!p.canAttachFolder} onClick={()=>set({kind:'reconnect',root:r})}>{t('library.reattach')}</button>
              :<button onClick={()=>openRoot(r.rootId)}>{l.artifactOpen}</button>}
            {moreRoot(r)}</div>)}
          <button onClick={()=>change('removed')}>{views.removed} ›</button>
        </div>:relations?<Relations p={p} t={t} query={catalog.query}/>:<>
          {mode==='all'&&!searching&&catalog.recent.length>0&&<div className={css.recent}>
            <div className={css.heading}><button className={css.fold} aria-expanded={!collapsed} onClick={()=>collapse(!collapsed)}>{l.recent} {collapsed?'›':'⌄'}</button>
              <button onClick={()=>change('recent')}>{t('library.seeAll')} ›</button></div>
            {!collapsed&&<div className={css.cards}>{catalog.recent.map(f=>tile(f,true))}</div>}
          </div>}
          {folder&&<div className={css.crumbs}>
            <button onClick={()=>p.onOpenDirectory('')}>{views.folders}</button>
            {p.relativePath?.split('/').filter(Boolean).map((part,i,parts)=><button key={i} onClick={()=>p.onOpenDirectory(parts.slice(0,i+1).join('/'))}> / {part}</button>)}
            {root?.kind==='external'&&<small>{root.unavailableReason==='permission'?t('library.permission'):root.status==='offline'?l.missing:t('library.readOnly')}</small>}
          </div>}
          {canOrganize&&!selection&&!p.canImportFile&&(searching||entries.length>0||rows.length>0)&&<p className={css.pickerHint}>{t('library.notAvailable')}</p>}
          {localFolder&&!canOrganize&&<p>{t('library.workFolderHint')}</p>}
          <div className={css.bar} data-selecting={!!selection}>
            {selection?<><strong>{selection.length} {t('library.selectFiles')}</strong><span/>
              <button disabled={!selection.length||pending} onClick={()=>organize(selection,mode==='pinned'?'unpin':'pin')}>{mode==='pinned'?t('library.unpin'):t('library.pin')}</button>
              <button className={ui.primary} disabled={!selection.length||pending} onClick={()=>join(selection)}>{t('library.join')}</button>
              <button onClick={()=>select(null)}>{t('library.cancel')}</button></>:<>
              {canOrganize&&<>
                <button disabled={pending} onClick={()=>set({kind:'newDirectory',path:p.relativePath??''})}>＋ {t('library.newFolder')}</button>
                <button disabled={pending||!p.canImportFile} onClick={()=>set({kind:'copy'})}>{t('library.importHere')}</button>
              </>}
              {!folder&&<>
                <select aria-label={t('library.allTypes')} value={catalog.filters.format??''} onChange={e=>{
                  const {format,...other}=catalog.filters
                  catalog.filter(e.target.value?{...other,format:e.target.value as NonNullable<Query['format']>}:other)
                }}><option value="">{t('library.allTypes')}</option>{formats.map(id=><option key={id} value={id}>{t(`library.${id}`)}</option>)}</select>
                {mode!=='results'&&<select aria-label={t('library.allSources')} value={catalog.filters.origin??''} onChange={e=>{
                  const {origin,...other}=catalog.filters
                  catalog.filter(e.target.value?{...other,origin:e.target.value as NonNullable<Query['origin']>}:other)
                }}><option value="">{t('library.allSources')}</option>{Object.entries(origins).map(([id,key])=><option key={id} value={id}>{t(`library.${key}`)}</option>)}</select>}
                {mode!=='recent'&&<select aria-label={t('library.updated')} value={catalog.filters.sort??'updated'} onChange={e=>catalog.filter({...catalog.filters,sort:e.target.value as NonNullable<Query['sort']>})}>
                  {(['updated','used','created','name'] as const).map(key=><option key={key} value={key}>{t(`library.${key}`)}</option>)}</select>}
              </>}
              <span/>
              <button aria-label={l.refresh} title={folder?t('library.refreshFolder'):l.refresh} onClick={()=>folder?p.onRefresh():catalog.refresh()}><IconRefreshOutlineRegular size={16}/></button>
              {mode!=='removed'&&<button onClick={()=>select([])}>{t('library.select')}</button>}
              <div>{(['list','grid'] as const).map(key=><button key={key} aria-label={t(`library.${key}`)} aria-pressed={grid===(key==='grid')} onClick={()=>layout(key==='grid')}><Glyph id={key}/></button>)}</div>
            </>}
          </div>
          {searching&&<div className={css.scope}><span>{[views[mode],folder?p.query:catalog.query].filter(Boolean).join(' · ')}</span>
            <button onClick={()=>{if(folder)p.onQueryChange('');else{catalog.search('');catalog.filter({})}}}>{t('library.clearFilters')}</button>
          </div>}
          {!grid&&rows.length>0&&<div className={css.columns}><span>{t('library.name')}</span><span>{l.origin}</span><span>{mode==='recent'?l.recent:mode==='results'?t('library.deliveryStatus'):t('library.updated')}</span></div>}
          {entries.map(entry=><div key={entry.relativePath} className={css.directoryRow}
            onContextMenu={e=>{if(localFolder&&!pending){e.preventDefault();set({kind:'directoryMenu',path:entry.relativePath})}}}>
            <button className={css.entry} disabled={entry.kind==='unsupported'||!!selection&&entry.kind!=='directory'}
            onClick={()=>entry.kind==='directory'?p.onOpenDirectory(entry.relativePath):root&&set({kind:'save',root,path:entry.relativePath,name:entry.name})}>
            {entry.kind==='directory'?<IconFolderOpenOutlineRegular size={20}/>:<IconDeliverDocRegular size={20}/>}
            {entry.name}{entry.kind==='unsupported'&&<small>{l.unsupported}</small>}</button>
            {localFolder&&<button className={css.rootMore} aria-label={t('library.more')+' · '+entry.name} disabled={pending}
              onClick={()=>set({kind:'directoryMenu',path:entry.relativePath})}>•••</button>}
          </div>)}
          <div className={grid?css.cards:undefined}>{rows.map(f=>tile(f))}</div>
          {waiting?<p className={ui.loading}>{l.loading}</p>:!entries.length&&!rows.length&&!p.error&&!catalog.error&&<p className={ui.empty}>{empty}</p>}
          {(folder?p.hasMore:catalog.cursor)&&<button disabled={waiting} onClick={()=>folder?p.onLoadMore():void catalog.load(true)}>{l.loadMore}</button>}
        </>}
      </div>
    </div>
    {action&&<Actions p={p} t={t} action={action} set={set} run={run} join={join} organize={organize}/>}
  </section>
}

function Glyph({id}:{id:string}) {
  const shapes:Record<string,string>={
    work:'M3 6h18v14H3z M8 6V3h8v3 M3 12h18 M12 11v3',
    goal:'M12 2a10 10 0 1 0 .01 0 M12 7a5 5 0 1 0 .01 0 M12 12h.01',
    manage:'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h3m4 0h9 M9 4h4v4H9z M14 10h4v4h-4z M7 16h4v4H7z',
    list:'M4 6h16M4 12h16M4 18h11',grid:'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
    create:'M10 4Q10 12 19 13Q10 14 10 22Q9 14 1 13Q9 12 10 4Z M18 2v6m-3-3h6',
  }
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[id]??'M3 4h18v5H3z M5 9v11h14V9 M10 13h4'}/></svg>
}
