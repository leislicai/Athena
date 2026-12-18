/** Day-by-day work updates. The underlying store also serves the compact quick panel. */
import { useEffect, useRef, useState } from 'react'
import type { AthenaActivityItem as Item, AthenaTaskSummary } from '@athena/contracts'
import { IconDeliverDocRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular } from '@athena/platform/client-ui-primitives'
import { activityTypeLabelKey } from '../state/activity-types.ts'
import { IconActivity, IconGoals, IconWorkList } from '../shell/nav-icons.tsx'
import { Calendar, fullDate } from './calendar.tsx'
import { useArchive, type ArchiveReader } from './archive.ts'
import { dayKey, dayLabel } from './days.ts'
import { firstDay, timeline, tone, type ActivityGroup, type Category, type Goal, type Period, type Translate } from './timeline.ts'
import ui from '../theme/page.module.css'
import css from './activity.module.css'

export interface ActivityPageProps {
  readonly t: Translate
  readonly items: readonly Item[]
  readonly readArchive?: ArchiveReader
  readonly tasks: readonly AthenaTaskSummary[]
  readonly goals?: readonly Goal[] | null
  readonly loading: boolean
  readonly error: boolean
  readonly hidden?: boolean
  readonly nextBeforeSeq?: number
  readonly onOpenTask: (taskId: string) => void
  readonly onOpenGoal?: (id: string) => void
  readonly onOpenFile?: (fileId: string, versionId: string) => void
  readonly onRefresh?: () => void
  readonly onLoadOlder: () => void
}

const categories = ['all','progress','results','goals'] as const
const periods = ['any','today','week','month'] as const
const emptyGoals: readonly Goal[] = []

function Chevron({down=false}:{down?:boolean}) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round"><path d={down?'M4 6l4 4 4-4':'M6 4l4 4-4 4'}/></svg>
}

