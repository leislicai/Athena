import type { AthenaSideChat } from '@athena/contracts'
import type { ConversationState } from './contracts.ts'
import type { InputDifference } from './first-request.ts'
import type { ComparisonMetrics } from './metrics.ts'

type Pane = Pick<ConversationState, 'phase' | 'sideChatId' | 'sessionId' | 'mainSessionId' | 'messages' | 'activeTurnSeq' | 'comparisonMetrics'>
export interface ComparisonPanes {
  chats: readonly AthenaSideChat[]
  leftId: string | null
  rightId: string | null
  left: Pane
  right: Pane
}
type Status = 'missing' | 'running' | 'incomplete' | 'ended' | 'empty'
type Input = 'unverified' | 'previous' | 'different' | 'matched'
type Questions = 'unknown' | 'partial' | 'none' | 'different' | 'matched'

function visible(chats: readonly AthenaSideChat[], id: string | null, pane: Pane) {
  if (pane.phase !== 'subscribed' || !pane.sideChatId || !pane.sessionId || id !== 'side:' + pane.sideChatId) return
  const matches = chats.filter(chat => chat.id === pane.sideChatId || chat.sessionId === pane.sessionId)
  const chat = matches[0]
  if (matches.length !== 1 || !chat?.labGroup || chat.archived || chat.id !== pane.sideChatId || chat.sessionId !== pane.sessionId) return
  return chat
}

function checked(chat: AthenaSideChat) {
  const key = chat.labCheck
  if (!key?.requestId || chat.labLegacy || !/^[a-f0-9]{64}$/.test(key.digest)
    || chat.labInput !== key.digest.slice(0, 8) || typeof key.guide !== 'boolean') return
  return key
}

// Never use the oldest row in a partial window or collapse a free-text follow-up into the first turn.
function first(pane: Pane, requestId: string): { status: Status; later?: boolean; metrics?: ComparisonMetrics } {
  const users = pane.messages.filter(row => row.role === 'user')
  const candidate = users[0]
  const seq = candidate?.turnSeq
  if (candidate?.requestId !== requestId || seq === undefined
    || users.slice(1).some(row => row.requestId === requestId || row.turnSeq === seq)) return { status: 'missing' }
  if (pane.activeTurnSeq === seq) return { status: 'running' }
  const metrics = pane.comparisonMetrics?.(seq)
  if (!metrics || metrics.activity?.completed === undefined) return { status: 'missing' }
  const reply = pane.messages.some(row => row.turnSeq === seq && row.role === 'assistant'
    && !row.supplemental && !row.intermediate && row.text.trim())
  return { status: !metrics.activity.completed ? 'incomplete' : reply ? 'ended' : 'empty', metrics, later: users.length > 1 }
}

const exchangeFields=['question','options','descriptions','form','answer'] as const
type ExchangeDifference={number:number;field:typeof exchangeFields[number]|'left'|'right'}

function questions(a?:ComparisonMetrics,b?:ComparisonMetrics):{
  questions:Questions; firstDifference?:ExchangeDifference
}{
  if (!a?.activity?.completed || !b?.activity?.completed) return {questions:'unknown'}
  if (a.activity.questions !== a.activity.answers || b.activity.questions !== b.activity.answers) return {questions:'partial'}
  if (!a.activity.answers && !b.activity.answers) return {questions:'none'}
  const x=a.answerRecords?.()??[],y=b.answerRecords?.()??[]
  if (x.length!==a.activity.answers || y.length!==b.activity.answers) return {questions:'unknown'}
  for(let i=0;i<Math.max(x.length,y.length);i++){
    const left=x[i],right=y[i]
    const field=!left?'right':!right?'left':exchangeFields.find(k=>left[k]!==right[k])
    if(field) return {questions:'different',firstDifference:{number:i+1,field}}
  }
  return {questions:'matched'}
}

