# Athena 模型与连接页 实施计划

工程接口见[助手执行与连接接口](../specs/2026-11-17-athena-runtime-contracts.md)。

**目标：** 设置里的"模型与连接"改为 Athena 自己的列表加详情页：多个服务商、中间打码的密钥、检查连接、设为默认；顶栏和快捷面板顶栏与设置页使用同一个模型状态。

**顺序：** Task 1 后台接口 → Task 2 客户端状态 → Task 3 页面、顶栏与清理 → Task 4 添加服务商 → Task 5 构建与实际检查。每个任务完成、检查通过后单独提交。

## 全局约束

- **路径：** 真实路径不能直接输入。文件工具用 `/tmp/dsh-repo/...`（仓库）和 `/tmp/athena-root/...`（athena 根目录）。命令行先 `cd "$(cd -P /tmp/dsh-repo && pwd)"`；固定的 pnpm 为 `PNPM="$(cd -P /tmp/athena-root && pwd)/.tooling/corepack/v1/pnpm/11.28.5/bin/pnpm.cjs"`，用法 `node "$PNPM" run <script>`。
- **提交：** 分支 `athena-v0.3-ui`，只暂存自己改的文件，走 pre-commit 检查，不用 `--no-verify`，不推送。提交信息末尾一行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。pre-commit 检查整份暂存文件，旧代码的格式问题可以先单独提交一个只改格式的 `style(...)` 提交，并在报告里说明。
- **不调用任何 skill**（不使用 Skill 工具）。
- **仓库规则：** 读一次 `/tmp/dsh-repo/CLAUDE.md` 和 `/tmp/dsh-repo/packages/CLAUDE.md`。尤其是：
  - 每个模块和导出都有简明 JSDoc，函数类导出写 `@param` 和 `@returns`。
  - 不新增 `as unknown`。
  - 空 `catch` 要给错误命名并写明原因，`try` 里只有一条语句。
  - 新增代码单行不超过 140 字符。这条用命令检查：`git diff <BASE> -U0 -- '*.ts' '*.tsx' | grep '^+' | grep -v '^+++' | awk 'length > 141'` 应无输出。
  - `src/types.ts` 只放类型。
  - 行为改动和对应 README 放在同一个提交里。
- **界面文案与样式：**
  - 界面文案只写在 `apps/athena-client/src/client/locales.ts`，中英各一份，用 `verify-client-ui-i18n` 检查。
  - 英文用句首大写。中文两句以内的提示不加句号。
  - CSS 用 `--athena-*` 变量，字重不超过 500。
- **密钥安全：**
  - 完整密钥只在后台进程内存里出现。任何接口返回值、事件、错误信息、日志里都不能出现完整密钥。
  - 后台用测试证明：返回值序列化后不包含原值，只为服务商使用的密钥名读取密钥。
- **构建：**
  - 运行 `DSH_BUILD_SKIP_NATIVE=1 node "$PNPM" run build:artifacts`，本机缺 Node-API 头文件，所以要跳过原生构建。
  - 构建会改动误提交的 `packages/athena/app-api/src/types.d.ts` 和 `types.d.ts.map`，构建后用 `git checkout --` 还原这两个文件。
- **类型检查：**
  - 后台：先 `./node_modules/typescript/bin/tsc -b packages/athena/app-api/tsconfig.json`，再 `node --max-old-space-size=8192 ./node_modules/typescript/bin/tsc -p tsconfig.host.json --noEmit --tsBuildInfoFile "$(mktemp -d)/host.tsbuildinfo"`。基线有 34 个错误，都在未改动的文件里；改动的文件必须为 0。
  - 客户端：`cd apps/athena-client && node ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --composite false --incremental false`。
- **其他检查：**
  - 暂存 lint：`node_modules/.bin/tsx scripts/run-oxlint.ts --config .oxlintrc.staged.json --no-error-on-unmatched-pattern <files>`。
  - app-api 的 `index.ts` 有改动时，用 `gen-config-catalog` 重新生成 `docs/config-catalog.md` 和 `.zh.md`，并确认 `--check` 通过。
