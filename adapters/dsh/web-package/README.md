# @deepseek-ai/dsh-athena-client

Athena runs in the workspace and the quick panel. Each visible conversation retains its own DSH session and unsent draft. The provider adapter requests SSE and the session forwards live chunks. The renderer displays public text deltas only, grouped by attempt and block, through the same Markdown renderer used for completed replies. It keeps a stopped or interrupted partial reply, excludes tool arguments and reasoning, and groups later receipts separately. A question can be returned to the draft for editing after an interruption.

New side chats use separate DSH sessions for message history. The first human prompt names the chat. Side chats can be renamed, archived, restored or removed from their row menu. Removing a chat leaves recorded work and files intact. Results appear in the requesting chat. Today shows progress across chats. To reference existing work, use its name in any personal chat. The same person, working directory, settings and authorized resources apply throughout. Older client-only topic groups still refer to the original transcript. Switching chats in the window retains drafts and reading positions in memory. Reloading restores sent messages and clears unsent text.

In a personal side chat, ask “汇总到主聊” to send a named summary to the main chat. Use “汇总到主聊，只发正文” to omit files. A summary appears immediately when the main chat is idle, even in a second pane. It stays visible after reload. A linked deliverable opens at its original version. The conversation renders the delivery once from the DSH inbox event. Subsequent model context and other internal messages remain hidden.

Search (Cmd/Ctrl K) matches conversation titles, recent work and public chat text. A match from another chat opens that conversation. Every workspace page shows model status, side-by-side chat and the quick panel in that order. Select the status to open model settings. Open a different chat beside the current one or keep a chat next to any other page. On wide displays resize the divider with the pointer or keyboard. Narrow windows show one pane at a time. Each pane scrolls independently. Reaching the end of a list, chat or work detail keeps the window frame and composer in place.

Secondary pages use a single heading and a back control that preserves the current chat. Scheduled tasks return to Activity, and Memory returns to Settings. Today and All work share one row layout with separate pin and open actions in All work. Goals show the next action before the supporting context. The library, goals and settings directories stack above their details in narrow panes. The settings navigation wraps so all six destinations remain visible. File previews, material selection and plan editing each own their keyboard focus and close one layer at a time.

Today groups open work by who needs to act. Work status and the latest version take precedence over a stale summary. Choose Work details from a chat file’s menu to review the latest output, compare versions or request changes. The right panel widens alongside the conversation and shares its space with Activity. At 920 px or less it overlays the workspace. Resizing keeps drafts and expanded sections. Close it with Escape or the close button. The activity panel opens on demand. Find all work under Recent work, scheduled tasks under Activity, and memory under Settings. An accepted file can be reopened from its goal without changing the goal's status.

The conversation shows a waiting state while a request is active without streaming text and marks failed or interrupted replies in the transcript. The workspace and shortcut panel share a composer that grows as the draft wraps, with a lower height limit in the shortcut panel. Selected materials appear above the draft and can be removed before sending. Assistant replies in both views render Markdown tables, lists, code and inline bar or line charts from `athena-chart` blocks.

The workspace header shows the work identified from the latest message. When a message refers to multiple items, the header opens a list of their work details. The header hides the work indicator for ordinary chat. A single message can inspect or advance more than one work item. Work cards sit under the message that requested them and show the item's own next step, materials, confirmation status and outputs. Opening a card for review does not switch the discussion.

The Scheduled tasks entry opens the DSH Schedule manager in Athena. Tasks can be created directly, edited, paused, resumed, run, and reviewed in delivery history through the existing Host catalog.

Voice input uses the optional DSH plugin through a type-only slot adapter in `adapters/dsh/client/voice.ts`. Capture starts only after a user action. The local SenseVoice provider runs on the connected Host. The settings dialog observes the plugin's readiness stream, allows an explicit model download and updates the recognition language. Recordings are bounded by both the Host duration limit and the 16 kHz mono PCM16 WAV byte limit. The composer guards the original draft identity and edit revision before inserting the transcript. Cancelling, hiding the page or leaving the conversation releases capture and ignores late results.