function summary(chat: AthenaSideChat, record: ReturnType<typeof first>) {
  const { metrics, status } = record
  return {
    group: chat.labGroup!, style: chat.labStyle, guide: chat.labCheck?.guide, status,
    calls: metrics?.activity?.questions, replies: metrics?.activity?.answers,
    retries: metrics?.activity?.retries, responseMs: metrics?.timing?.responseMs,
    total: metrics?.usage?.totalTokens,
    input: metrics?.usage && metrics.usage.totalTokens - metrics.usage.outputTokens,
    read: metrics?.usage?.cacheReadTokens,
  }
}

/** Only the two visible, bound side chats participate. Return no raw prompts, answers or identifiers. */
export function comparisonOf({ chats, leftId, rightId, left, right }: ComparisonPanes):FirstComparison|undefined {
  if (leftId === rightId || left.sessionId === right.sessionId ||
    (left.mainSessionId && right.mainSessionId && left.mainSessionId !== right.mainSessionId)) return
  const a = visible(chats, leftId, left), b = visible(chats, rightId, right)
  if (!a || !b) return
  const ak = checked(a), bk = checked(b)
  if (!ak || !bk || ak.requestId === bk.requestId) {
    const previous = [a,b].some(chat => chat.labLegacy || (!chat.labCheck && chat.labInput))
    return { input: (previous ? 'previous' : 'unverified') as Input }
  }
  const input: Input = ak.digest === bk.digest ? 'matched' : 'different'
  const samePolicy = ak.guide === bk.guide && (!ak.guide || a.labStyle === b.labStyle)
  const ar = first(left, ak.requestId), br = first(right, bk.requestId)
  return {
    input, samePolicy, left: summary(a,ar), right: summary(b,br),
    differences: input==='different' ? ar.metrics?.initial?.differences(br.metrics?.initial,
      {requestId:ak.requestId,count:a.labCount},{requestId:bk.requestId,count:b.labCount}) : undefined,
    ...questions(ar.metrics,br.metrics),
    headerChanged: !!(ar.metrics?.headerChanged || br.metrics?.headerChanged),
    later: !!(ar.later || br.later),
  }
}

export interface FirstComparison {
  input:Input
  samePolicy?:boolean
  left?:ReturnType<typeof summary>
  right?:ReturnType<typeof summary>
  differences?:readonly InputDifference[]|undefined
  questions?:Questions
  firstDifference?:ExchangeDifference
  headerChanged?:boolean
  later?:boolean
}

/** A separate, explicit path for preparing a blank right-hand draft. Only
 * project the human text and lookup identity. Never expose the answers here. */
export function firstInputOf({chats,leftId,rightId,left,right}: ComparisonPanes) {
  if (!right.sideChatId || rightId!=='side:'+right.sideChatId || leftId===rightId ||
    right.phase!=='draft' || right.sessionId!==null || right.messages.length ||
    (left.mainSessionId && right.mainSessionId && left.mainSessionId!==right.mainSessionId) ||
    chats.some(chat=>chat.id===right.sideChatId)) return
  const chat=visible(chats,leftId,left)
  if (!chat || !chat.labGroup || !['native','smart','custom'].includes(chat.labGroup)) return
  const key=checked(chat)
  const count=chat.labCount
  if(!key || count===undefined || !Number.isSafeInteger(count) || count<0 || count>100 ||
    first(left,key.requestId).status!=='ended') return
  const row=left.messages.find(m=>m.role==='user')
  if (!row?.text.trim() || !Number.isSafeInteger(Number(row.id)) || Number(row.id)<=0 ||
      String(Number(row.id))!==row.id || row.text!==row.text.trim()) return
  return {
    source:chat.sessionId, target:right.sideChatId, count, group:chat.labGroup, digest:key.digest,
    questions:key.guide ? chat.labStyle : 'model' as const,
    prompt:{id:row.id,requestId:key.requestId,role:'user' as const,text:row.text},
  }
}

export type FirstInput = NonNullable<ReturnType<typeof firstInputOf>>