- **不碰：** Athena 数据目录、正在运行的 AthenaClaude，以及 `.superpowers/sdd/2026-11-17-athena-data-separation/` 下的数据迁移内容（已暂停）。

---

## Task 1：后台模型连接接口（app-api）

**新建：**
- `packages/athena/app-api/src/model-connections/mask.ts`
- `packages/athena/app-api/src/model-connections/key-refs.ts`
- `packages/athena/app-api/src/model-connections/check.ts`
- `packages/athena/app-api/src/model-connections/registry.ts`

**修改：**
- `packages/athena/app-api/src/types.ts`
- `packages/athena/app-api/src/index.ts`
- `packages/athena/app-api/README.md`
- `docs/config-catalog.md` 和 `docs/config-catalog.zh.md`（重新生成）

**测试：**
- `packages/athena/app-api/tests/model-connections.spec.ts`
- `packages/athena/app-api/tests/model-connections-boot.spec.ts`（写法照 `tests/working-directory-boot.spec.ts`：启动真实的 `AthenaAppApi`，只替换注入的服务）

### 类型（`src/types.ts`，名称和字段照抄）

```ts
/** Why a model provider cannot serve requests. */
export type AthenaModelConnectionReason =
  | 'missing-key' | 'invalid-key' | 'quota' | 'rate-limited' | 'unreachable' | 'unavailable' | 'service-error'

/** Last known state of one provider route in this Host run. */
export interface AthenaModelConnectionStatus {
  readonly state: 'unchecked' | 'checking' | 'available' | 'failed'
  /** Present only when `state` is `failed`. */
  readonly reason?: AthenaModelConnectionReason
  /** ISO time the latest check or request settled. */
  readonly checkedAt?: string
  /** What produced the settled state. */
  readonly via?: 'check' | 'request'
}

/** Masked view of the API key a provider uses; the value itself never leaves the Host. */
export interface AthenaModelKeyPreview {
  readonly ref: string
  readonly masked: string
  /** Where the value came from, as the credential store reports it. */
  readonly source: CredentialSource
  readonly writable: boolean
}

/** One provider's key preview and status. */
export interface AthenaModelConnectionValue {
  readonly provider: string
  /** Absent when no key is configured. */
  readonly key?: AthenaModelKeyPreview
  readonly status: AthenaModelConnectionStatus
}

/** Every configurable provider's key preview and status. */
export interface AthenaModelConnectionsValue {
  /** Increases whenever any status or key preview may have changed. */
  readonly revision: number
  readonly providers: readonly AthenaModelConnectionValue[]
}

/** Check one provider; `model` defaults to the provider's first listed model. */
export interface AthenaModelConnectionCheckRequest {
  readonly provider: string
  readonly model?: string
}

/** Notification that `modelConnectionsGet` should be read again. */
export interface AthenaModelConnectionsFrame {
  readonly revision: number
}
```

- `CredentialSource` 用凭据包里 `describe` 返回值的 `source` 类型：`file | env | project-env | user-env`。见 `packages/credentials/credentials/src/types.ts:67-74`，按实际导出名引用，不要重新定义。
- 在 `types.ts` 里，照 `packages/compaction/compaction-basic/src/types.ts` 的写法，用 `declare module` 给 `LlmRequestPurposeMap` 增加 `'athena-connection-check'`。

### 打码（`mask.ts`）

`maskSecret(value: string): string`：

| 长度 | 显示 |
|---|---|
| ≥ 16 | 前 5 位 + `••••••••` + 后 4 位 |
| 8–15 | `••••••••` + 后 2 位 |
| < 8 | `••••••••` |

### 服务商使用的密钥名（`key-refs.ts`）