The Athena avatar and the toolbar open the same floating shortcut panel. Filter activity, active work and results, start work or open the full work list. The desktop shortcut provides the same controls in a compact window. New work opens a blank discussion in the panel; sending its first message starts apart from the previously selected work. A work detail shows its context, deliverables, and next step; Enter work loads its own discussion without changing the workspace chat. Shortcut drafts and attachments stay with their work as the user navigates between views.

While a turn runs, chat shows one status line and leaves intermediate messages with the work record. The settled reply stays in place when an additional receipt arrives. Its expandable record distinguishes files, preferences, and habits supplied to the model from completed actions confirmed by the session, such as successful reads and recorded plan steps. The shortcut list offers the next action for each state: review or revise a proposed plan, confirm or return a result, add inputs to the target work, or resume.

The session event window drives conversation readiness, history, and activity. If it disconnects, the client reopens the same Host-owned conversation and keeps the loaded transcript and unsent draft visible until recovery. Reconnection does not resend prompts.

On macOS, the library folder picker shows files while navigating. Connecting a folder opens its contents in the Folders view. To add an individual file, use Add a file.

The Add materials dialog lists supported files in connected folders before they are registered. Confirming the selection registers only the checked files and passes their versions to the goal or conversation.

Assistant configuration is stored as immutable versions with compare-and-set updates for heads, category defaults, and task-next selection. A request resolves one active version before tool resolution; complex work carries that choice into the task while plan approval is pending. Creating an execution pins the resolved request choice, otherwise the task's next choice, latest exact task pin, or general default. A running execution keeps its pin across resumed requests. Typed step setup supplies assistant instructions and context, the configured model route, and a tool-profile allowlist intersected with currently visible tools. Request snapshots retain the selected assistant metadata; execution readback reports the adopted version and records the actual model route observed in the committed request header.

| Method | Form | Result |
|---|---|---|
| `bootstrap()` | unary | `{ app: 'athena', pluginVersion, dshVersion }` |
| `observe({ sessionId })` | `mode: 'stream'` | `{ sessionId, kind, at }` frames |
| `conversationSearch({ query, withCoverage? })` | unary | Chat IDs, optionally with partial and truncated flags. Older hosts return an array |
| `taskQuery({ scope, goalId?, limit?, cursor?, filters? })` | unary | Stable task summaries, submitted versions for filtered lists and an optional next cursor |
| `taskPin({ taskId, pinned })` | unary | Updated task and focus |
| `taskPause({ taskId })` | unary | Paused task after its Agent becomes idle |
| `taskResume({ taskId })` | unary | Resumed task and execution |
| `activityList({ beforeSeq?, afterSeq?, limit? })` | unary | Safe user-facing summaries of persisted work events |
| `goalList()` | unary | Goals ordered by update time and id descending |
| `goalCreate({ title, expectedOutcome?, completionCondition? })` | unary | New active goal at revision 1 |
| `goalUpdate({ goalId, expectedRevision, ...text })` | unary | Compare-and-set goal text update |
| `goalLinkTask({ goalId, taskId })` | unary | Idempotent same-session task association |
| `goalUnlinkTask({ goalId, taskId })` | unary | Detach a task without changing its state |
| `goalDelete({ goalId, expectedRevision, expectedLinkedTaskCount })` | unary | Delete a goal and preserve its work and files |
| `goalConfirmAchieved({ goalId, expectedRevision, note? })` | unary | Explicitly achieved goal |
| `goalSuggestWork({ goalId })` | unary | Accepted generation id; poll `goalSuggestions` for status |
| `goalSuggestions({ goalId })` | unary | Persisted proposals and generation statuses |
| `goalAcceptSuggestion({ suggestionId, expectedRevision, linkTaskId? })` | unary | Accepted suggestion and created/linked task |
| `libraryManagedRootRelocate({ targetPath })` | unary | `{ root, oldRootRemoved, roots }` after moving the working directory to an empty location |

Task summaries include `pinned`. `taskQuery` returns `{ items, nextCursor? }`; it caps pages at 100, with a fixed 20-item recent scope. Activity summaries are generated by the backend from an allowlist of durable business events; raw event payloads and tool names are not returned as activity text. Activity pages default to 50 and cap at 100.

