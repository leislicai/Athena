/**
 * Athena client plugin: mount the generated Athena Remote contribution,
 * register its dictionary, and contribute the Athena root frame with its
 * plugin-scope approval answerer.
 *
 * The mount registers its own lifecycle on the caller's Context, so this entry
 * only awaits it. `remote.athena` is produced by this plugin itself, so the root
 * Context must not inject it: a child scope injects the namespace after the
 * mount and registers `root` inside that scope. `remote.session` is the official
 * namespace, injected at the root for model settings.
 * @module @deepseek-ai/dsh-athena-client/client
 */

import type { Context } from '@deepseek-ai/cordis'
import athenaRemote from '@deepseek-ai/dsh-athena-app-api/remote'
import { voiceGateway } from './voice.ts'
import type {} from '@deepseek-ai/dsh-athena-app-api/remote'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { NS, en, zh } from '../../../client/locales.ts'
import { LabStore } from '../../../client/state/lab.ts'
import { IdentityStore } from '../../../client/state/identity.ts'
import { AthenaRoot } from '../../../client/shell/root.tsx'
import { installTokens } from './theme/tokens.ts'
import { QuestionQueue, singleQuestion } from '../../../client/state/questions.ts'
import { Approvals } from './state/approvals.ts'
import { PanelModeController } from '../../../client/state/panel-mode.ts'
import { SharedConversation } from '../../../client/state/shared-conversation.ts'
import { WorkStore, type WorkRemoteFace } from '../../../client/state/work.ts'
import { GoalStore, type GoalRemoteFace } from '../../../client/state/goals.ts'
import { LibraryStore, type LibraryRemoteFace } from '../../../client/state/library.ts'
import { MemoryStore, type MemoryRemoteFace } from '../../../client/state/memory.ts'
import { ModelConnectionsStore } from '../../../client/state/model-connections.ts'
import { AssistantStore, type AssistantRemoteFace } from '../../../client/state/assistants.ts'

/** Required Cordis services; `remote.athena` is produced below, never injected here. */
export const inject = [
  'remote', 'remote.session', 'sessions', 'slots', 'locale', 'remote.credentials', 'remote.llm',
  'remote.settings', 'configForms', 'settingsSchema', 'modelsSettings',
]

/**
 * Mount the Athena Remote namespace, then contribute the root frame and its
 * approval answerer from a scope that has `remote.athena` injected.
 * @param ctx - Client Cordis context.
 */