`modelKeyRefs(providers, namespaces): ReadonlyMap<string, readonly string[]>`，是纯函数：
- 输入：`ctx.llm.listConfigurableProviders()` 的结果，以及 `ctx.settings.describe()` 的命名空间描述。
- 输出：每个服务商使用的密钥名。
- 规则与 DSH 模型设置页相同：先读服务商设置里的 `apiKeyEnv`；没有时用 `deriveKeyRef(provider)`，即服务商名转大写、非字母数字字符换成 `_`、再加 `_API_KEY`；另外加上 `nativeAuth.env`。参照 `packages/client/ui-settings-models/src/client/store.ts:125-127, 274-286`。
- 测试要覆盖：有 `apiKeyEnv`、没有 `apiKeyEnv`、带 `nativeAuth.env` 三种情况。

### 检查连接（`check.ts`）

`checkModelConnection(llm, request: { provider; model; timeoutMs; signal? }): Promise<{ ok: true } | { ok: false; reason }>`

- 请求：`llm.stream({ provider, model, purpose: 'athena-connection-check', messages: [一条固定的用户消息 'ping'], maxTokens: 8, signal })`。消息的结构照 compaction summarizer 或 `packages/experimental/auto-review/src/index.ts` 的写法。
- 判定：收到第一个 `block-start`、`text-delta`、`reasoning-delta` 或 `finish` 就算成功，并立刻中止请求。超过 `timeoutMs` 就中止，记为 `unreachable`。
- 错误码对应关系（`LlmError.failure.code`）：

| 原因 | 错误码 |
|---|---|
| `missing-key` | `MISSING_CREDENTIAL` |
| `invalid-key` | `INVALID_CREDENTIAL`、`AUTH`、`ACCOUNT_TOKEN_INVALID`、`ACCOUNT_SIGN_IN_REQUIRED` |
| `quota` | `QUOTA`、`ACCOUNT_QUOTA` |
| `rate-limited` | `RATE_LIMIT` |
| `unreachable` | `TRANSPORT`、`TIMEOUT` |
| `unavailable` | `NO_ADAPTER`、`INVALID_REQUEST` |
| `service-error` | 其他所有错误码 |

- 导出 `connectionReason(code): AthenaModelConnectionReason`，供真实请求复用。

### 状态记录（`registry.ts`）

`ModelConnectionRegistry` 按服务商记录状态，并维护一个总 `revision`，每次变化加 1 并通知监听者。

- **检查：**
  - `check(provider, run)`：开始时先置为 `checking`；结束后记为 `available` 或 `failed`，`via` 为 `check`。
  - 同一服务商已经在检查时，直接返回进行中的那个 Promise，不再发第二次请求。
- **失效：**
  - `invalidate(providers | 'all')`：状态回到 `unchecked`，并给该服务商的代数加 1。
  - 代数变化前就开始的检查，结果到达时丢弃，不覆盖新状态。
- **真实请求：**
  - `observeRequest(sessionId, route)` 记下本次请求用的路由。
  - `observeTurnEnd(sessionId, reason)` 按记下的路由更新状态：
    - `completed` 记为 `available`，`via` 为 `request`。
    - `error` 时，原因是 `missing-key`、`invalid-key`、`quota`、`unreachable`，或错误码为 `NO_ADAPTER`，记为 `failed`，`via` 为 `request`。
    - 其他错误和 `aborted` 不改状态。

### 接入 `index.ts`

**依赖与配置：**
- `static inject` 加上 `credentials`；Host 端的 settings 服务名以实际代码为准，见 `packages/settings/settings/src/index.ts` 和 `packages/api/settings-controller/src/index.ts`。
- `Config` 加 `connectionCheckTimeoutMs?: number`，默认 15000，最小 1000，写法同已有的 `workingDirectory`。

**事件：**
- `ctx.on('session/event')` 里：`request/header` 时调用 `observeRequest`，路由用 `event.data.header.config.provider/model`（同 `index.ts` 现有的 `request/header` 监听）；`turn/end` 时调用 `observeTurnEnd`。
- 失效：
  - `credentials/reference-updated` 让使用该密钥名的服务商失效；事件里没有名字时，全部失效。
  - `settings/document-updated` 和 `llm/adapters-updated` 让能确定受影响的服务商失效；确定不了的，全部失效。
  - 事件的数据结构以 Host 端实际类型为准。