`observe` emits one `subscribed` frame per stream after attaching its listener, then one frame for each durable `user/message`, `assistant/message`, `turn/start`, or `turn/end` event of the requested session. Other sessions and other event types are not reported: the client reads conversation content from the session service, not from this stream. Stopping iteration, aborting the call signal, or losing the carrier detaches the listener.

Goals use `active` and `achieved` states. Text updates and achievement advance the goal revision; task links only update `updatedAt`. A task can belong to one goal. Goal progress is an informational count by task status, and task completion never achieves its goal. Achieved goals are read-only.

Suggestion generations persist their goal revision, session, request id, and `generating`/`ready`/`failed` status. The model submits one complete array, including an empty array when it has no useful proposal. Suggestions whose saved goal revision is older than the current goal are returned as `stale` and cannot be accepted. Accepting creates an `awaiting_start` task or links an existing same-session task; it never starts an execution. The first real user message sent from the selected task binds to that task. Complex tasks then require a proposed plan and explicit approval; simple tasks start through the same existing work tool path.

Goal suggestion turns use a taskless plugin source and remain isolated until `turn/end`, including after a suggestion batch is saved. Only the goal suggestion tool may run during that turn. Task-bound work snapshots include current goal text, revision, and the task's simple/complex work mode. Activity items expose safe summaries with `goalId`, not raw event payloads.

## Memory and request context

The profile loads the existing `@athena/memory` service, which stores personal memories in the existing `dsh-meow-memory` backend. `memoryList`, `memoryGet`, and `memorySearch` read its active, pending, and archived records. User saves and preference/habit proposals save directly; role/goal proposals remain pending until `memoryConfirm` or `memoryEditPendingAndConfirm`. All mutations use the memory revision shown to the caller. `memoryPermanentlyDelete` accepts archived records only.

`contextMemorySelectionGet` and `contextMemorySelectionSet` manage a task's future memory selection with task-detail and selection revision checks. `contextPreview` reads the next task or request context. `contextRequestSnapshotGet`, `contextExecutionSnapshotGet`, and `contextSnapshotGet` read immutable snapshots saved for model calls. Each execution has a separate baseline containing its frozen file and memory inputs; each real model request stores its own request-series snapshot with the effective task title, objective, linked goal, requirements, plan progress, summary, and rendered context text. Historical snapshots carry these facts directly and do not depend on the current task detail.

## Working directory

The working directory holds `00_待整理` (imported library files), `03_工作文件` (one folder per work) and `.athena` (library storage). Its location is recorded in the work database as the `managed` row of `library_roots`, and the recorded location is authoritative.

A data set that has recorded no location starts from the plugin config `workingDirectory` (set under `config:` of the `athena-app-api` entry), or from `~/Documents/Athena` when the config omits it. The first start creates the folder and records its location; later starts use the recorded location and ignore the config. The chosen location must be absolute: a relative one fails the plugin at load. No environment variable overrides it.

While a work is running, planning, or waiting for plan approval, the Agent runs in that work's folder under `03_工作文件`, or in the approved project directory. A turn bound to no such work runs in the working directory, which is created when it is missing; subagent sessions and goal suggestion turns are not routed. A new conversation is also created in the working directory.

`libraryManagedRootRelocate({ targetPath })` moves the working directory to the location chosen in Settings. A missing target folder is created; an existing one must be empty, and a `.DS_Store` in it does not count. The call fails with `athena-working-directory/busy` while a work is running, planning, or waiting for plan approval (`taskIds` names them), while a document is being read, and while another move runs. It fails with `athena-working-directory/invalid-target` and a `reason` when the path is not absolute (`not-absolute`), is a file or has no existing parent folder (`not-directory`), lies inside or around the current working directory once symlinks are resolved (`nested`), lies inside `DSH_HOME` or the folder the program runs from (`program-directory`), holds files (`not-empty`), when the current working directory no longer exists (`source-missing`), or when the current working directory contains `DSH_HOME` or the folder the program runs from (`contains-program-directory`, with the current working directory as `path`). The last check comes first, before the chosen path is looked at, because a move deletes the old folder.

