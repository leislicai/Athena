import { isAthena } from '../state/assistants/presentation.ts'
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { ComposerProps } from './composer.tsx'

interface Mention { start: number; end: number; query: string; index: number }

/** Match a standalone @ at the caret without treating emails or pasted paragraphs as a command. */
export function useMentions(input: RefObject<HTMLTextAreaElement | null>, props: ComposerProps,
  update: (text:string)=>void, hideFiles:()=>void) {
  const { t, assistants, state, onAssistantChoice } = props
  const [mention, set] = useState<Mention | null>(null)
  const composing = useRef(false)
  const listId = useId()
  const options = mention && !state.running ? assistants.filter(a => !isAthena(a) && a.state === 'active' &&
    (a.name + ' ' + t(`assistant.category.${a.category}`)).toLowerCase().includes(mention.query.toLowerCase())) : []
  const index = mention && mention.index < options.length ? mention.index : 0
  function track(el: HTMLTextAreaElement) {
    if (composing.current) return
    const end = el.selectionStart
    const match = /(?:^|[\s，。！？、（：])[@＠]([^\s@＠]{0,48})$/u.exec(el.value.slice(0,end))
    if (!match || state.sending) { set(null); return }
    hideFiles()
    const query = match[1] ?? ''
    set({ start:end-query.length-1, end, query, index:0 })
  }
  function choose(i:number) {
    const item=options[i], el=input.current
    if (!mention || !el || !item || state.sending || state.running) return
    const { start,end }=mention
    update(el.value.slice(0,start)+el.value.slice(end))
    onAssistantChoice({ assistantId:item.assistantId, versionId:item.headVersionId })
    set(null)
    el.focus()
    queueMicrotask(()=>{ if(input.current===el) el.setSelectionRange(start,start) })
  }
  function key(event:KeyboardEvent<HTMLTextAreaElement>) {
    if (!mention) return false
    if (event.key==='Escape') { event.preventDefault(); event.stopPropagation(); set(null); return true }
    if (event.key==='ArrowDown'||event.key==='ArrowUp') {
      event.preventDefault()
      if (options.length) {
        const next=(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length
        set({...mention,index:next})
        document.getElementById(listId+'-'+next)?.scrollIntoView?.({block:'nearest'})
      }
      return true
    }
    if ((event.key==='Enter'&&!event.shiftKey)||(event.key==='Tab'&&!event.shiftKey&&options.length)) {
      event.preventDefault()
      choose(index)
      return true
    }
    if (['Home','End','ArrowLeft','ArrowRight','Tab'].includes(event.key)) set(null)
    return false
  }
  return { listId, open:!!mention, close:()=>set(null), composing, track, options, index, choose, key }
}