**Remote 方法：**
- `@Remote('modelConnectionsGet') modelConnectionsGet(): Promise<AthenaModelConnectionsValue>`
  - 覆盖每个可配置的服务商。
  - 用 `modelKeyRefs` 算出密钥名，对每个名字调用 `ctx.credentials.resolve(ref)`。
  - 有值时返回 `maskSecret`、`source` 和 `writable`。`writable` 来自凭据的 `describe`。
  - 状态从记录里取，没有记录的为 `unchecked`。
- `@Remote('modelConnectionCheck') modelConnectionCheck(request)`
  - 服务商不在目录里时，用 `RemoteError` 拒绝。
  - 没给 `model` 时，用 `ctx.llm.listModels(provider)` 的第一个模型。
    - 抛错时按错误码记为失败。
    - 列表为空时：没有密钥记为 `missing-key`，否则记为 `unavailable`。
  - 返回该服务商的 `AthenaModelConnectionValue`。
- `@Remote({ mode: 'stream' }) async *modelConnectionsObserve(signal)`
  - 立刻发一帧 `{ revision }`，之后每次变化发一帧，可以合并。
  - 写法照现有 `observe`（`index.ts` 约 975-1010 行）：中止或断开时解除监听。
- 插件卸载时，所有监听都要释放。

**README：** 在 app-api README 里：
- 方法表加上这三行；
- 新增"Model connections"一节，说明：
  - 打码规则，以及它是 Athena 对 DSH"密钥不回显"规则的例外，DSH 通用凭据接口不变；
  - 状态的来源和失效规则；
  - 检查请求的内容与费用；
  - 配置项 `connectionCheckTimeoutMs`。

**测试要覆盖：**
- **打码：** 边界长度 7、8、15、16，以及中文和特殊字符。
- **密钥名：** 三种情况。
- **错误码分类：** 每类至少一个错误码。
- **检查请求本身：** 收到首个片段就结束；超时记为 `unreachable`；同一服务商并发检查只调用一次 `llm.stream`；失效后到达的旧结果被丢弃。
- **真实请求更新状态：** 用 `request/header` 加 `turn/end` 事件驱动。
- **启动测试（boot）：**
  - `modelConnectionsGet` 序列化后不包含原密钥；
  - `credentials.resolve` 只用算出的密钥名调用；
  - 密钥更新事件让状态回到 `unchecked`；
  - observe 流先发首帧，状态变化后再发一帧。

**提交：** `feat(athena-app-api): report model connections with masked keys and checks`

---

## Task 2：客户端模型连接状态（athena-client）

**新建：** `apps/athena-client/src/client/state/model-connections.ts`

**修改：**
- `apps/athena-client/src/client/index.ts`：注入与构造。
- `apps/athena-client/package.json`：如需依赖 `@deepseek-ai/dsh-client-ui-settings-models`，写法照仓库约定，DSH 包用 `workspace:*`，并更新 lockfile。

**测试：** `apps/athena-client/tests/model-connections-store.spec.ts`

### 数据来源

- **DSH 服务商行和写操作：** 复用 `@deepseek-ai/dsh-client-ui-settings-models/src/client/store.ts` 的 `ModelsSettingsStore`（行的结构是 `ProviderRow`），以及 `operations.ts` 的 `createModelsOperations`。
  - 这些模块需要 `remote.credentials`、`remote.llm`、`remote.settings`、`remote.session`、`configForms`、`settingsSchema`。在 `index.ts` 照 `packages/client/ui-settings-models/src/client/index.ts:67-70` 注入。
  - 先确认这些服务在 Athena profile 中可用（DSH 模型设置区块目前能在 Athena 里显示，说明可用）。
  - 某个函数没导出，或绑死了 DSH 插件自己的上下文时，先报告 NEEDS_CONTEXT，不要整段复制。
- **Athena 状态：** `remote.athena.modelConnectionsGet/modelConnectionCheck/modelConnectionsObserve`，来自 Task 1，构建后生成在 `/remote` 客户端里，所以先运行一次 `build:artifacts`。
- **模型目录：** `remote.session.modelCatalog()`。
- **当前模型：** 依次取对话的 `modelSelection.next`、`modelSelection.lastUsed`、目录的 `default`。前两项来自 `SharedConversation` 状态。