A move copies the working directory into the target and compares file names and sizes with the original. Symlinks are copied as links, and `.DS_Store` files are not copied. A copy that fails or differs fails with `athena-working-directory/copy-failed` and removes what it created. One database transaction then rewrites the paths under the old location in `library_sources`, `project_request_selections` and `project_execution_bindings`, in the `library_roots` rows of attached external folders that lie inside the old location, and in the managed `library_roots` row; an external folder outside the old location keeps its path. Command results and context snapshots keep the paths they recorded. A work that became active during the copy fails the move with `athena-working-directory/busy` before the transaction starts, and a failed transaction rolls back and removes the copy. Every failure up to the commit leaves the old folder, the database, and the working directory unchanged.

After the commit the shared working directory switches, so the library store, the work runtime, and new conversations use the new location, and the live conversation Agent is pointed at it. An Agent that cannot be pointed is routed again at the start of its next turn. The old folder is deleted last. When that deletion fails, the move still succeeds: the result reports `oldRootRemoved: false` and the old folder keeps its files for the user to delete. The result carries the canonical new `root` and the library `roots`.

Pointing the live conversation Agent records a `working-directory/change` session event and queues the working directory change notice. The next request of that conversation carries the notice and the new `Current working directory` line of the system prompt, so cached prompt tokens are reused only up to the changed line.

The `session_default_cwds` table stays in the work database schema, and nothing reads or writes it.

## Build and load

The package is a workspace member (`packages/*/*`). `pnpm run build` emits `lib/index.js` plus the generated `lib/typert.host.js` and `lib/typert.remote-client.js`; the Typert loader registers the Host artifact whenever this package's Loader entry mounts, so the plugin code registers no descriptors itself.

The package declares `dsh.bundle.patch`, so `dsh plugin --profile <name> add <this directory>` records it as a profile bundle and inserts its own row. `engines.dsh` fixes the runtime version this module was built against.

The client mounts the generated contribution itself:

```ts
import athenaRemote from '@deepseek-ai/dsh-athena-app-api/remote'
await ctx.remote.$mount(athenaRemote)
```

It must not be added to the shared `@deepseek-ai/dsh-api-remotes` assembly; that assembly stays the official-selection list.

## Known limitations and deferred work

- `observe` is live-only: it has no cursor and no replay, so a subscriber that arrives after a change does not receive it. Reconnecting subscribers get a new `subscribed` frame.
- A move checks for running document reads when it starts and for active works at its start and again before it commits. Library imports and other writes into the working directory during the copy are not blocked: a file written after the copy is verified is not in the new location and is deleted with the old folder.
- Activity pagination uses SQLite keyset bounds and the store's append-only sequence; event-type additions require an explicit safe summary mapping before clients can see them.
- `pluginVersion` is a source constant kept equal to `package.json` for M0; a later module may inject it at build time.

## Model connections

`modelConnectionsGet` reads provider statuses and masked key previews. `modelConnectionCheck` probes a configurable provider. `modelConnectionsObserve` streams revisions for refreshing the same state across Athena surfaces. States follow connection probes and real conversation outcomes and reset after credentials or provider settings change.

Athena returns the first five and last four characters for keys of at least sixteen characters, the last two for eight to fifteen, and eight mask dots for shorter keys. This is Athena's scoped exception to DSH's no-key-echo policy. The general credential API retains its existing response fields.

A check sends `ping` with an eight-token output limit and stops on first output. Checks may incur a small provider charge. `connectionCheckTimeoutMs` sets the timeout, defaults to 15000 milliseconds and accepts values from 1000.

## Skills and atomic tools

`capabilitiesGet` reads the current session's installed skills, personal skills and registered atomic tools. `skillGet` reads instructions and personal version history. `skillSave` creates or versions a personal instruction-only skill. `capabilityStateSet` changes skill or tool availability independently.

Personal skills are stored in `athena_skills` and `athena_skill_versions`. Global availability is stored in `athena_capability_state`. Work database schema 19 adds these tables. Assistant configuration accepts optional `toolNames`; existing configurations without that field resolve their original tool profile. New assistant versions store an explicit list, including an empty list when only work-management operations are needed. Older saved versions continue to be readable.

