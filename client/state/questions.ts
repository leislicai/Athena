export { singleQuestion } from '../../contracts/clarification.ts'

export type Choice = {label:string;description?:string}
export const answerLimit = 2000

/** Count code points only near the boundary, even on a very large paste. */
export function answerTooLong(text: string) {
  return text.length > answerLimit && (text.length > 2 * answerLimit || Array.from(text).length > answerLimit)
}

type AnswerState = {
  picked: number | 'custom' | null
  custom: string
  status: 'ready' | 'stopping' | 'failed' | 'closed'
}

/** One live question can move between the chat, the quick panel and a split pane.
 * Never persist an unsent answer or use the model-supplied question ID as its key. */
class AnswerDraft {
  private current: AnswerState = { picked: null, custom: '', status: 'ready' }
  private readonly listeners = new Set<() => void>()
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  snapshot = () => this.current
  get editable() { return this.current.status === 'ready' || this.current.status === 'failed' }
  private patch(value: Partial<AnswerState>) {
    this.current = { ...this.current, ...value }
    this.listeners.forEach(fn => fn())
  }
  select(picked: AnswerState['picked'], custom = this.current.custom) {
    if (this.editable) this.patch({ picked, custom })
  }
  async cancel(stop: () => Promise<boolean>) {
    if (!this.editable) return
    this.patch({ status: 'stopping' })
    try {
      if (await stop()) return
    } catch {
      // A dropped cancellation reply doesn't settle the pending question.
    }
    if (this.current.status === 'stopping') this.patch({ status: 'failed' })
  }
  close() {
    this.patch({ picked: null, custom: '', status: 'closed' })
  }
}

export type PendingQuestion = {
  token:number
  draft:AnswerDraft
  id?:string
  callId?:string
  session:string
  title:string
  detail?:string
  options:readonly Choice[]
  submit:(answer:{choice:string}|{custom:string})=>void
}

/** A navigation hint contains only known topic IDs. The quick panel may still
 * own a newly created side chat while its row is being indexed. */
export function pendingTopics(
  items: readonly Pick<PendingQuestion, 'session'>[],
  main: string | undefined,
  topics: readonly { id:string; sessionId?:string }[],
  quick: { sessionId:string|null; sideChatId?:string|null },
): readonly (string|null)[] {
  if (!items.length) return []
  const waiting = new Set(items.map(item => item.session))
  const sessions = new Map<string, string|null>()
  if (main) sessions.set(main, null)
  for (const row of topics) {
    if (row.id.startsWith('side:') && row.sessionId && row.sessionId !== main)
      sessions.set(row.sessionId, row.id)
  }
  const result = new Set<string|null>()
  if (quick.sessionId && waiting.has(quick.sessionId)) {
    const known = sessions.get(quick.sessionId)
    if (known !== undefined) result.add(known)
    else if (quick.sideChatId && !topics.some(row => row.id === 'side:' + quick.sideChatId))
      result.add('side:' + quick.sideChatId)
  }
  for (const session of waiting) {
    const topic = sessions.get(session)
    if (topic !== undefined) result.add(topic)
  }
  return [...result]
}

export class QuestionQueue {
  private next=0
  private pending:readonly PendingQuestion[]=[]
  private readonly listeners=new Set<()=>void>()
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener)}}
  snapshot=()=>this.pending
  private update(value:readonly PendingQuestion[]) {
    this.pending=value
    this.listeners.forEach(fn=>fn())
  }
  add(question:Omit<PendingQuestion,'token'|'draft'>) {
    const token=++this.next
    const draft=new AnswerDraft()
    const remove=()=>{
      if(draft.snapshot().status==='closed')return
      draft.close()
      this.update(this.pending.filter(item=>item.token!==token))
    }
    this.update([...this.pending,{...question,token,draft,submit:value=>{
      if(!draft.editable)return
      if('choice' in value ? !value.choice.trim() || !question.options.some(o=>o.label===value.choice)
        : !value.custom.trim() || answerTooLong(value.custom.trim()))return
      remove()
      question.submit(value)
    }}])
    return remove
  }
}