### 接口（名称照抄）

```ts
/** Display state shared by the settings list, the top bar and the quick bar. */
export type ProviderDisplayState = 'available' | 'configured' | 'checking' | 'unconfigured' | 'failed'

/** One provider as the models page shows it. */
export interface ProviderConnectionView {
  readonly provider: string
  readonly row: ProviderRow
  readonly state: ProviderDisplayState
  readonly reason?: AthenaModelConnectionReason
  readonly checkedAt?: string
  readonly key?: AthenaModelKeyPreview
  readonly models: readonly ModelCatalogModel[]
}

/** Snapshot read by the models page and the status indicators. */
export interface ModelConnectionsState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly providers: readonly ProviderConnectionView[]
  readonly catalog: ModelCatalog | null
  readonly current: ModelSelection | null
  readonly currentState: ProviderDisplayState | null
  readonly currentReason?: AthenaModelConnectionReason
}

/** The single source behind the models page and the status indicators. */
export class ModelConnectionsStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): ModelConnectionsState
  start(): Promise<void>
  check(provider: string, model?: string): Promise<void>
  /** DSH settings rows, operations and refresh, for Task 3 and 4. */
  readonly settings: ModelsSettingsStore
  readonly operations: ModelsOperations
}

/** Top-bar and quick-bar indicator for the given connection phase and current provider state (spec 3.5). */
export function connectionIndicator(input: {
  readonly phase: 'connecting' | 'subscribed' | 'failed'
  readonly running: boolean
  readonly currentState: ProviderDisplayState | null
}): { readonly key: AthenaKey; readonly tone: 'neutral' | 'ok' | 'busy' | 'danger'; readonly modelProblem: boolean }
```

### 规则

- **显示状态：**
  - 行没有密钥时为 `unconfigured`。判断依据是 DSH 行的 `keyConfigured` 或 Athena 的 `key`，用 DSH 行里实际的字段。
  - 有密钥时，`unchecked` 对应 `configured`；`checking`、`available`、`failed` 照原样对应。
- **`connectionIndicator`：** 按 spec 3.5 的表，从上往下判断：
  - 连接中断（`status.failed`，danger）；
  - 接入中（`status.connecting`，neutral）；
  - `currentState` 为 `null`、`unconfigured` 或 `failed` 时，模型不可用（新文案 `status.modelUnavailable`，danger，`modelProblem: true`）；
  - `configured` 或 `checking` 时，接入中；
  - 正在处理（busy）；
  - 随时就绪（ok）。
  - 新文案在 Task 2 加进 `locales.ts`，中文"模型不可用"，英文 "Model unavailable"。
- **自动检查：** 当前模型的服务商为 `configured` 时，调用一次 `check(current.provider, current.model)`。同一服务商在同一个 Athena revision 下只检查一次；失败后不重复检查。
- **刷新：**
  - 收到 `modelConnectionsObserve` 的帧后，重读 `modelConnectionsGet`。
  - 收到 `llm/adapters-updated`、`llm/models-updated`、`credentials/reference-updated`、`credentials/record-updated`、`settings/document-updated`（`ctx.remote.$on`）或 `connection/reset`（`ctx.on`）后，重读模型目录。DSH 行由 `ModelsSettingsStore` 自己刷新，看它的实现，需要时调用它的刷新方法。
- **释放：** 所有监听都在插件 scope 里注册，并随 scope 释放。

**测试要覆盖：**
- 状态合并的全部组合。
- `connectionIndicator` 的完整表格。
- 自动检查只发一次，失败后不循环。
- 事件触发重读。
- 卸载后不再更新。

**提交：** `feat(athena-client): add the shared model connection state`

---

## Task 3：模型与连接页、顶栏与清理

