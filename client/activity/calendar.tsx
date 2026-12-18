import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { AthenaActivityDay } from '@athena/contracts'
import type { Translate } from './timeline.ts'
import { dayKey } from './days.ts'
import css from './calendar.module.css'

/** Local noon and calendar arithmetic avoid UTC and DST shifts. Weeks begin on Monday. */
export function calendarDates(today: string) {
  const date = new Date(today + 'T12:00:00')
  const length = 365 + (date.getDay() + 6) % 7
  date.setDate(date.getDate() - length + 1)
  return Array.from({length}, () => {
    const key = dayKey(date.toISOString())
    date.setDate(date.getDate() + 1)
    return key
  })
}

export function fullDate(day:string, t:Translate) {
  return new Date(day+'T12:00:00').toLocaleDateString(t('activity.locale'), {year:'numeric',month:'long',day:'numeric',weekday:'short'})
}

interface Props {
  t:Translate
  today:string
  records:readonly AthenaActivityDay[]
  selected:string
  onSelect:(day:string)=>void
}
export function Calendar({t,today,records,selected,onSelect}:Props) {
  const scroll=useRef<HTMLDivElement>(null)
  const frame=useRef<HTMLDivElement>(null)
  const [tip,show]=useState<{day:string;x:number;y:number;width:number}|null>(null)
  const [focus,move]=useState('')
  const locale=t('activity.locale')
  const cells=useMemo(()=>{
    const counts=new Map(records.map(record=>[record.day,record]))
    const month=new Intl.DateTimeFormat(locale,{month:'short'})
    const weekday=new Intl.DateTimeFormat(locale,{weekday:'short'})
    return calendarDates(today).map((day,index)=>{
      const date=new Date(day+'T12:00:00')
      const {works=0,events=0}=counts.get(day)??{}
      const label=t(events?'activity.dayInfo':'activity.quiet').replace('{date}',fullDate(day,t))
        .replace('{works}',String(works)).replace('{events}',String(events))
      return {day,works,events,label,month:index%7===0&&date.getDate()<=7?month.format(date):'',
        weekday:index<7?weekday.format(date):''}
    })
  },[records,today,locale,t])
  useLayoutEffect(()=>{
    const el=scroll.current
    if(!el)return
    const align=()=>{
      const current=el.querySelector<HTMLButtonElement>('[aria-pressed=true]')
      if(!current){el.scrollLeft=el.scrollWidth;return}
      const box=current.getBoundingClientRect(), pane=el.getBoundingClientRect()
      if(box.left<pane.left || box.right>pane.right)el.scrollLeft+=box.left-pane.left-pane.width/2
    }
    align()
    if(typeof ResizeObserver==='undefined')return
    const resize=new ResizeObserver(align)
    resize.observe(el)
    return ()=>resize.disconnect()
  },[today])
  function hover(el:HTMLButtonElement,day:string) {
    const box=el.getBoundingClientRect(), area=frame.current!.getBoundingClientRect()
    show({day,x:box.left-area.left+box.width/2,y:box.top-area.top,width:area.width})
  }
  function navigate(event:KeyboardEvent<HTMLButtonElement>,i:number) {
    if(event.key==='Escape'){show(null);return}
    const next=({ArrowLeft:i-7,ArrowRight:i+7,ArrowDown:i+1,ArrowUp:i-1,Home:0,End:cells.length-1} as Record<string,number>)[event.key]
    if(next===undefined)return
    event.preventDefault()
    scroll.current?.querySelectorAll('button')[next]?.focus()
  }
  const other=cells.some(c=>!c.works&&c.events)
  return <div ref={frame} className={css.frame} role="group" aria-label={t('activity.intensity')}>
    <div className={css.bar}>
      <span>{t('activity.year')} · <strong>{t('activity.activeDays').replace('{days}',String(cells.filter(c=>c.works).length))}</strong></span>
      {other&&<span className={css.note}><i data-other="true"/>{t('activity.otherOnly')}</span>}
    </div>
    <div className={css.chart}>
      <div className={css.week}>{cells.slice(0,7).map((c,i)=><span key={c.day}>{i%2===0?c.weekday:''}</span>)}</div>
      <div ref={scroll} className={css.scroll} onScroll={()=>show(null)}>
        <div className={css.grid}>
          {cells.map((c,i)=>c.month&&<span className={css.month} data-last={i>=357} key={c.day} style={{gridRow:1,gridColumn:i/7+1}}>{c.month}</span>)}
          {cells.map((c,i)=><button type="button" key={c.day} data-day={c.day} data-level={Math.min(4,c.works)}
            data-other={!c.works&&!!c.events} aria-label={c.label} aria-pressed={selected===c.day}
            aria-current={c.day===today?'date':undefined} tabIndex={(focus||today)===c.day?0:-1}
            style={{gridRow:2+i%7,gridColumn:1+Math.floor(i/7)}}
            onClick={()=>{show(null);onSelect(c.day)}}
            onFocus={e=>{move(c.day); hover(e.currentTarget,c.day)}} onBlur={()=>show(null)}
            onMouseEnter={e=>hover(e.currentTarget,c.day)} onMouseLeave={()=>show(null)}
            onKeyDown={e=>navigate(e,i)}/>)}
        </div>
      </div>
    </div>
    {tip&&<div role="tooltip" className={css.tip} style={{left:tip.x<tip.width/2?Math.max(0,tip.x-110):undefined,
      right:tip.x>=tip.width/2?Math.max(0,tip.width-tip.x-110):undefined,top:tip.y}}>
      {cells.find(c=>c.day===tip.day)?.label}</div>}
  </div>
}
