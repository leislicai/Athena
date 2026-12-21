# @deepseek-ai/dsh-athena-app-api

Athena application API over the DSH Remote gateway. It registers the `athena` Remote namespace, owns the continuous conversation pointer, and persists goals, work suggestions, tasks, plans, executions, and activity state in its SQLite work store.

The main pointer stays stable when opening a side chat. The Host resolves a side chat UUID within that root to a DSH session via the additive athena_side_chats table. The first human message gives the side chat a title. A task retains its source but can be discussed from any session under the same personal root. A discussion records its own references. Plan messages, execution events, result messages and file cards use the requesting session's local sequence numbers. Side chat progress is available in Today.

A personal side chat can send a summary to its own main conversation through `athena_send_to_main`. The Host checks the current human prompt, side membership, request identity and active turn at publication. Quoted, negative and deferred requests do not authorize delivery. A text-only request excludes files even if a call supplies version IDs. Eligible attachments come from recent deliverables and work discussed here. The Host waits for the main agent to become idle and flushes the DSH inbox insertion before acknowledging. One source request identifies one delivery. The insertion remains searchable. If shutdown clears pending context, the next human turn recovers unadmitted deliveries in order.

Schema 26 adds side chat lifecycle state and plan destinations. The sideChatChange endpoint accepts a side key and resolves the root on the Host. Archive is reversible and keeps work running. Delete requires the revision returned by previewDelete. It stops the session and pauses dependent schedules before closing chat-only work in one database transaction. Independently continued work, retained files, review decisions and the underlying DSH event log survive. A failed stop keeps the chat available for retry.

Chat previews and document readers reuse extracted blocks for the requested file and version. A profile without a Desktop Office runtime can read these cached blocks. Extracting an uncached document still requires that runtime.

The `conversationSearch` endpoint accepts a literal query and returns up to 60 registered conversation IDs. Supplying `withCoverage: true` returns `{ ids, partial, truncated }`. Individual unreadable logs set `partial`. A scan that stops at the match limit with chats remaining sets `truncated`. The host reads cancellable DSH handles, checks released text and rechecks eligible IDs after the final read. No extra message index is stored. Scan cost grows with the total history under this root.

For `taskQuery`, only `all` and `pinned` accept `filters`. They may combine `search`, `hasFiles`, `status`, `history` and `relation` before paging. Supplying filters also requests goal labels and exact delivery versions. Search uses literal, case-insensitive NFC matches on titles, linked goal titles and submitted file names. Changing the query requires a fresh cursor. Goal counts, action selection and linked pages use the same main session and its personal side chats.

When an interrupted turn owns the current execution, the Host releases that execution and records the resumable work state. An explicit empty request binding keeps a new topic separate from focused work. A completed or explicitly paused execution is left alone. Before accepting a result, the Host checks the submitted file versions against their stored bytes and validates the outstanding decision again within the transaction. A duplicate decision is rejected.

Assistant configuration is stored as immutable versions with compare-and-set updates for heads, category defaults, and task-next selection. A request resolves one active version before tool resolution; complex work carries that choice into the task while plan approval is pending. Creating an execution pins the resolved request choice, otherwise the task's next choice, latest exact task pin, or general default. A running execution keeps its pin across resumed requests. Typed step setup supplies assistant instructions and context, the configured model route, and a tool-profile allowlist intersected with currently visible tools. Request snapshots retain the selected assistant metadata; execution readback reports the adopted version and records the actual model route observed in the committed request header.

| Method | Form | Result |
|---|---|---|
| `bootstrap()` | unary | `{ app: 'athena', pluginVersion, dshVersion }` |
| `observe({ sessionId })` | `mode: 'stream'` | `{ sessionId, kind, at }` frames |
| `conversationSearch({ query, withCoverage? })` | unary | Registered chat IDs, optionally with scan coverage |
| `taskQuery({ scope, goalId?, limit?, cursor?, filters? })` | unary | Stable task summaries and optional next cursor |
| `workConversationGet({ sessionId? })` | unary | Conversation work cards and work IDs resolved for the latest message |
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

The model sees up to twelve candidates. Previously unseen work from other chats contributes matching titles on demand. Source chat names are retrieved only when checking details or resolving ambiguity. The work tool matches a supplied title or ID across the personal tree. Ambiguous names return choices. Its history action retrieves matching active personal memories and bounded excerpts with adjacent public messages from up to four chats. Treat these excerpts as reference material. Scheduled reminders use the DSH this_session target. The conversation work tool reads current task facts and can load one linked file version when needed. SQLite records the selected work IDs, detail revisions, and consulted versions for each message. The existing work queue handles explicit requests to advance a task.

