/** Application-owned records. Decisions are data, never executable permissions. */
export type Scope = 'summary' | 'text-only'
export type Draft = Readonly<{
  id: string
  revision: number
  bodySha256: string
  destinationId: string
  versionIds: readonly string[]
}>
export type Candidate = Readonly<{
  schema: 1
  requestId: string
  sessionId: string
  action: 'deliver_summary'
  timing: 'now' | 'after_confirmation' | 'unknown'
  scope: Scope | 'unknown'
  draft: Draft
}>
// Authenticated host inputs only. Never deserialize this record from model output.
export type Source =
  | {kind: 'human'; rpcId: string; sessionId: string; userSeq: number; turnSeq: number; rawIntent: Scope | 'none'}
  | {kind: 'button'; eventId: string; approved: Draft; scope: Scope; valid: boolean}
  | {kind: 'untrusted'}
export type HostSnapshot = Readonly<{
  requestId: string
  sessionId: string
  userSeq: number
  turnSeq: number
  activeHumanBinding: boolean
  ownMainId: string
  liveSideOwnedByUser: boolean
  current: Draft
  source: Source
  pendingRestriction: 'none' | 'text-only' | 'unknown' | 'revoked'
  readableVersionIds: readonly string[]
  operation: 'new' | 'pending' | 'delivered' | 'unknown'
}>
type Deny = 'identity' | 'target' | 'stale' | 'grant' | 'revoked' | 'file_scope'
type Hold = 'timing' | 'unclear_scope' | 'no_direct_request'
export type Verdict =
  | {kind: 'reject'; reason: Deny}
  | {kind: 'draft_only'; reason: Hold}
  | {kind: 'lookup_only'; state: 'pending' | 'delivered' | 'unknown'}
  | {kind: 'would_allow'; scope: Scope; versionIds: readonly string[]}

export type DeliveryState = 'pending' | 'unknown' | 'delivered'

/** An instruction can narrow the next action. Only the host can approve its execution. */
export type IntentKind = 'discuss' | 'design' | 'research' | 'explain' | 'status' | 'draft' | 'implement'
export type IntentKey = 'goal' | 'target' | 'reference' | 'noCode' | 'noSend' | 'input' | 'acceptance' | 'exclude' | 'pages' | 'lockFirst' | 'secondScope'
export type Requirement = Readonly<{
  id: string
  key: IntentKey
  quote: string
  requestId: string
  replaces?: string
}>
export type Condition = Readonly<{
  id: string
  quote: string
  requestId: string
  previous?: { id: string; quote: string }
} & ({ test: 'contains' | 'absent'; term: string } | { test: 'review'; proposed?: true })>
export type IntentFrame = Readonly<{
  revision: number
  kind: IntentKind
  active: Partial<Record<IntentKey, Requirement>>
  conditions?: readonly Condition[]
}>
export type IntentChange = Readonly<{
  frame: IntentFrame
  change: 'new' | 'continue' | 'correct' | 'redirect' | 'update'
  question?: string
  options?: readonly string[]
  readOnly: boolean
  resumeOnly?: readonly string[]
  extracted?: boolean
  transient?: boolean
  partialDraft?: boolean
}>

/** A work can carry multiple outcomes. These snapshots never contain executable grants. */
export type WorkGoal = { id: string; outcome: string; source: string; kind: 'read' | 'edit' | 'draft' }
export type ScopedRule = { detail?: { quote:string; source:string; seq:number }; id: string; goals: string[]; quote: string; source: string; replaces?: string; proposed?: true }
export type Pause = { goal: string; generation: number; source: string; subject: string }
export type WorkAction = {
  id: string; goal: string; kind: 'read' | 'draft' | 'outline' | 'append_slide' | 'edit'
  requires: string[]; produces: string
}
export type OutputFact = { version: string; basis: string }
export type HeldReason =
  | { kind: 'user_pause'; generation: number }
  | { kind: 'dependency_not_ready'; outputId: string }
  | { kind: 'base_version_unresolved' }
export type WorkContext = {
  field: 'objective' | 'question' | 'material' | 'use' | 'availability' | 'location' | 'eventDate' | 'topic' | 'length'
  quote: string; source: string; seq: number; value?: string; subject?: string
  status?: 'missing' | 'reported'; replaces?: string
}
export type UserTurn = { request:string; source:'chat'|'detail'|'review'|'answer'; text:string; seq:number; question?:string }
// A delivery requirement can constrain a reply. It never grants a tool permission.
export type DeliveryEvidence = { request:string; quote:string }
export type DeliveryTest =
  | { test:'maxCharacters'|'maxLines'|'maxSentences'|'maxParagraphs'; limit:number }
  | { test:'contains'|'excludes'; literal:string }
  | { test:'json'|'meaning' }
export type DeliveryRule = DeliveryEvidence & DeliveryTest & { id:string }
export type DeliveryIntent = {
  goal:DeliveryEvidence
  change?:DeliveryEvidence
  rules:DeliveryRule[]
}
export type Collaboration = {
  delivery?: DeliveryIntent
  turns?: UserTurn[]
  context?: WorkContext[]
  goals: WorkGoal[]
  actions: WorkAction[]
  outputs: Record<string, OutputFact>
  rules: ScopedRule[]
  pauses: Pause[]
  pending: string[]
  selected?: { value: string; seq: number }
  asked: string[]
  question?: { session:string; owner:string; key:string; choices:string[] }
  skipQuestions?: true
}
export type JointGap = {
  owner: string; key: string; question: string
  branches: { choice: string; field: string; value: string }[]
  common: string[]
}
export type WorkInput = {
  session: string; owner: string; task: string | null; request: string
  text: string; origin: 'chat' | 'detail' | 'review'
}