**新建：**
- `apps/athena-client/src/client/settings/model-connections-page.tsx`
- `apps/athena-client/src/client/settings/model-connections-page.module.css`
- `apps/athena-client/src/client/shell/status-chip.tsx`：顶栏、快捷面板顶栏和设置页共用的状态圆点和文字，样式从 `shell.module.css` 的 `.statusConnecting/.statusSubscribed/.statusFailed` 移过来，外观保持不变。

**修改：**
- `settings/page.tsx`："模型与连接"渲染新页面，去掉 `renderModelsSettings`；接受要打开的分区和要选中的服务商。
- `shell/root.tsx`：
  - 接入 store；
  - 顶栏点"模型不可用"时，打开设置的"模型与连接"并选中该服务商；
  - 删掉渲染 `ModelPage` 的分支，视图分支写全。
- `shell/topbar.tsx`、`shell/quick-bar.tsx`：用 `connectionIndicator` 和 `status-chip`；"模型不可用"可点击，并有说明原因的提示（`title` 或 `aria-describedby`）。
- `settings/helpers-page.tsx`：模型下拉改读 store 的 `catalog`。
- `state/shared-conversation.ts`：删除只给旧模型页用的目录成员（`models`、`modelsStatus`、`loadModels`、`modelError` 等，以实际代码为准）；保留 `modelSelection` 和 `selectModel`。
- `locales.ts`：新增文案，删除不再使用的 `model.*` 文案。
- `apps/athena-client/README.md`。

**删除：** `settings/model-page.tsx`、`settings/model-page.module.css`。

**测试：** `apps/athena-client/tests/model-connections-page.spec.tsx`，用 jsdom 加 `@testing-library/react`，写法照 `tests/working-directory-page.spec.tsx`。

### 页面（spec 3.1）

- **左侧列表：**
  - 每行：名称、`status-chip`（可用、已配置、检查中、未配置、不可用加原因）；
  - 默认模型所在的服务商加"默认"标记；
  - 选中的行高亮，可以用键盘上下选择。
- **右侧详情：**
  - **密钥：** 显示打码文本。来源是环境变量时注明不能在这里更换；否则有"更换"按钮，点开后输入新密钥，校验用 DSH 的 `apiKeyFailure`，保存用 `operations`，保存后自动检查。
  - **接口地址：** 显示当前值，"修改"后保存，写法以 DSH `ProviderEditor.tsx` 的地址字段为准。
  - **检查：** 显示"上次检查"（相对时间）和"检查连接"按钮；检查中按钮禁用并显示"检查中…"。
  - **模型列表：** 来自目录分组。默认模型标"默认"，当前对话的下一次模型标"当前使用"；其他模型有"设为默认"按钮，调用 `conversation.selectModel`。
  - **移除服务商：** 只有 DSH 行允许移除时才显示，点后要确认，写法照 DSH 的删除确认。
- **其他：**
  - 没有服务商时显示空状态，并提供"添加服务商"按钮（按钮的功能在 Task 4 实现，本任务先放按钮和占位回调）。
  - 窗口宽度小于 720px 时，列表和详情上下排列。
  - 长地址、长模型名要能换行。
- **不可用原因文案：**

| 原因 | 中文 | 英文 |
|---|---|---|
| `missing-key` | 未填写密钥 | No API key |
| `invalid-key` | 密钥无效 | Invalid API key |
| `quota` | 额度不足 | Quota exhausted |
| `rate-limited` | 请求太频繁 | Too many requests |
| `unreachable` | 无法连接 | Can't connect |
| `unavailable` | 模型不可用 | Model unavailable |
| `service-error` | 服务出错 | Service error |

**测试要覆盖：**
- 列表的状态文字和打码密钥；
- 来自环境变量的密钥没有"更换"；
- 更换密钥的流程，包括非法字符的提示；
- 检查连接显示"检查中…"，之后显示结果；
- 设为默认；
- 移除时的确认；
- 顶栏和快捷面板顶栏四种显示；
- 点"模型不可用"后打开设置并选中对应服务商。

**提交：** `feat(athena-client): replace the models settings with a provider list and shared status`

---

## Task 4：添加服务商

**修改：**
- `settings/model-connections-page.tsx`，必要时拆出 `settings/add-provider.tsx`；
- 对应的 CSS 和 `locales.ts`；
- README 中相关的一句。