In the personal conversation, the configured model can save an explicitly requested long-term goal or create a task in `awaiting_start`. A task can be standalone or linked to an active goal by its exact title. A missing or ambiguous title leaves the work list unchanged. Conversation creation uses the same SQLite records and activity events as the workspace and does not start the task or generate goal suggestions.

Suggestion generations persist their goal revision, session, request id, and `generating`/`ready`/`failed` status. The model submits one complete array, including an empty array when it has no useful proposal. Suggestions whose saved goal revision is older than the current goal are returned as `stale` and cannot be accepted. Accepting creates an `awaiting_start` task or links an existing same-session task; it never starts an execution. The first real user message sent from the selected task binds to that task. Complex tasks then require a proposed plan and explicit approval; simple tasks start through the same existing work tool path.

Athena captures the discussion work on each submitted message. Changing focus later does not reassign queued messages or work. The conversation work tool reads a named work item, switches the discussion when asked, or queues an item in a separate turn without switching. Each action card is stored in SQLite against the originating message and work. The queue runs one work turn at a time, pulls the target's current goal and plan plus its selected or frozen materials, and keeps the card open when a plan or result needs confirmation. The confirmation flow updates the same card and links the produced file versions. Work summaries use an up-to-date overview or the current task facts when an overview is stale.

Goal suggestion turns use a taskless plugin source and remain isolated until `turn/end`, including after a suggestion batch is saved. Only the goal suggestion tool may run during that turn. Task-bound work snapshots include current goal text, revision, and the task's simple/complex work mode. Activity items expose safe summaries with `goalId`, not raw event payloads.

## Memory and request context

The profile loads `@athena/memory` to store personal preferences and habits. User saves and automatic suggestions save directly. On startup, Athena removes the old responsibility and goal categories from personal memory; formal goals remain in the work store. Historical context snapshots remain readable. All memory edits use the revision shown to the caller. `memoryPermanentlyDelete` accepts archived records only.

`contextMemorySelectionGet` and `contextMemorySelectionSet` manage a task's future memory selection with task-detail and selection revision checks. `contextPreview` reads the next task or request context. `contextRequestSnapshotGet`, `contextExecutionSnapshotGet`, and `contextSnapshotGet` read immutable snapshots saved for model calls. Each execution keeps its file inputs and the personal defaults recorded at its start. On each model request, Athena reads current active preferences and habits, applies the task’s selection if present, and sends them as instructions for writing and execution. Instructions given in the current conversation take priority. The request snapshot records the exact versions sent, alongside the effective task title, objective, linked goal, requirements, plan progress, summary, and context text. Historical snapshots carry these facts directly and do not depend on the current task detail.

Demonstration role presets are stored separately from personal memories. The selected role is captured at message or suggestion submission and pinned when work is created. Existing work always uses its own role, including when continued from another discussion. Leaving demo mode restores personal defaults for new work. The request record shows which role preferences and habits were supplied.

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

## Goal planning

Goal analysis reads the selected file versions, linked work outcomes and their registered artifacts before starting a model turn. The model submits current situation, remaining gaps, changes and work suggestions together. Each goal keeps its latest analysis in `.athena/goals/<goalId>/planning.md` under the working directory. `goalSuggestions` returns that analysis and the goal's material references alongside suggestions. Accepting a suggestion as new work selects the goal materials as its initial inputs. The user can review those inputs and start the work from the existing work flow.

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

### Athena and four specialist templates

Athena handles everyday work directly. The `general` entry is an internal default for version and permission compatibility. Settings, mentions and work selection offer four built-in specialists for customer visits, requirements analysis, prototype design and code development. Each has a role, input and deliverable requirements, one instruction-only skill and an explicit atomic tool selection. The five bundled skills register through the existing skill registry and can be copied into personal skills.

Initialization adds missing defaults to existing data sets and appends a builtin version when a system template changes. Category defaults advance only when they still point to the previous system head. Personal assistants and explicitly selected personal defaults retain their identities and versions. The client uses origin and category to distinguish the internal default from personal configurations.

Assistant directory options, create and version-save requests accept an optional session. Without one, capability validation uses the configured default preset and model catalog. Settings reads and writes use a preset lease and do not require an execution Agent.

### Assistant instruction context

The Athena profile supplies the product identity. Request setup applies the current display name and style across work methods. The built-in everyday method omits the catalog description and role, including for existing pins. Specialist and personal descriptions and roles guide the work. The adopted version supplies instructions, input and deliverable requirements and selected skills. Atomic tools follow the admitted tool list. The previous work-method conversion UI is removed, and legacy method-step fields no longer enter request context.
