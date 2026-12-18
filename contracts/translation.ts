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

export type ReportPurpose = 'progress' | 'pilot' | 'budget' | 'decision'
export type QuestionTopic = 'purpose' | 'pilot_department'
export type ReportState = Readonly<{
  purpose?: ReportPurpose
  pending?: QuestionTopic
  minutes?: number
  noBudget?: true
  departmentKnown?: true
  skip?: true
}>
export type ReportInput = Readonly<{
  text: string
  requirements?: readonly string[]
  materials?: readonly string[]
  previous?: ReportState
  ambiguousRecipient?: boolean
  missingTimingEvidence?: boolean
}>
export type Guidance =
  | { action: 'pass' }
  | { action: 'draft'; state: ReportState; basis: 'user' | 'agenda' | 'task' | 'assumption' }
  | { action: 'ask'; state: ReportState; topic: QuestionTopic; question: string; options: readonly string[] }
  | { action: 'clarify_action'; topic: 'recipient' | 'evidence'; question: string }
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
export type IntentFrame = Readonly<{
  revision: number
  kind: IntentKind
  active: Partial<Record<IntentKey, Requirement>>
}>
export type IntentChange = Readonly<{
  frame: IntentFrame
  change: 'new' | 'continue' | 'correct' | 'redirect' | 'update'
  question?: string
  options?: readonly string[]
  readOnly: boolean
  resumeOnly?: readonly string[]
  extracted?: boolean
}>