export async function apply(ctx: Context): Promise<void> {
  // A missing remote leaves no root slot. Propagate the error to desktop boot recovery.
  await ctx.remote.$mount(athenaRemote)
  const voice = voiceGateway(ctx)

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'athena-client: dictionaries')
  ctx.effect(() => installTokens(), 'athena-client: design tokens')

  const sessionRemote = ctx.remote.session
  await ctx.inject(['remote.athena'], (scope) => {
    const lab = new LabStore({
      get: () => scope.remote.athena.labGet(),
      set: request => scope.remote.athena.labSet(request),
      preferences: request => scope.remote.athena.questionPreferenceSet(request),
    })
    const createConversation = () => new SharedConversation({
      lab,
      sessions: scope.sessions,
      athena: {
        summaryReview: request => scope.remote.athena.summaryReview(request),
        sideChatChange: request => scope.remote.athena.sideChatChange(request),
        conversationSearch: (request, signal) => scope.remote.athena.conversationSearch(request, signal),
        currentConversation: request => scope.remote.athena.currentConversation(request),
        librarySendWithResources: request => scope.remote.athena.librarySendWithResources(request),
        assistantRequestSelectionSet: request => scope.remote.athena.assistantRequestSelectionSet(request),
        assistantRequestSelectionClear: request => scope.remote.athena.assistantRequestSelectionClear(request),
        projectRequestSelectionSet: request => scope.remote.athena.projectRequestSelectionSet(request),
      },
      remoteSession: {
        modelCatalog: () => sessionRemote.modelCatalog(),
        selectModel: request => sessionRemote.selectModel(request),
        openWorkspacePath: request => sessionRemote.openWorkspacePath(request),
      },
    })
    const conversation = createConversation()
    scope.on('connection/reset', () => lab.reconnect())
    const modelConnections = new ModelConnectionsStore(scope, conversation)
    scope.effect(() => {
      void modelConnections.start()
      return () => modelConnections.dispose()
    }, 'athena-client: model connections')
    const workRemote: WorkRemoteFace = {
      resultsSeen: request => scope.remote.athena.resultsSeen(request),
      workToday: () => scope.remote.athena.workToday(),
      workFocusGet: () => scope.remote.athena.workFocusGet(),
      workConversationGet: request => scope.remote.athena.workConversationGet(request),
      taskGet: request => scope.remote.athena.taskGet(request),
      taskSelect: request => scope.remote.athena.taskSelect(request),
      planGet: request => scope.remote.athena.planGet(request),
      planRevise: request => scope.remote.athena.planRevise(request),
      planApprove: request => scope.remote.athena.planApprove(request),
      taskConfirmResult: request => scope.remote.athena.taskConfirmResult(request),
      taskCancel: request => scope.remote.athena.taskCancel(request),
      taskPause: request => scope.remote.athena.taskPause(request),
      taskResume: request => scope.remote.athena.taskResume(request),
      taskAddRequirement: request => scope.remote.athena.taskAddRequirement(request),
      taskPin: request => scope.remote.athena.taskPin(request),
      taskQuery: request => scope.remote.athena.taskQuery(request),
      activityList: request => scope.remote.athena.activityList(request),
      contextPreview: request => scope.remote.athena.contextPreview(request),
      contextMemorySelectionGet: request => scope.remote.athena.contextMemorySelectionGet(request),
      contextMemorySelectionSet: request => scope.remote.athena.contextMemorySelectionSet(request),
      contextExecutionSnapshotGet: request => scope.remote.athena.contextExecutionSnapshotGet(request),
      contextRequestSnapshotGet: request => scope.remote.athena.contextRequestSnapshotGet(request),
      taskWorkspaceGet: request => scope.remote.athena.taskWorkspaceGet(request),
      taskWorkspaceAction: request => scope.remote.athena.taskWorkspaceAction(request),
      taskArtifactsList: request => scope.remote.athena.taskArtifactsList(request),
      executionProjectGet: request => scope.remote.athena.executionProjectGet(request),
      artifactGet: request => scope.remote.athena.artifactGet(request),
      artifactVersionsGet: request => scope.remote.athena.artifactVersionsGet(request),
      messageArtifactsBatchGet: request => scope.remote.athena.messageArtifactsBatchGet(request),
      workEvents: (request, signal) => scope.remote.athena.workEvents(request, signal),
    }
    const work = new WorkStore(workRemote)
    // Secondary views retain independent DSH sessions on first use only. Reuse
    // the workspace event stream, with isolated message and work indices.
    const createPane = () => {
      const chat = createConversation()
      const records = new WorkStore(workRemote)
      scope.effect(() => {
        let previous = work.getSnapshot().index
        const sync = () => records.followSession(chat.getSnapshot().sessionId)
        const offChat = chat.subscribe(sync)
        const offWork = work.subscribe(() => {
          const next = work.getSnapshot().index
          if (next === previous) return
          previous = next
          records.followSession(chat.getSnapshot().sessionId, true)
        })
        return () => { offChat(); offWork(); records.dispose(); void chat.dispose() }
      }, 'athena-client: companion session')
      return { chat, records }
    }
    const alongside = createPane()
    const shortcut = createPane()
    const goalRemote: GoalRemoteFace = {
      goalList: () => scope.remote.athena.goalList(),
      goalCreate: request => scope.remote.athena.goalCreate(request),
      goalUpdate: request => scope.remote.athena.goalUpdate(request),
      goalUnlinkTask: request => scope.remote.athena.goalUnlinkTask(request),
      goalDelete: request => scope.remote.athena.goalDelete(request),
      goalLinkTask: request => scope.remote.athena.goalLinkTask(request),
      goalConfirmAchieved: request => scope.remote.athena.goalConfirmAchieved(request),
      goalSuggestWork: request => scope.remote.athena.goalSuggestWork(request),
      goalSetMaterials: request => scope.remote.athena.goalSetMaterials(request),
      goalSuggestions: request => scope.remote.athena.goalSuggestions(request),
      goalAcceptSuggestion: request => scope.remote.athena.goalAcceptSuggestion(request),
      taskQuery: request => scope.remote.athena.taskQuery(request),
      workEvents: (request, signal) => scope.remote.athena.workEvents(request, signal),
    }
    const goals = new GoalStore(goalRemote)
    const libraryRemote: LibraryRemoteFace = {
      libraryRootList: () => scope.remote.athena.libraryRootList(),
      libraryRootAttach: request => scope.remote.athena.libraryRootAttach(request),
      libraryRootUpdate: request => scope.remote.athena.libraryRootUpdate(request),
      libraryManagedEdit: request => scope.remote.athena.libraryManagedEdit(request),
      libraryRootDetach: request => scope.remote.athena.libraryRootDetach(request),
      libraryManagedRootRelocate: request => scope.remote.athena.libraryManagedRootRelocate(request),
      libraryRootBrowse: (request, signal) => scope.remote.athena.libraryRootBrowse(request, signal),
      libraryManagedBrowse: (request, signal) => scope.remote.athena.libraryManagedBrowse(request, signal),
      libraryRootRegisterFile: request => scope.remote.athena.libraryRootRegisterFile(request),
      libraryRefresh: request => scope.remote.athena.libraryRefresh(request),
      libraryFilePickImport: request => scope.remote.athena.libraryFilePickImport(request),
      libraryOrganize: request => scope.remote.athena.libraryOrganize(request),
      libraryList: request => scope.remote.athena.libraryList(request),
      libraryFileGet: request => scope.remote.athena.libraryFileGet(request),
      libraryFileRead: request => scope.remote.athena.libraryFileRead(request),
      libraryDocumentRead: request => scope.remote.athena.libraryDocumentRead(request),
      libraryPreviewRead: (request, signal) => scope.remote.athena.libraryPreviewRead(request, signal),
      libraryVersionBytesRead: request => scope.remote.athena.libraryVersionBytesRead(request),
      libraryVersionAction: request => scope.remote.athena.libraryVersionAction(request),
      libraryLinkAdd: request => scope.remote.athena.libraryLinkAdd(request),
      libraryLinkRemove: request => scope.remote.athena.libraryLinkRemove(request),
      libraryLinksList: request => scope.remote.athena.libraryLinksList(request),
      messageResourcesGet: request => scope.remote.athena.messageResourcesGet(request),
      messageResourcesBatchGet: request => scope.remote.athena.messageResourcesBatchGet(request),
      taskInputsSet: request => scope.remote.athena.taskInputsSet(request),
      taskInputsGet: request => scope.remote.athena.taskInputsGet(request),
      executionFileInputsGet: request => scope.remote.athena.executionFileInputsGet(request),
    }
    const library = new LibraryStore(libraryRemote)
    const memoryRemote: MemoryRemoteFace = {
      memoryList: request => scope.remote.athena.memoryList(request),
      memoryGet: request => scope.remote.athena.memoryGet(request),
      memorySaveFromUser: request => scope.remote.athena.memorySaveFromUser(request),
      memoryConfirm: request => scope.remote.athena.memoryConfirm(request),
      memoryEditPendingAndConfirm: request => scope.remote.athena.memoryEditPendingAndConfirm(request),
      memoryReject: request => scope.remote.athena.memoryReject(request),
      memoryUpdate: request => scope.remote.athena.memoryUpdate(request),
      memoryArchive: request => scope.remote.athena.memoryArchive(request),
      memoryRestore: request => scope.remote.athena.memoryRestore(request),
      memoryPermanentlyDelete: request => scope.remote.athena.memoryPermanentlyDelete(request),
    }
    const memory = new MemoryStore(memoryRemote)
    const identity = new IdentityStore({
      get: () => scope.remote.athena.identityGet(),
      save: request => scope.remote.athena.identitySave(request),
    })
    const assistantRemote: AssistantRemoteFace = {
      personalToolSave: request => scope.remote.athena.personalToolSave(request),
      personalToolRemove: request => scope.remote.athena.personalToolRemove(request),
      skillsGet: request => scope.remote.athena.skillsGet(request),
      toolsGet: request => scope.remote.athena.toolsGet(request),
      toolSourcesGet: () => scope.remote.athena.toolSourcesGet(),
      toolConnectionPreview: request => scope.remote.athena.toolConnectionPreview(request),
      toolConnectionSave: request => scope.remote.athena.toolConnectionSave(request),
      toolConnectionRemove: request => scope.remote.athena.toolConnectionRemove(request),
      toolConnectionReconnect: request => scope.remote.athena.toolConnectionReconnect(request),
      toolPluginInstall: request => scope.remote.athena.toolPluginInstall(request),
      capabilitiesGet: request => scope.remote.athena.capabilitiesGet(request),
      skillGet: request => scope.remote.athena.skillGet(request),
      skillDelete: request => scope.remote.athena.skillDelete(request),
      assistantDelete: request => scope.remote.athena.assistantDelete(request),
      skillSave: request => scope.remote.athena.skillSave(request),
      capabilityStateSet: request => scope.remote.athena.capabilityStateSet(request),
      assistantOptionsGet: request => scope.remote.athena.assistantOptionsGet(request),
      assistantsList: request => scope.remote.athena.assistantsList(request),
      assistantGet: request => scope.remote.athena.assistantGet(request),
      assistantCreate: request => scope.remote.athena.assistantCreate(request),
      assistantVersionSave: request => scope.remote.athena.assistantVersionSave(request),
      assistantStateSet: request => scope.remote.athena.assistantStateSet(request),
      assistantClone: request => scope.remote.athena.assistantClone(request),
      assistantDefaultSet: request => scope.remote.athena.assistantDefaultSet(request),
      assistantRequestSelectionSet: request => scope.remote.athena.assistantRequestSelectionSet(request),
      assistantRequestSelectionClear: request => scope.remote.athena.assistantRequestSelectionClear(request),
      taskAssistantSelectionGet: request => scope.remote.athena.taskAssistantSelectionGet(request),
      taskAssistantSelectionSet: request => scope.remote.athena.taskAssistantSelectionSet(request),
      executionAssistantGet: request => scope.remote.athena.executionAssistantGet(request),
    }
    const assistants = new AssistantStore(assistantRemote)
    work.setMemoryEventHandler((event) => { void memory.handleEvent(event) })
    scope.effect(() => {
      work.start()
      const off = conversation.subscribe(() => work.selectConversation(conversation.getSnapshot().sessionId))
      return () => { off(); work.dispose() }
    }, 'athena-client: work store')
    scope.effect(() => {
      goals.start()
      return () => goals.dispose()
    }, 'athena-client: goal store')
    scope.effect(() => {
      void library.start()
      return () => library.dispose()
    }, 'athena-client: library store')
    scope.effect(() => {
      void identity.load()
      void memory.load()
      void memory.refreshPendingProposals()
      return () => memory.dispose()
    }, 'athena-client: memory store')
    const panel = new PanelModeController()
    panel.start()
    scope.effect(() => () => panel.dispose(), 'athena-client: panel mode')
    // The DSH blocking tool resumes the same request. No synthetic chat message or permission.
    const questions=new QuestionQueue()
    scope.effect(()=>scope.remote.$on('user-questions/request',async function(request,next){
      const session=scope.sessions.scopeOf(this)
      const q=request.questions[0]
      if(session===undefined || request.signal?.aborted || !q || q.intent || request.wait?.timed ||
        request.questions.length!==1 || q.multiSelect) return next()
      if(![conversation,alongside.chat,shortcut.chat].some(chat=>chat.getSnapshot().sessionId===session))return next()
      const validated=singleQuestion({questions:request.questions})
      return await new Promise<Awaited<ReturnType<typeof next>>>((resolve,reject)=>{
        let settled=false
        const abort=()=>{
          if(settled)return
          settled=true
          remove()
          void next().then(resolve,reject)
        }
        const remove=questions.add({session,title:q.question,options:q.options??[],
          ...(validated?{id:validated.id}:{}),
          ...(request.wait?.callId?{callId:request.wait.callId}:{}),
          ...(q.detail?{detail:q.detail}:{}),
          submit:value=>{
            if(settled || request.signal?.aborted)return
            settled=true
            request.signal?.removeEventListener('abort',abort)
            const item='choice' in value ? {id:q.id,selected:[value.choice]} : {id:q.id,selected:[],custom:value.custom.trim()}
            resolve({answers:[item]})
          }})
        request.signal?.addEventListener('abort',abort,{once:true})
        if(request.signal?.aborted)abort()
      })
    }), 'athena-client: answer live questions')
    const approvals = new Approvals({
      sessions: scope.sessions,
      currentSessionId: () => conversation.getSnapshot().sessionId,
      ownsCompanion: id => [alongside, shortcut].some(pane => pane.chat.getSnapshot().sessionId === id),
      resolveText: text => scope.locale.resolveText(text),
    })

    // A `function` keeps the request's Context as `this`, which is how the
    // session scope of the request is resolved.
    scope.effect(() => scope.remote.$on('approval/request', function (request, next) {
      return approvals.handle(request, next, this)
    }), 'athena-client: approval answerer')

    scope.effect(() => () => assistants.dispose(), 'athena-client: assistant store')

    scope.effect(() => {
      void conversation.open()
      const resume = (): void => {
        if (conversation.getSnapshot().phase === 'failed') void conversation.open()
      }
      window.addEventListener('focus', resume)
      return () => {
        window.removeEventListener('focus', resume)
        void conversation.dispose()
      }
    }, 'athena-client: continuous conversation')

    scope.effect(() => scope.slots.register({
      name: 'root',
      locale: NS,
      children: {
        'settings.section': { kind: 'list', scope: 'root' },
        'schedule.manager': { kind: 'single', scope: 'root' },
        'shell.overlay': { kind: 'list', scope: 'root' },
        'conversation.input.activity': { kind: 'single', scope: 'session' },
      },
      inject: () => ({ conversation, alongside, shortcut, approvals, questions, panel, work, goals, library, memory, identity, assistants, modelConnections, lab,
        voice,
        scheduleAPI: async (request: import('@athena/contracts').AthenaScheduleRequest) => {
          const result = await scope.remote.athena.scheduleManage(request)
          if (!result.ok) throw new Error('Schedule request failed')
          return result.value
        }
      }),
    }, AthenaRoot), 'athena-client: root frame')
  })
}
