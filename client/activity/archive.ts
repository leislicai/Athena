import { useEffect, useState } from 'react'
import type { AthenaActivityDay, AthenaActivityListValue } from '@athena/contracts'

export type ArchiveReader = (request:{calendar:true}|{day:string;beforeSeq?:number})=>Promise<AthenaActivityListValue>

/** Ignore late responses when switching dates; the day cursor never changes the global feed. */
export function useArchive(read:ArchiveReader|undefined, today:string, latest:number|undefined, day:string) {
  const [calendar,setCalendar]=useState<readonly AthenaActivityDay[]|null>()
  const [version,refresh]=useState(0)
  const [slice,setSlice]=useState<{day:string;value:AthenaActivityListValue}>()
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const [cursor,setCursor]=useState<{day:string;beforeSeq:number}|null>(null)
  const [retry,reload]=useState(0)
  useEffect(()=>{
    if(!read)return
    let live=true
    read({calendar:true}).then(value=>{if(live)setCalendar(value.calendar??null)},()=>{if(live)setCalendar(null)})
    return ()=>{live=false}
  },[read,today,latest,version])
  // A new event today must not reset pagination while inspecting a past date.
  const liveSeq=day===today?latest:undefined
  useEffect(()=>{setCursor(null)},[day,liveSeq,version])
  useEffect(()=>{
    if(!read||!day)return
    let live=true
    const older=cursor?.day===day?cursor:undefined
    setBusy(true)
    setFailed(false)
    read(older??{day}).then(value=>{
      if(!live)return
      setSlice(previous=>({day,value:older&&previous?.day===day?
        {...value,items:[...value.items,...previous.value.items]}:value}))
      setBusy(false)
    },()=>{if(live){setBusy(false);setFailed(true)}})
    return ()=>{live=false}
  },[read,day,liveSeq,version,cursor,retry])
  const result=slice?.day===day?slice.value:undefined
  const beforeSeq=result?.nextBeforeSeq
  return {calendar,items:result?.items??[],busy,failed,beforeSeq,
    older:()=>{if(beforeSeq!==undefined)setCursor({day,beforeSeq})},
    refresh:()=>refresh(v=>v+1),retry:()=>reload(v=>v+1)}
}
