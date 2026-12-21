import type { PropsRenderSlots } from '@athena/platform/client-ui-slots'
import type { InjectFace, PropsLocale } from '@athena/platform/client-ui-slots'
import { type ConversationPane } from '../state/alongside.ts'
import type { ApprovalQueue } from '../state/approval-queue.ts'
import { PanelModeController } from '../state/panel-mode.ts'
import { SharedConversation } from '../state/shared-conversation.ts'
import { WorkStore } from '../state/work.ts'
import { GoalStore } from '../state/goals.ts'
import { LibraryStore } from '../state/library.ts'
import type { IdentityStore } from '../state/identity.ts'
import { MemoryStore } from '../state/memory.ts'
import type { ModelConnectionsStore } from '../state/model-connections.ts'
import { AssistantStore } from '../state/assistants.ts'
import type {} from '@athena/platform/client-ui-layout/client'
import type {} from '@athena/platform/client-ui-schedule/client'
import type {} from '@athena/platform/client-ui-settings/client'

/** Business face injected by the client plugin entry. */
export interface AthenaRootInjected {
  voice?: import('../conversation/voice.ts').VoiceGateway
  scheduleAPI?: import('../schedules/context.tsx').ScheduleAPI
  /** The one continuous conversation owned by the Host. */
  conversation: SharedConversation
  alongside: ConversationPane
  shortcut: ConversationPane
  /** Approval queue owned at plugin scope, shared by every view. */
  questions: import('../state/questions.ts').QuestionQueue
  approvals: ApprovalQueue
  /** Desktop/browser panel mode. */
  panel: PanelModeController
  /** Personal work state read from the Host. */
  work: WorkStore
  /** Long-term goals and their linked work. */
  goals: GoalStore
  /** File entities and references read from the Athena library service. */
  library: LibraryStore
  /** Personal memory facts and management actions. */
  memory: MemoryStore
  identity: IdentityStore
  /** Host-backed assistant configuration and selection facts. */
  assistants: AssistantStore
  lab: import('../state/lab.ts').LabStore
  modelConnections: ModelConnectionsStore
}

/** Root props: dictionary binding plus the stores. */
export type AthenaRootProps = PropsLocale<'athena'> & InjectFace<AthenaRootInjected> & PropsRenderSlots<'settings.section' | 'schedule.manager' | 'shell.overlay'>