Skill records contain names, descriptions and instructions. Selected instruction snapshots enter the recorded model context. They do not modify the assistant's tool selection. The model decides which admitted operations to call. Disabled skills are omitted from new work; adopted execution snapshots retain their instructions. Atomic tools are selected independently and intersected with the current registry and availability. Global tool availability is also applied through the tool executor's guard. Athena's task, plan, progress and artifact operations remain available to maintain work records. Existing action approval continues to apply.

Installed skills can be read, enabled, disabled and copied into a personal instruction-only skill. Personal copies can be edited and deleted. Tool installation and connection configuration use the existing DSH plugins and MCP setup. The Athena page manages the operations those integrations register.

### Catalog removal and local skill edits

Schema 20 adds `athena_catalog_deleted`. `skillDelete` and `assistantDelete` remove entries from future selection while preserving versions already adopted by work. Assistant removal updates category defaults and clears pending selections. Existing local overrides remain readable. New edits to installed instructions start from an independent personal copy. `skillSave` stores instructions without changing tool permissions.

### Source directories and connections

`skillsGet` and `toolsGet` read independently through a leased preset scope without starting an execution Agent. Skill summaries retain provider and invocation metadata. Personal versions override installed instructions with the same identity.

Tools carry `builtin`, `mcp` or `plugin` provenance. The tool registry records its contributing Fiber so the directory can identify the plugin owner. Schema 21 adds `athena_tool_directory` for MCP descriptions; cached operations from configured but disconnected sources appear unavailable. Athena-prefixed internal operations are automatically admitted alongside the assistant selection.

`toolSourcesGet`, `toolConnectionPreview`, `toolConnectionSave`, `toolConnectionRemove` and `toolConnectionReconnect` delegate to the existing MCP manager and settings services. Preview discovers operations before saving. Raw environment and header values are stored as credential references. `toolPluginInstall` delegates installation to the existing DSH plugin manager. Directory metadata does not enter model context; selected skill instructions and admitted operation schemas follow the existing request setup.

### Default and personal entries

Assistant summaries expose their origin from the identity and head version authors. Builtin heads are default templates and are copied before editing. Previously edited builtin identities remain personal. Installed instructions are default skills. Personal copies have independent identities and histories.

Schema 22 adds `athena_personal_tools`. `personalToolSave` and `personalToolRemove` manage the personal display name and usage notes of a registered operation. The operation identity, schemas, availability and executor are shared. Assistant options show the personal name and notes. Request context includes personal usage notes for selected operations.

### Default and personal directories

Assistant, skill and tool directories have titles, empty states and Default/Personal tabs. Default assistants and skills offer Copy to Personal. Personal entries offer edit/delete actions. Default tool copies save a personal name and usage notes while keeping the registered operation. User-connected MCP and plugin operations appear under Personal.

### Provider card actions and startup state

Model provider cards use the shared overflow menu for Edit and Delete. Delete opens the shared confirmation dialog. Editing exposes the endpoint and replacement key in one form. Deletion removes the selected profile through existing DSH operations. A provider-managed credential is removed only when no other provider references it. The directory requires an actual configured profile, so a shared credential does not create a second provider card. The directory shows configured user profiles and providers with authentication.

The workspace and quick-panel headers display only the selected model connection state: checking, configured, available or unavailable. Work-session initialization and task execution do not override model health.

The assistant directory is published as soon as its response arrives. Capability options load concurrently. Settings actions use the default preset when no work session is selected.

### Appearance

The workspace rail and quick header expose the appearance toggle. Light is the initial palette. An explicit light or dark choice persists across reloads and sets the native theme-source attribute for window controls.

The main chat and independent side chats share the two-column navigation, message bubbles and bottom composer. A tinted background and side marker identify the active destination. Hover or focus a sidebar control for its label and any keyboard shortcut. The moon switches to dark mode and the sun restores light mode. Selecting a destination briefly shows its label while the active marker stays visible. Use + to add a resource or choose an assistant. Dictation is available when the host supports it. Open the centered Athena avatar for recent activity. An event with a matching visible receipt opens its run dialog. Other task events lead to their work detail.

Chat file cards open the pinned version. Their excerpt uses up to 640 characters from that version, including simple tables from Markdown and Word. This is a text preview, without original pagination. If extraction is unavailable the file and version remain accessible. The overflow menu includes version history and work links. Review controls are available on the latest pending output.
