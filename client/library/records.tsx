import { useEffect,useRef,useState } from 'react'
import type { AthenaLibraryFileValue as File } from '@athena/contracts'
import { IconPinOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { LibraryPageProps } from './types.ts'
import css from './library.module.css'

export type Translate = NonNullable<LibraryPageProps['t']>
export function formatSize(value: number) {
  if (value < 1024) return value + ' B'
  const scale = Math.min(3, Math.floor(Math.log(value) / Math.log(1024)))
  return (value / 1024 ** scale).toFixed(1) + ' ' + ['B','KB','MB','GB'][scale]
}
function icon(file: File) {
  const ext = file.name.split('.').pop()?.toUpperCase() ?? ''
  if (/^DOCX?$/.test(ext)) return ['W','word']
  if (/^(XLSX?|CSV|TSV)$/.test(ext)) return ['X','sheet']
  if (/^PPTX?$/.test(ext)) return ['P','slides']
  if (ext === 'PDF') return ['PDF','pdf']
  return [file.kind === 'image' ? 'IMG' : ext.slice(0,4),file.kind]
}

export function FileButton({file,store,roots,t,card,selected,open,more,recent,results}: {
  file: File; store: LibraryPageProps['store']; roots: LibraryPageProps['roots']; t: Translate; card: boolean; selected?: boolean | undefined
  open: () => void; more?: () => void; recent?: boolean; results?: boolean
}) {
  const [mark,tone] = icon(file)
  const root = roots.find(r=>r.rootId===file.rootId)
  const path = file.relativePath?.split('/').slice(0,-1).join('/')
  const parent = file.sourcePath?.split(/[\\/]/).at(-2)
  const source = file.origin === 'work' ? file.workTitle || t('library.results')
    : file.origin === 'schedule' ? t('library.schedule') : file.origin === 'chat' ? t('library.chat')
      : file.sourceKind === 'external' ? [root?.name || t('library.external'),path].filter(Boolean).join(' / ')
        : [root?.name ?? t('library.local'),path || parent].filter(Boolean).join(' · ')
  const suffix = /^(.*)(\.[a-z0-9]{1,9})$/i.exec(file.name)
  // Preserve the distinguishing end of a long name and its extension when space is tight.
  const stem = Array.from(suffix?.[1] ?? file.name)
  const tail = stem.length > 8 ? 4 : 0
  const folder = path?.split('/').at(-1) || parent || root?.name
  const time = new Date(recent && file.lastUsedAt || file.updatedAt)
  const date = Number.isFinite(+time) ? time.toLocaleString(undefined,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : ''
  const status = file.sourceStatus === 'missing' ? t('library.offline') : file.sourceChange === 'changed' ? t('library.changed') : ''
  return <div className={css.record} data-card={card} data-tone={tone} data-picked={selected}>
    <button type="button" className={css.open} onClick={open} aria-pressed={selected} title={[file.name,file.displayPath || source].filter(Boolean).join(' · ')}>
      {card && <Cover key={file.currentVersionId} file={file} store={store}/>}
      {selected !== undefined && <span className={css.tick} aria-hidden="true">{selected ? '✓' : ''}</span>}
      <span className={css.stamp} aria-hidden="true">{mark}</span>
      <strong><span className={css.filename}>{tail
        ? <><span>{stem.slice(0,-tail).join('')}</span><span>{stem.slice(-tail).join('')}{suffix?.[2]}</span></> : file.name}</span>{file.pinnedAt && <IconPinOutlineRegular size={14}/>}</strong>
      <small className={css.source} title={file.displayPath}>{recent && card && folder ? folder : source}</small>
      <small className={css.date} title={source+' · '+date}>{status ? <em title={status}>{status}</em> : results && file.workStatus
        ? <b data-confirmed={file.workStatus==='confirmed'}>{file.workStatus==='confirmed'?t('library.confirmed'):t('library.pending')}</b> : date}</small>
    </button>
    {more && <button type="button" className={css.more} aria-label={t('library.more')+' · '+file.name} onClick={more}>•••</button>}
  </div>
}

/** Visible cards read only immutable local data. No external directory scans or Office extraction. */
function Cover({file,store}:{file:File;store:LibraryPageProps['store']}) {
  const ref=useRef<HTMLSpanElement>(null)
  const [image,setImage]=useState('')
  const [sample,setSample]=useState('')
  useEffect(()=>{
    if(!store||!ref.current||typeof IntersectionObserver==='undefined')return
    const controller=new AbortController()
    let url=''
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return
      observer.disconnect()
      const {fileId,currentVersionId:id,kind,bytes}=file
      if(kind==='image' && (bytes??Infinity)<8*1024*1024 && !/\.svg$/i.test(file.name)){
        void store.readPreview(fileId,id,controller.signal).then(value=>{
          if(controller.signal.aborted)return
          url=URL.createObjectURL(new Blob([new Uint8Array(value.data)]))
          setImage(url)
        }).catch(()=>{})
      } else if(kind==='text' && (bytes??Infinity)<1024*1024) {
        void store.previewVersion(fileId,id,false).then(text=>{if(!controller.signal.aborted)setSample(text)}).catch(()=>{})
      }
    })
    observer.observe(ref.current)
    return ()=>{observer.disconnect();controller.abort();if(url)URL.revokeObjectURL(url)}
  },[store,file.fileId,file.currentVersionId])
  return <span className={css.cover} ref={ref} aria-hidden="true">
    {image?<img alt="" src={image}/>:sample?<span>{sample}</span>:<i/>}
  </span>
}