**两种方式：**
1. **从服务商目录添加：**
   - 列出还没配置的目录服务商（DSH 目录条目），可以搜索名称；
   - 选中后填密钥并保存；
   - 写入方式与 DSH `ProviderEditor.tsx` 添加目录服务商时相同。
2. **自定义：**
   - 填名称、协议（选项来自 DSH 的 `protocolChoices`）、接口地址、密钥；
   - "获取模型列表"调用 `operations` 里的模型发现（`llm.discoverModels`），成功后勾选模型，失败时显示原因；
   - 保存的写入方式与 DSH `CustomProviderCard.tsx` 相同（`llm-pi-ai` 设置加 `<ROUTE>_API_KEY`）。

**保存后：** 新服务商在列表中被选中，并自动检查一次。保存失败时，保留已填内容并显示原因，包括设置冲突（`settings/conflict`）。

**测试：** 两种方式的成功、校验失败、模型获取失败和保存冲突。

**提交：** `feat(athena-client): add model providers from the catalog or a custom endpoint`

---

## Task 5：构建与实际检查

1. 运行 `build:artifacts`（见全局约束），再还原那两个误提交的文件。
2. 在 `packages/athena/app-api/tests` 和 `apps/athena-client/tests` 下运行全部测试，再运行后台和客户端类型检查、界面文案检查、配置目录 `--check`。
3. 由控制方请用户重启 AthenaClaude（数据不变）。重启后，通过 Playwright 连接 `http://127.0.0.1:9222`（加载方式：`createRequire(join(R, 'apps/web/package.json'))('playwright')` 后 `chromium.connectOverCDP`），脚本放在 `.superpowers/model-connections/` 下，完成以下核对：
   - 打开"助手与设置 → 模型与连接"，截图，看到服务商列表和打码的密钥；
   - 点"检查连接"，结果为"可用"；
   - 顶栏为"随时就绪"；
   - 窗口宽度小于 720px 时截一张图。
   - 不新增服务商，不改密钥，不改默认模型。
4. 报告附上截图路径和命令输出。


## 执行记录（2026-11-17）

### 交付内容

- Task 1 已完成，提交 `a4a111cf`。后台提供打码密钥、连接检查和状态订阅，并根据真实请求更新服务商状态。
- Task 2 已完成，提交 `62dc5902`。客户端统一管理模型目录、服务商状态和当前模型，启动后自动检查当前服务商。
- Task 3 已完成，提交 `37d73d4d`。设置页采用服务商列表与详情布局，完整工作空间和快捷面板共享状态展示，助手读取同一份模型目录。
- Task 4 已完成，提交 `89d0e2bb`。支持目录服务商与自定义服务商，包含模型发现、模型选择、保存及自动检查。
- 集成修正提交 `7dd82777`。DSH 的客户端构建要求插件间通过服务协作，因此在现有模型设置插件上提供 `modelsSettings` 服务，Athena 复用同一份服务商状态、读写操作、协议选项和输入校验。

### 接口类型调整

源码中的凭据来源类型为 `ResolvedCredential['source']`，其类型是由凭据提供方定义的字符串。实现引用该实际类型，环境来源的密钥显示来源提示。完整密钥由后台解析并生成打码预览。

### 验证结果

- `build:artifacts` 的 7 个构建环节通过。
- Athena 前后端与 DSH 服务商状态测试共 267 项通过，模型设置插件注册与释放测试 15 项通过，合计 282 项。
- 客户端界面文案检查、配置目录检查、提交前检查通过。
- 整体类型检查仍有 34 项既有后台错误和 1 项既有客户端错误。客户端错误位于桌面模块 `apps/desktop/src/ipc.ts` 对 `product.ts` 的项目收录配置。本次新增模块的编译通过。
- 用户已重启 AthenaClaude 并自行完成界面检查，确认无需继续界面检查。
- 编译过程中生成到源码目录的临时文件已清理，指定的两份生成声明已恢复。

提交保存在本地分支 `athena-v0.3-ui`。