function Update({item,props}:{item:Item;props:ActivityPageProps}) {
  const {t,onOpenFile}=props
  const label=t(activityTypeLabelKey(item.type))
  const content=item.summary.trim()
  const taskTitle = item.taskId && item.type.startsWith('goal.')
    ? props.tasks.find(task=>task.taskId===item.taskId)?.title ?? item.taskTitle : undefined
  const detailed = item.type.startsWith('plan.') || item.type==='step.updated' || item.type==='execution.started' ||
    item.type==='requirement.added' || item.type==='goal.deleted' || item.type==='execution.reported'
  return <li className={css.event} data-tone={tone(item.type)}>
    <time dateTime={item.at}>{new Date(item.at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}</time>
    <div className={css.eventBody}>
      <span title={content}>{detailed && content ? content : label}</span>
      {taskTitle&&item.taskId&&<button type="button" className={css.subject} onClick={()=>props.onOpenTask(item.taskId!)}>{taskTitle}</button>}
      {onOpenFile&&!!item.files?.length&&<div className={css.files}>
        {item.files.map(file=><button type="button" key={file.fileId+'/'+file.versionId}
          title={file.name} onClick={()=>onOpenFile(file.fileId,file.versionId)}>
          <IconDeliverDocRegular size={16}/><span>{file.name}</span>
        </button>)}
      </div>}
    </div>
  </li>
}

function Group({group,props}:{group:ActivityGroup;props:ActivityPageProps}) {
  const [expanded,setExpanded]=useState(false)
  const {title,events,goal,destination}=group
  const {t,onOpenTask,onOpenGoal}=props
  const open=goal?onOpenGoal:onOpenTask
  const Icon=goal?IconGoals:destination?IconWorkList:IconActivity
  const more=events.length-1
  return <article className={css.group}>
    <header className={css.groupHead}>
      <span className={css.icon} data-goal={goal}><Icon size={18}/></span>
      <h3>{title}</h3>
      {open&&destination&&<button type="button" className={css.open} onClick={()=>open(destination)}>
        {t(goal?'activity.openGoal':'work.open')}<Chevron/>
      </button>}
    </header>
    <ol className={css.events}>
      {(expanded?events:events.slice(0,1)).map(item=><Update key={item.seq} item={item} props={props}/>)}
    </ol>
    {more>0&&<button className={css.disclose} type="button" aria-expanded={expanded}
      onClick={()=>setExpanded(value=>!value)}>
      {expanded?t('activity.collapse'):t('activity.expand').replace('{count}',String(more))}<Chevron down/>
    </button>}
  </article>
}

export function ActivityPage(props:ActivityPageProps) {
  const {t,tasks,goals,hidden,readArchive}=props
  const [selected,jump]=useState('')
  const previous=useRef({query:'',filter:'all' as Category,period:'any' as Period,scroll:0})
  const [query,search]=useState('')
  const [filter,choose]=useState<Category>('all')
  const [period,select]=useState<Period>('any')
  const [today,setToday]=useState(()=>new Date())
  const page=useRef<HTMLElement>(null)
  const todayKey=dayKey(today.toISOString())
  const archive=useArchive(readArchive,todayKey,props.items.at(-1)?.seq,selected)
  const {items,loading,error,nextBeforeSeq,onLoadOlder}=selected?{
    items:archive.items,loading:archive.busy,error:archive.failed,nextBeforeSeq:archive.beforeSeq,onLoadOlder:archive.older,
  }:props
  function onRefresh(){
    archive.refresh()
    props.onRefresh?.()
  }
  function pick(day:string){
    if(!day||day===selected){
      const saved=previous.current
      search(saved.query);choose(saved.filter);select(saved.period);jump('')
      return
    }
    if(!selected)previous.current={query,filter,period,scroll:page.current?.scrollTop??0}
    clear()
    jump(day)
  }
  const since=firstDay(period,today)
  const days=timeline(items,tasks,goals??emptyGoals,filter,since,query,t)
  const active=!!query.trim()||period!=='any'||filter!=='all'
  const canPage=nextBeforeSeq!==undefined&&(!since||!items.some(item=>dayKey(item.at)<since))
  const scope=JSON.stringify([filter,period,query.trim(),selected])
  useEffect(()=>{
    const next=new Date()
    next.setHours(24,0,0,0)
    const timer=setTimeout(()=>setToday(new Date()),next.getTime()-Date.now()+100)
    return ()=>clearTimeout(timer)
  },[today])
  const lastDate=useRef('')
  useEffect(()=>{
    if(page.current)page.current.scrollTop=lastDate.current&&!selected?previous.current.scroll:0
    lastDate.current=selected
  },[scope,selected])
  // Look beyond the first page for sparse filters. Never retry a failed or repeated cursor in a loop.
  const scan=useRef({scope,cursors:new Set<number>()})
  useEffect(()=>{
    if(scan.current.scope!==scope)scan.current={scope,cursors:new Set()}
    const cursors=scan.current.cursors
    if(hidden||!active||days.length||error||loading||!canPage||nextBeforeSeq===undefined||
      cursors.size>=4||cursors.has(nextBeforeSeq))return
    const timer=setTimeout(()=>{cursors.add(nextBeforeSeq);onLoadOlder()},220)
    return ()=>clearTimeout(timer)
  },[active,scope,days.length,loading,error,nextBeforeSeq,canPage,hidden,onLoadOlder])
  function clear(){search('');choose('all');select('any')}
  return <section ref={page} hidden={hidden} className={ui.page+' '+css.page} aria-label={t('activity.title')}>
    <header className={css.toolbar}>
      <div className={css.heading}>
        <h1>{t('activity.title')}</h1>
        <label className={ui.search+' '+css.search}><IconSearchOutlineRegular size={16}/>
          <input type="search" value={query} maxLength={160} aria-label={t('activity.search')} placeholder={t('activity.search')}
            onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')search('')}}/>
        </label>
        {(props.onRefresh||readArchive)&&<button className={css.refresh} type="button" title={t('activity.refresh')} aria-label={t('activity.refresh')}
          disabled={loading} onClick={onRefresh}><IconRefreshOutlineRegular size={17}/></button>}
      </div>
    </header>
    {readArchive&&(archive.calendar?<Calendar today={todayKey} t={t} records={archive.calendar} selected={selected} onSelect={pick}/>:
      archive.calendar===null?<div className={css.alert}>{t('activity.calendarError')}
        <button type="button" onClick={archive.refresh}>{t('action.retry')}</button></div>:
        <p className={ui.loading} role="status">{t('activity.calendarLoading')}</p>)}
      <div className={css.controls}>
        <div role="group" aria-label={t('activity.category')} className={css.categories}>
          {categories.map(id=><button type="button" key={id} aria-pressed={id===filter}
            onClick={()=>choose(id)}>{t(`activity.filter.${id}`)}</button>)}
        </div>
        {selected?<button type="button" className={css.back} onClick={()=>pick('')}>{t('activity.backDates')}</button>:
        <select aria-label={t('activity.dateRange')} value={period} data-active={period!=='any'} onChange={e=>select(e.target.value as Period)}>
          {periods.map(id=><option key={id} value={id}>{t(`activity.period.${id}`)}</option>)}
        </select>}
      </div>
    {error&&<div className={css.alert} role="alert">{t('activity.failed')}
      <button type="button" disabled={loading} onClick={selected?archive.retry:props.onRefresh??onLoadOlder}>{t('action.retry')}</button></div>}
    {!days.length&&!error&&!loading&&<div className={css.empty}>
      <IconActivity size={28}/>
      {selected&&<strong>{fullDate(selected,t)}</strong>}
      <p>{t(!active?(selected?'activity.emptyDay':'activity.empty'):canPage?'activity.noRecent':'activity.noMatches')}</p>
      {active&&<button type="button" onClick={clear}>{t('activity.clear')}</button>}
    </div>}
    <div key={scope}>
      {days.map(([day,groups])=><section key={day} className={css.day}>
        <h2>{selected?fullDate(day,t):dayLabel(day,t)}</h2>
        {[...groups.values()].map(group=><Group group={group} props={props} key={group.key}/>)}
      </section>)}
    </div>
    {loading&&<p className={ui.loading} role="status">{t('activity.loading')}</p>}
    {canPage&&!error&&<button type="button" className={ui.more+' '+css.older} disabled={loading} onClick={onLoadOlder}>
      {t(active?'activity.olderMatches':'activity.older')}<Chevron down/>
    </button>}
  </section>
}
