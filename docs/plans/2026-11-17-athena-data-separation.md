# Athena 程序与数据分离 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 Athena 的工作目录由用户指定并记录在数据库里，agent 空闲时在工作目录里工作，设置里能把工作目录移动到新位置；安装版、AthenaClaude、演示三套数据都放到代码目录之外，结构和规则一致；重新打安装包装到 `~/Applications`，并清理旧数据。

**Execution order:** Task 1–3 改代码并提交；Task 4 写数据集脚本；Task 5 把 AthenaClaude 换到自己的数据；Task 6 搬迁演示数据。Task 6 完成后先做全分支审查，再交给用户试用开发版（AthenaClaude 和演示数据），按反馈完善。用户确认开发版完善后，再一起执行 Task 7 重新打安装包、Task 8 删除旧数据并更新说明（2026-11-17 用户决定）。

**Architecture:** 新增 `AthenaWorkingDirectory`（当前工作目录的唯一持有者），LibraryStore 和 WorkRuntime 都从它读取位置。启动时以数据库记录为准；移动由 `library/relocate.ts` 完成：校验目标、复制并核对、在一个事务里改写路径、切换内存中的位置、删除旧目录。客户端设置页新增"工作目录"标签页，调用新的 `libraryManagedRootRelocate` 远程方法。

**Tech Stack:** TypeScript (ESM, Node ≥ 24.9, `node:sqlite`), React, CSS Modules, vitest, typert remote (`RemoteError`).

**Spec:** `../specs/2026-11-17-athena-data-separation-design.md`

路径约定：`<repo>` = `03_研发代码/athena/vendor/deepseek-harness`，`<athena>` = `03_研发代码/athena`。

## Global Constraints

- 直接在当前工作区（分支 `athena-v0.3-ui`）修改；另一位的抽屉改动已在 `65d6ba74` 提交，`apps/athena-client` 的 `locales.ts`、`README.md` 只做增量编辑，不改动已有段落。
- 每个任务审查通过后提交到 `athena-v0.3-ui`，不推送（2026-11-17 用户决定）。提交走 pre-commit 检查，不用 `--no-verify`。
- 工作目录内部结构不变：`00_待整理/`、`03_工作文件/`、`.athena/`。
- 默认位置 `~/Documents/Athena`；数据库还没记录时，初始位置取 app-api 插件配置 `workingDirectory`（设计 3.1）。`ATHENA_LIBRARY_ROOT`、`ATHENA_DEFAULT_WORKSPACE_ROOT` 不再读取。
- 更改位置：目标必须为空或不存在；不能在 `DSH_HOME` 或程序目录里；不能和当前目录互相包含；有工作在运行、规划或待确认计划时拒绝。
- 失败时新位置清理干净、数据库不变、旧位置原样保留；旧目录删除失败不算失败，单独提示。
- 历史快照（`context_snapshots`）和命令结果（`project_execution_commands`）里的旧路径不改。
- 客户端文案走 `locales.ts`（中英各一份），英文用句首大写；新 CSS 字重 ≤ 500，用 `--athena-*` 变量；中文两句以内的提示不加句号。
- 新代码单行 ≤ 140 字符；不新增 `as unknown`；空 `catch` 要命名错误并说明原因。
- 三套数据（设计 3.4）：安装版 `~/Library/Application Support/Athena/` + `~/Documents/Athena/`；AthenaClaude `~/Library/Application Support/AthenaClaude/` + `~/Documents/AthenaClaude/`；演示 `~/Library/Application Support/Athena 演示/` + `~/Documents/Athena 演示/`。数据目录就是 Electron userData，里面有 `dsh-home/`、`personal-memory/`。
- 模型密钥只复制 `refs.DEEPSEEK_API_KEY`，从不打印；`.credentials.yaml` 权限 600。
- 删除只按设计 3.8 的清单进行，出现清单以外的内容就停下报告。

## Review Focus

1. 目标路径含空格和中文（`Athena 演示`、`03_工作文件`）时移动和路径改写都要正确。→ Task 2 测试 `moves into a folder whose name has spaces and Chinese`。
2. 路径前缀里有 `_`、`%` 时只改写真正位于旧目录下的记录，旁边同前缀的目录（`library_x`）不能被改。→ Task 2 测试 `rebases only paths inside the old root`。
3. 复制中途失败（源文件不可读）时，旧位置完整保留、新位置被清理、数据库不变。→ Task 2 测试 `copy failure leaves everything as it was`。
4. 选中的目标是指向当前工作目录内部的符号链接时，按真实路径判断为互相包含并拒绝。→ Task 2 测试 `refuses a symlink that points inside the current root`。
5. 旧目录删除失败时，移动仍算成功，返回 `oldRootRemoved: false`，数据库已指向新位置。→ Task 2 测试 `reports a kept old folder without failing`。
6. 数据目录名含空格和中文（`Application Support`、`Athena 演示`）时，脚本里所有展开都加引号，报错里的路径完整。→ Task 4 Step 9。
7. 复制模型密钥不打印密钥，目标文件权限 600，目标里的其他条目保留。→ Task 4 Step 8。
8. 重新生成 AthenaClaude 不覆盖已有的 profile 补丁，也不动演示用的 `.desktop-build/development`。→ Task 4 Step 6 代码与 Task 5 Step 3 检查。
9. 搬迁后每个资料来源都能找到文件（`source_path` 全部存在），M4C 的项目目录指向新位置。→ Task 6 Step 4–5。
10. 清理只删清单内的条目，出现清单以外的内容就停下。→ Task 8 Step 2。

---

### Task 1: 工作目录的解析、记录和空闲时的 agent 目录

**Files:**
- Create: `<repo>/packages/athena/app-api/src/working-directory.ts`
- Modify: `<repo>/packages/athena/app-api/src/library/store.ts`（`managedRootPath` 改为读取共享对象；新增 `recordedManagedRoot`、`recordManagedRoot`）
- Modify: `<repo>/packages/athena/app-api/src/work/runtime.ts:46-58,72-84,386-414`（工作文件根目录改为可变；删除 `sessionDefaultCwd`，空闲时进入工作目录）
- Modify: `<repo>/packages/athena/app-api/src/work/store.ts:165-176`（删除 `defaultCwd`、`savedDefaultCwd`；新增 `activeTaskIds`）
- Modify: `<repo>/packages/athena/app-api/src/index.ts:300-320,350,1233,1285`（新增插件配置 `workingDirectory`；启动时解析工作目录；新对话在工作目录里创建；删除对 `ATHENA_LIBRARY_ROOT` 的全部读取）
- Modify: `<repo>/packages/athena/app-api/tests/goal-runtime.spec.ts`、`project-execution-store.spec.ts`、`memory-tools.spec.ts`（`new WorkRuntime(...)` 补上第 8 个参数，传测试临时目录）
- Modify: `<repo>/packages/athena/app-api/README.md`（新增"工作目录"一节）
- Test: `<repo>/packages/athena/app-api/tests/working-directory.spec.ts`

**Interfaces:**
- Produces:
  - `resolveWorkingDirectory(request: { recorded: string | undefined; configured: string | undefined; home: string }): string`
  - app-api 插件配置 `Config { workingDirectory?: string }`：还没记录工作目录的数据集用它作初始位置；不填时为 `~/Documents/Athena`
  - `class AthenaWorkingDirectory { constructor(path: string); root(): string; workFilesRoot(): string; ensure(): Promise<string>; moveTo(path: string): void }`
  - `WORK_FILES_DIR = '03_工作文件'`
  - `LibraryStore.recordedManagedRoot(db: DatabaseSync): string | undefined`（static）
  - `LibraryStore#recordManagedRoot(): Promise<void>`
  - `LibraryStore` 构造参数 `managedRoot: string | AthenaWorkingDirectory`（字符串保持旧测试可用）
  - `WorkRuntime` 第 8 个构造参数 `workspace: string | AthenaWorkingDirectory`，必填、没有默认值（字符串表示工作文件根目录，供测试用）。不给默认值是为了让测试不会在真实的 `~/Documents/Athena` 下建目录，默认位置只在 `resolveWorkingDirectory` 一处出现
  - `WorkRuntime#idleDirectory(): Promise<string>`
  - `WorkStore#activeTaskIds(): string[]`

- [ ] **Step 1: 写失败的测试**

```ts
// <repo>/packages/athena/app-api/tests/working-directory.spec.ts
import { mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/library/store.ts'
import { AthenaWorkingDirectory, resolveWorkingDirectory } from '../src/working-directory.ts'
import { openWorkDatabase } from '../src/work/schema.ts'

describe('Athena working directory', () => {
  let directory: string
  let db: DatabaseSync
  beforeEach(async () => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'athena-wd-')))
    db = await openWorkDatabase(join(directory, 'work.sqlite'))
  })
  afterEach(async () => { db.close(); await rm(directory, { recursive: true, force: true }) })

  it('prefers the recorded location over the configured one and the default', () => {
    expect(resolveWorkingDirectory({ recorded: '/data/a', configured: '/configured', home: '/home/u' })).toBe('/data/a')
    expect(resolveWorkingDirectory({ recorded: undefined, configured: '/configured', home: '/home/u' })).toBe('/configured')
    expect(resolveWorkingDirectory({ recorded: undefined, configured: undefined, home: '/home/u' })).toBe('/home/u/Documents/Athena')
  })

  it('refuses a relative location', () => {
    expect(() => resolveWorkingDirectory({ recorded: 'relative', configured: undefined, home: '/home/u' })).toThrow(/absolute/)
    expect(() => resolveWorkingDirectory({ recorded: undefined, configured: 'relative', home: '/home/u' })).toThrow(/absolute/)
  })

  it('records the location on first start and reads it back', async () => {
    expect(LibraryStore.recordedManagedRoot(db)).toBeUndefined()
    const root = join(directory, 'Athena 演示')
    const library = new LibraryStore(db, new AthenaWorkingDirectory(root))
    await library.recordManagedRoot()
    expect(LibraryStore.recordedManagedRoot(db)).toBe(root)
    expect(realpathSync(root)).toBe(root)
  })

  it('exposes the work files folder under the root', () => {
    const wd = new AthenaWorkingDirectory('/data/a')
    expect(wd.workFilesRoot()).toBe('/data/a/03_工作文件')
    wd.moveTo('/data/b')
    expect(wd.root()).toBe('/data/b')
  })
})
```

先确认 `openWorkDatabase` 的导出位置：`grep -n "export async function openWorkDatabase" <repo>/packages/athena/app-api/src -r`，按实际模块改 import。

- [ ] **Step 2: 运行测试确认失败**

Run: `cd <repo> && ./node_modules/.bin/vitest run packages/athena/app-api/tests/working-directory.spec.ts`
Expected: FAIL，找不到 `../src/working-directory.ts`。

- [ ] **Step 3: 实现 `working-directory.ts`**

```ts
/**
 * Athena working directory: the user-chosen folder holding `00_待整理`, `03_工作文件` and `.athena`.
 * One instance is shared by the library store and the work runtime, so a completed relocation moves both.
 * @module @deepseek-ai/dsh-athena-app-api/working-directory
 */

import { mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

/** Folder under the working directory that holds one folder per work. */
export const WORK_FILES_DIR = '03_工作文件'

/** Inputs for choosing the working directory when the app starts. */
export interface WorkingDirectoryRequest {
  /** Location recorded in the work database; authoritative when present. */
  readonly recorded: string | undefined
  /** `workingDirectory` from the app-api plugin config; the initial location for a data set that has not recorded one. */
  readonly configured: string | undefined
  /** Home directory for the built-in default `~/Documents/Athena`. */
  readonly home: string
}

/**
 * Resolve the working directory for this data set.
 * @param request - recorded location, configured initial location and home directory.
 * @returns the absolute working directory.
 */
export function resolveWorkingDirectory(request: WorkingDirectoryRequest): string {
  const chosen = request.recorded ?? request.configured ?? join(request.home, 'Documents', 'Athena')
  if (!isAbsolute(chosen)) throw new Error(`athena-working-directory: location must be absolute: ${JSON.stringify(chosen)}`)
  return chosen
}

/** Current working directory; `moveTo` is called only after a relocation has committed. */
export class AthenaWorkingDirectory {
  /** @param path - absolute working directory. */
  constructor(private path: string) {}

  /** @returns the working directory. */
  root(): string { return this.path }

  /** @returns the folder holding one folder per work. */
  workFilesRoot(): string { return join(this.path, WORK_FILES_DIR) }

  /**
   * Create the working directory when it is missing.
   * @returns its canonical absolute path.
   */
  async ensure(): Promise<string> {
    await mkdir(this.path, { recursive: true, mode: 0o700 })
    return realpath(this.path)
  }

  /** @param path - absolute location the working directory now lives in. */
  moveTo(path: string): void { this.path = path }
}
```

- [ ] **Step 4: 修改 LibraryStore**

在 `library/store.ts`：

```ts
import { AthenaWorkingDirectory } from '../working-directory.ts'
```

构造函数改为：

```ts
  private readonly directory: AthenaWorkingDirectory
  constructor(
    private readonly db: DatabaseSync,
    managedRoot: string | AthenaWorkingDirectory,
    private readonly work?: WorkStore,
  ) {
    this.directory = typeof managedRoot === 'string' ? new AthenaWorkingDirectory(managedRoot) : managedRoot
  }

  /** Current managed root; follows completed relocations. */
  private get managedRootPath(): string { return this.directory.root() }

  /**
   * Read the working directory recorded by an earlier start.
   * @param db - work database.
   * @returns the recorded absolute path, or undefined for a new data set.
   */
  static recordedManagedRoot(db: DatabaseSync): string | undefined {
    const row = db.prepare('SELECT absolute_path FROM library_roots WHERE root_id=?').get(MANAGED_ROOT_ID) as { absolute_path: string } | undefined
    return row?.absolute_path
  }

  /** Create the working directory and record its location when this data set has none. */
  async recordManagedRoot(): Promise<void> { await this.ensureManagedRoot() }
```

其他使用 `this.managedRootPath` 的地方不用改。

- [ ] **Step 5: 修改 WorkStore**

删除 `defaultCwd(...)` 和 `savedDefaultCwd(...)`（`work/store.ts:165-176`），加入：

```ts
  /** @returns works whose folder may be in use: running, planning or waiting for plan approval. */
  activeTaskIds(): string[] {
    const rows = this.db.prepare("SELECT task_id FROM tasks WHERE status IN ('running','planning','plan_pending')").all() as { task_id: string }[]
    return rows.map(row => row.task_id)
  }
```

`session_default_cwds` 表定义留在 `schema.ts`，不再读写。

- [ ] **Step 6: 修改 WorkRuntime**

构造参数第 8 位改为必填（删除原来读取 `ATHENA_LIBRARY_ROOT` 的默认值；第 9 位 `onTaskAssistantRequest` 仍是可选参数）：

```ts
    workspace: string | AthenaWorkingDirectory,
```

TypeScript 不允许必填参数排在可选参数后面（TS1016），所以第 5–7 位 `libraryRuntime`、`contextRuntime`、`onUserRequestSequence` 从 `name?: T` 改成 `name: T | undefined`（第 4 位 `isGoalTurn` 有默认值，可以保持）。`index.ts` 和测试里所有 `new WorkRuntime(...)` 都要按位置传满前 8 个参数：`goal-runtime.spec.ts`、`project-execution-store.spec.ts`、`memory-tools.spec.ts` 里缺的位置传 `undefined`，第 8 位传测试自己的临时目录（例如 `join(directory, 'workspaces')`，按各文件已有的临时目录变量命名）。

字段与方法：

```ts
  private readonly workspace: string | AthenaWorkingDirectory
  // constructor 体内：this.workspace = workspace

  /** Folder holding one folder per work. A string argument names that folder directly (tests). */
  private get workspaceRoot(): string {
    return typeof this.workspace === 'string' ? this.workspace : this.workspace.workFilesRoot()
  }

  workspaceRootPath(): string { return this.workspaceRoot }

  /**
   * Directory the agent works in when no work is active: the working directory, created when missing.
   * @returns its canonical absolute path.
   */
  async idleDirectory(): Promise<string> {
    const root = typeof this.workspace === 'string' ? dirname(this.workspace) : this.workspace.root()
    await mkdir(root, { recursive: true, mode: 0o700 })
    return realpath(root)
  }
```

`prepareTaskWorkspace` 删除 `const defaultCwd = await this.sessionDefaultCwd(agent)` 和 `this.store.defaultCwd(agent.session.id, defaultCwd)` 两行。删除整个 `sessionDefaultCwd`。`routeWorkingDirectory` 开头改为：

```ts
    const idle = await this.idleDirectory()
    if (task === undefined || binding.task_id !== task.task_id
      || (task.status !== 'running' && task.status !== 'planning' && task.status !== 'plan_pending')) {
      await this.ctx.workingDirectory.set(agent, idle, signal)
      return
    }
```

`prepareTaskWorkspace` 的 `agent` 参数若不再使用，保留参数以免改动调用方，并在 JSDoc 写明"agent 仅用于调用方一致性"——如果 lint 报未使用参数，改名为 `_agent`。

- [ ] **Step 7: 修改 index.ts**

先给 `AthenaAppApi` 加插件配置，写法照 `<repo>/packages/api/workspace-files/src/index.ts`（`import z from '@deepseek-ai/schemastery'`、`export interface Config`、`static Config: z<Config>`、构造函数第二个参数 `config`）：

```ts
/** Athena app-api deployment settings. */
export interface Config {
  /** Absolute initial working directory for a data set that has not recorded one; omitted means `~/Documents/Athena`. */
  workingDirectory?: string
}
```

```ts
  static Config: z<Config> = z.object({
    workingDirectory: z.string().description('Absolute initial working directory for a data set that has not recorded one.'),
  })

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'athenaAppApi', { namespace: 'athena' })
  }
```

（`z.string()` 不加 `.required()` 即可选；以 workspace-files 的实际写法为准。相对路径由 `resolveWorkingDirectory` 在启动时拒绝，属于"配置错误在加载时报错"。）

在打开 `LibraryStore` 处（约 312-319 行）替换为：

```ts
    const workingDirectory = new AthenaWorkingDirectory(resolveWorkingDirectory({
      recorded: LibraryStore.recordedManagedRoot(db), configured: this.config.workingDirectory, home: homedir(),
    }))
    const library = new LibraryStore(db, workingDirectory, store)
    await library.recordManagedRoot()
    this.workingDirectory = workingDirectory
```

新增字段 `private workingDirectory: AthenaWorkingDirectory | undefined` 和：

```ts
  private requireWorkingDirectory(): AthenaWorkingDirectory {
    if (this.workingDirectory === undefined) throw new Error('athena-app-api: working directory was not resolved')
    return this.workingDirectory
  }
```

`workspaceRoot()`（约 1233 行）改为 `return this.requireWorkingDirectory().workFilesRoot()`。
`new WorkRuntime(...)`（约 350 行）在第 8 个参数位置传入 `workingDirectory`（读该调用的完整参数列表，替换当前缺省的位置；第 9 个参数 `onTaskAssistantRequest` 保持不变）。
新对话（约 1285 行）改为 `this.ctx.sessionController.create({ cwd: await this.requireWorkingDirectory().ensure() })`（先确认 `create` 的请求类型里有 `cwd`；没有时按它实际支持的字段传）。

完成后 `grep -rn "ATHENA_LIBRARY_ROOT\|ATHENA_DEFAULT_WORKSPACE_ROOT" <repo>/packages/athena` 应无结果（`lib/` 构建产物除外）。

`packages/athena/app-api/README.md` 在 "## Build and load" 之前加一节 "## Working directory"：工作目录记录在工作数据库 `library_roots` 的 managed 行，以它为准；还没记录时用插件配置 `workingDirectory`，不填为 `~/Documents/Athena`，第一次启动时创建并记录；没有工作在进行时 agent 在工作目录里工作，新对话也在这里创建；`session_default_cwds` 表保留但不再读写。按 `dsh-prose-standard` 的要求写，一段一行。

- [ ] **Step 8: 运行测试**

Run: `cd <repo> && ./node_modules/.bin/vitest run packages/athena/app-api/tests`
Expected: 新测试通过，原有测试全部通过（`library-runtime.spec.ts` 用字符串参数构造 LibraryStore 和 WorkRuntime，行为不变）。

Run: `cd <repo> && ./node_modules/.bin/tsc -p packages/athena/app-api/tsconfig.json --noEmit`（若该包没有独立 tsconfig，用 `pnpm run typecheck` 的对应 face；以仓库 `tsconfig.host.json` 为准）
Expected: 无错误。

Run: `cd <repo> && node_modules/.bin/tsx scripts/run-oxlint.ts --config .oxlintrc.staged.json --no-error-on-unmatched-pattern <本任务改动的 .ts 文件>`
Expected: 无输出（提交时 pre-commit 会跑同样的检查）。

---

### Task 2: 移动工作目录（app-api）

**Files:**
- Create: `<repo>/packages/athena/app-api/src/library/relocate.ts`
- Modify: `<repo>/packages/athena/app-api/src/library/store.ts`（新增 `relocateManagedRoot`）
- Modify: `<repo>/packages/athena/app-api/src/types.ts`（请求/返回类型，`RemoteErrorDetailsMap` 错误码）
- Modify: `<repo>/packages/athena/app-api/src/index.ts`（远程方法 `libraryManagedRootRelocate`）
- Test: `<repo>/packages/athena/app-api/tests/library-relocate.spec.ts`

**Interfaces:**
- Consumes: `AthenaWorkingDirectory`、`WorkStore#activeTaskIds()`（Task 1）
- Produces:
  - `type RelocationRefusal = 'not-absolute' | 'not-directory' | 'not-empty' | 'nested' | 'program-directory' | 'source-missing'`
  - 错误码：`'athena-working-directory/invalid-target'`（details `{ path: string; reason: RelocationRefusal }`）、`'athena-working-directory/busy'`（`{ taskIds: readonly string[] }`）、`'athena-working-directory/copy-failed'`（`{ path: string }`）
  - `checkRelocationTarget(check: { current: string; target: string; protectedRoots: readonly string[] }): Promise<string>`
  - `copyVerified(from: string, to: string): Promise<void>`
  - `rebaseLibraryPaths(db: DatabaseSync, from: string, to: string): number`（只改 `library_sources`，不改 `library_roots`；演示数据迁移会单独复用它）
  - `rebaseProjectPaths(db: DatabaseSync, from: string, to: string): number`（`project_request_selections.source_path/display_path`、`project_execution_bindings.project_root`）
  - `programDirectories(moduleUrl: string, dshHome: string): Promise<string[]>`
  - `LibraryStore#relocateManagedRoot(target: string, protectedRoots: readonly string[], remove?: (path: string) => Promise<void>): Promise<{ root: string; oldRootRemoved: boolean }>`
  - 远程方法 `libraryManagedRootRelocate(request: AthenaWorkingDirectoryRelocateRequest): Promise<AthenaWorkingDirectoryRelocateValue>`
  - `interface AthenaWorkingDirectoryRelocateRequest { readonly targetPath: string }`
  - `interface AthenaWorkingDirectoryRelocateValue { readonly root: string; readonly oldRootRemoved: boolean; readonly roots: readonly AthenaLibraryRootValue[] }`

- [ ] **Step 1: 写失败的测试**

```ts
// <repo>/packages/athena/app-api/tests/library-relocate.spec.ts
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/library/store.ts'
import { rebaseLibraryPaths, rebaseProjectPaths } from '../src/library/relocate.ts'
import { AthenaWorkingDirectory } from '../src/working-directory.ts'
import { openWorkDatabase } from '../src/work/schema.ts'

function source(db: DatabaseSync, fileId: string, path: string): void {
  db.prepare('INSERT INTO library_sources(file_id,source_key,display_path,source_path,root_id,relative_path) VALUES (?,?,?,?,?,?)')
    .run(fileId, `imported:${path}`, path, path, null, null)
}

describe('working directory relocation', () => {
  let base: string
  let db: DatabaseSync
  let wd: AthenaWorkingDirectory
  let library: LibraryStore
  let current: string
  beforeEach(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'athena-move-')))
    db = await openWorkDatabase(join(base, 'work.sqlite'))
    current = join(base, 'library_a')
    wd = new AthenaWorkingDirectory(current)
    library = new LibraryStore(db, wd)
    await library.recordManagedRoot()
    mkdirSync(join(current, '03_工作文件', '示例_1', '03_成果'), { recursive: true })
    writeFileSync(join(current, '03_工作文件', '示例_1', '03_成果', '报告.md'), '内容')
  })
  afterEach(async () => {
    db.close()
    chmodSync(base, 0o755)
    await rm(base, { recursive: true, force: true })
  })

  it('moves into a folder whose name has spaces and Chinese', async () => {
    const target = join(base, 'Athena 演示')
    const result = await library.relocateManagedRoot(target, [])
    expect(result).toEqual({ root: target, oldRootRemoved: true })
    expect(readFileSync(join(target, '03_工作文件', '示例_1', '03_成果', '报告.md'), 'utf8')).toBe('内容')
    expect(existsSync(current)).toBe(false)
    expect(LibraryStore.recordedManagedRoot(db)).toBe(target)
    expect(wd.root()).toBe(target)
  })

  it('rebases only paths inside the old root', () => {
    source(db, 'inside', join(current, '00_待整理', 'a.md'))
    source(db, 'sibling', join(base, 'library_ab', 'b.md'))
    expect(rebaseLibraryPaths(db, current, join(base, 'new'))).toBe(1)
    const rows = db.prepare('SELECT file_id, source_path, source_key FROM library_sources ORDER BY file_id').all() as { file_id: string; source_path: string; source_key: string }[]
    expect(rows).toEqual([
      { file_id: 'inside', source_path: join(base, 'new', '00_待整理', 'a.md'), source_key: `imported:${join(base, 'new', '00_待整理', 'a.md')}` },
      { file_id: 'sibling', source_path: join(base, 'library_ab', 'b.md'), source_key: `imported:${join(base, 'library_ab', 'b.md')}` },
    ])
    expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
  })

  it('rebases project folders inside the old root and keeps the others', () => {
    const selection = db.prepare('INSERT INTO project_request_selections(request_id,session_id,source_path,display_name,display_path,selection_revision,task_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
    selection.run('inside', 's', join(current, '项目'), '项目', join(current, '项目'), 1, null, '')
    selection.run('outside', 's', join(base, 'library_ab', '项目'), '项目', join(base, 'library_ab', '项目'), 1, null, '')
    db.prepare('INSERT INTO project_execution_bindings(execution_id,task_id,project_root,plan_id,plan_version,scope_json,approved_at) VALUES (?,?,?,?,?,?,?)')
      .run('e1', 't1', join(current, '项目'), 'p1', 1, '{}', '')
    expect(rebaseProjectPaths(db, current, join(base, 'new'))).toBe(2)
    const selections = db.prepare('SELECT request_id, source_path, display_path FROM project_request_selections ORDER BY request_id').all()
    expect(selections).toEqual([
      { request_id: 'inside', source_path: join(base, 'new', '项目'), display_path: join(base, 'new', '项目') },
      { request_id: 'outside', source_path: join(base, 'library_ab', '项目'), display_path: join(base, 'library_ab', '项目') },
    ])
    expect(db.prepare('SELECT project_root FROM project_execution_bindings').get()).toEqual({ project_root: join(base, 'new', '项目') })
  })

  it('refuses a folder that is not empty', async () => {
    const target = join(base, 'busy')
    mkdirSync(target)
    writeFileSync(join(target, 'x.txt'), 'x')
    await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({ code: 'athena-working-directory/invalid-target', details: { reason: 'not-empty' } })
    expect(wd.root()).toBe(current)
  })

  it('refuses a symlink that points inside the current root', async () => {
    const link = join(base, 'link')
    symlinkSync(join(current, '03_工作文件'), link)
    await expect(library.relocateManagedRoot(link, [])).rejects.toMatchObject({ details: { reason: 'nested' } })
  })

  it('refuses a location inside a protected directory', async () => {
    const home = join(base, 'dsh-home')
    mkdirSync(home)
    await expect(library.relocateManagedRoot(join(home, 'w'), [home])).rejects.toMatchObject({ details: { reason: 'program-directory' } })
  })

  it('copy failure leaves everything as it was', async () => {
    const unreadable = join(current, '03_工作文件', '示例_1', '03_成果', '报告.md')
    chmodSync(unreadable, 0o000)
    const target = join(base, 'target')
    await expect(library.relocateManagedRoot(target, [])).rejects.toMatchObject({ code: 'athena-working-directory/copy-failed' })
    chmodSync(unreadable, 0o644)
    expect(existsSync(target)).toBe(false)
    expect(LibraryStore.recordedManagedRoot(db)).toBe(current)
    expect(readFileSync(unreadable, 'utf8')).toBe('内容')
  })

  it('reports a kept old folder without failing', async () => {
    const target = join(base, 'kept')
    const result = await library.relocateManagedRoot(target, [], async () => { throw new Error('EPERM') })
    expect(result).toEqual({ root: target, oldRootRemoved: false })
    expect(LibraryStore.recordedManagedRoot(db)).toBe(target)
    expect(existsSync(current)).toBe(true)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd <repo> && ./node_modules/.bin/vitest run packages/athena/app-api/tests/library-relocate.spec.ts`
Expected: FAIL，找不到 `../src/library/relocate.ts`。

- [ ] **Step 3: 实现 `library/relocate.ts`**

```ts
/**
 * Moving the Athena working directory: target checks, verified copy and rebasing of library paths.
 * @module @deepseek-ai/dsh-athena-app-api/library/relocate
 */

import { cp, lstat, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { RelocationRefusal } from '../types.ts'

const IGNORED_ENTRIES = new Set(['.DS_Store'])

function refuse(path: string, reason: RelocationRefusal): RemoteError<'athena-working-directory/invalid-target'> {
  return new RemoteError('athena-working-directory/invalid-target', `athena-working-directory: ${reason}: ${path}`, { path, reason })
}

function within(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

async function existingDirectory(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory() } catch (missing) {
    // A missing path is a valid new target; any other stat failure surfaces from realpath below.
    void missing
    return false
  }
}

/**
 * Check a user-chosen location and return its canonical form.
 * @param check - canonical current root, chosen path and directories the working directory must stay out of.
 * @returns the canonical target; its parent exists and the target itself is missing or empty.
 */
export async function checkRelocationTarget(check: {
  readonly current: string
  readonly target: string
  readonly protectedRoots: readonly string[]
}): Promise<string> {
  if (!isAbsolute(check.target)) throw refuse(check.target, 'not-absolute')
  let canonical: string
  if (await existingDirectory(check.target)) {
    canonical = await realpath(check.target)
    const entries = (await readdir(canonical)).filter(name => !IGNORED_ENTRIES.has(name))
    if (entries.length > 0) throw refuse(check.target, 'not-empty')
  } else {
    let parent: string
    try { parent = await realpath(dirname(check.target)) } catch (missingParent) {
      void missingParent
      throw refuse(check.target, 'not-directory')
    }
    canonical = join(parent, basename(check.target))
  }
  if (within(check.current, canonical) || within(canonical, check.current)) throw refuse(check.target, 'nested')
  if (check.protectedRoots.some(root => within(root, canonical))) throw refuse(check.target, 'program-directory')
  return canonical
}

async function inventory(root: string): Promise<Map<string, number>> {
  const files = new Map<string, number>()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(relative(root, path), entry.isSymbolicLink() ? -1 : (await lstat(path)).size)
  }
  return files
}

/**
 * Copy every entry of `from` into `to` and check that names and sizes match.
 * @param from - canonical current root.
 * @param to - canonical target, missing or empty.
 */
export async function copyVerified(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true })
  const [source, copy] = await Promise.all([inventory(from), inventory(to)])
  const mismatch = source.size !== copy.size || [...source].some(([path, size]) => copy.get(path) !== size)
  if (mismatch) throw new Error(`athena-working-directory: copy of ${from} does not match the original`)
}

function rebase(value: string | null, from: string, to: string): string | null {
  if (value === null) return null
  if (value === from) return to
  return value.startsWith(`${from}${sep}`) ? `${to}${value.slice(from.length)}` : null
}

/**
 * Point library source records under `from` at `to`. Runs inside the caller's transaction; `library_roots` is left to the caller.
 * @param db - work database.
 * @param from - canonical old folder.
 * @param to - canonical new folder.
 * @returns how many source rows changed.
 */
export function rebaseLibraryPaths(db: DatabaseSync, from: string, to: string): number {
  const rows = db.prepare('SELECT rowid, source_key, display_path, source_path FROM library_sources').all() as {
    rowid: number; source_key: string; display_path: string | null; source_path: string | null
  }[]
  const update = db.prepare('UPDATE library_sources SET source_key=?, display_path=?, source_path=? WHERE rowid=?')
  let changed = 0
  for (const row of rows) {
    const colon = row.source_key.indexOf(':')
    const keyPath = rebase(row.source_key.slice(colon + 1), from, to)
    const sourcePath = rebase(row.source_path, from, to)
    const displayPath = rebase(row.display_path, from, to)
    if (keyPath === null && sourcePath === null && displayPath === null) continue
    update.run(keyPath === null ? row.source_key : `${row.source_key.slice(0, colon + 1)}${keyPath}`,
      displayPath ?? row.display_path, sourcePath ?? row.source_path, row.rowid)
    changed += 1
  }
  return changed
}

/**
 * Point pending project selections and project bindings under `from` at `to`. Runs inside the caller's transaction.
 * Command results and context snapshots keep their recorded paths.
 * @param db - work database.
 * @param from - canonical old folder.
 * @param to - canonical new folder.
 * @returns how many project rows changed.
 */
export function rebaseProjectPaths(db: DatabaseSync, from: string, to: string): number {
  let changed = 0
  const selections = db.prepare('SELECT request_id, source_path, display_path FROM project_request_selections').all() as {
    request_id: string; source_path: string; display_path: string
  }[]
  const updateSelection = db.prepare('UPDATE project_request_selections SET source_path=?, display_path=? WHERE request_id=?')
  for (const row of selections) {
    const sourcePath = rebase(row.source_path, from, to)
    const displayPath = rebase(row.display_path, from, to)
    if (sourcePath === null && displayPath === null) continue
    updateSelection.run(sourcePath ?? row.source_path, displayPath ?? row.display_path, row.request_id)
    changed += 1
  }
  const bindings = db.prepare('SELECT execution_id, project_root FROM project_execution_bindings').all() as { execution_id: string; project_root: string }[]
  const updateBinding = db.prepare('UPDATE project_execution_bindings SET project_root=? WHERE execution_id=?')
  for (const row of bindings) {
    const projectRoot = rebase(row.project_root, from, to)
    if (projectRoot === null) continue
    updateBinding.run(projectRoot, row.execution_id)
    changed += 1
  }
  return changed
}

/**
 * Directories the working directory must stay out of: `DSH_HOME` and the folder this program runs from.
 * @param moduleUrl - `import.meta.url` of the calling module.
 * @param dshHome - `DSH_HOME` of this data set.
 * @returns canonical directories that exist.
 */
export async function programDirectories(moduleUrl: string, dshHome: string): Promise<string[]> {
  const found: string[] = []
  for (const candidate of [dshHome, programRoot(fileURLToPath(moduleUrl))]) {
    try { found.push(await realpath(candidate)) } catch (missing) {
      void missing
      // A directory that does not exist yet cannot contain the target.
    }
  }
  return found
}

function programRoot(modulePath: string): string {
  let directory = dirname(modulePath)
  for (;;) {
    if (directory.endsWith('.app')) return directory
    try { if (readdirSyncSafe(directory).includes('pnpm-workspace.yaml')) return directory } catch (unreadable) { void unreadable }
    const parent = dirname(directory)
    if (parent === directory) return dirname(modulePath)
    directory = parent
  }
}
```

`readdirSyncSafe` 用 `node:fs` 的 `readdirSync` 实现（在文件顶部 `import { readdirSync } from 'node:fs'`，直接调用 `readdirSync(directory)`，去掉 `Safe` 包装）。写入时把上面的 `readdirSyncSafe(directory)` 写成 `readdirSync(directory)`。

空 `catch` 的写法遵守仓库约定：每个 `catch` 命名错误并说明原因；若 lint 不接受 `void x`，改为在注释里说明并使用 `catch { ... }` 以外的已有写法（参考仓库中现有空 catch 的样式：`grep -rn "catch (" <repo>/packages/athena/app-api/src | head`）。

- [ ] **Step 4: LibraryStore#relocateManagedRoot**

```ts
import { checkRelocationTarget, copyVerified, rebaseLibraryPaths, rebaseProjectPaths } from './relocate.ts'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

  /**
   * Move the working directory and everything in it to an empty location.
   * @param target - chosen location; must be missing or empty.
   * @param protectedRoots - canonical directories the working directory must stay out of.
   * @param remove - deletes the old folder after the switch; injectable for tests.
   * @returns the canonical new root and whether the old folder was deleted.
   */
  async relocateManagedRoot(target: string, protectedRoots: readonly string[],
    remove: (path: string) => Promise<void> = path => rm(path, { recursive: true, force: true })): Promise<{ root: string; oldRootRemoved: boolean }> {
    if (this.extractionJobs.size > 0) throw new RemoteError('athena-working-directory/busy', 'athena-working-directory: documents are being read', { taskIds: [] })
    let current: string
    try { current = await realpath(this.managedRootPath) } catch (missing) {
      throw new RemoteError('athena-working-directory/invalid-target', 'athena-working-directory: current folder is missing',
        { path: this.managedRootPath, reason: 'source-missing' }, { cause: missing })
    }
    const next = await checkRelocationTarget({ current, target, protectedRoots })
    const created = !(await pathExists(next))
    const cleanup = async (): Promise<void> => {
      if (created) await rm(next, { recursive: true, force: true })
      else for (const name of await readdir(next)) await rm(join(next, name), { recursive: true, force: true })
    }
    try { await copyVerified(current, next) } catch (copyError) {
      await cleanup()
      throw new RemoteError('athena-working-directory/copy-failed', 'athena-working-directory: copy failed', { path: next }, { cause: copyError })
    }
    try {
      this.write(() => {
        rebaseLibraryPaths(this.db, current, next)
        rebaseProjectPaths(this.db, current, next)
        this.db.prepare("UPDATE library_roots SET absolute_path=?, status='online' WHERE root_id=?").run(next, MANAGED_ROOT_ID)
      })
    } catch (dbError) {
      await cleanup()
      throw dbError
    }
    this.directory.moveTo(next)
    try { await remove(current); return { root: next, oldRootRemoved: true } } catch (removeError) {
      // The move is committed; the leftover copy is reported to the user instead of failing the move.
      void removeError
      return { root: next, oldRootRemoved: false }
    }
  }
```

`this.write` 的签名以 store.ts 中现有实现为准（同步回调、加入已有事务）。`pathExists` 已在 store.ts 中定义，直接复用。

- [ ] **Step 5: 类型与远程方法**

`types.ts` 增加：

```ts
/** Request to move the working directory to an empty location chosen in Settings. */
export interface AthenaWorkingDirectoryRelocateRequest { readonly targetPath: string }

/** A completed working directory move. */
export interface AthenaWorkingDirectoryRelocateValue {
  /** Canonical new location. */
  readonly root: string
  /** False when the old folder could not be deleted and still holds a copy. */
  readonly oldRootRemoved: boolean
  /** Library roots after the move. */
  readonly roots: readonly AthenaLibraryRootValue[]
}
```

错误码的类型声明也放在 `types.ts`（`src/types.ts` 只放类型；写法照 `<repo>/packages/schedule/schedule/src/types.ts` 里的 `declare module` 合并）：

```ts
/** Why a chosen location cannot hold the working directory. */
export type RelocationRefusal = 'not-absolute' | 'not-directory' | 'not-empty' | 'nested' | 'program-directory' | 'source-missing'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The chosen location cannot hold the working directory; nothing changed. */
    'athena-working-directory/invalid-target': { readonly path: string; readonly reason: RelocationRefusal }
    /** A work is running, planning or waiting for plan approval; nothing changed. */
    'athena-working-directory/busy': { readonly taskIds: readonly string[] }
    /** Copying or verifying failed; the new location was cleaned and nothing changed. */
    'athena-working-directory/copy-failed': { readonly path: string }
  }
}
```

`relocate.ts` 用 `import type { RelocationRefusal } from '../types.ts'` 引用它；`types.ts` 里不加任何运行时 `import`。

`index.ts` 增加（放在 `libraryRootAttach` 之后）：

```ts
  /**
   * Move the working directory to an empty location; refused while a work is active.
   * @param request - chosen location.
   * @returns the new location, whether the old folder was deleted, and the library roots.
   */
  @Remote('libraryManagedRootRelocate')
  async libraryManagedRootRelocate(request: AthenaWorkingDirectoryRelocateRequest): Promise<AthenaWorkingDirectoryRelocateValue> {
    const busy = this.requireStore().activeTaskIds()
    if (busy.length > 0) throw new RemoteError('athena-working-directory/busy', 'athena-working-directory: a work is active', { taskIds: busy })
    const moved = await this.libraryStore().relocateManagedRoot(request.targetPath, await programDirectories(import.meta.url, this.requireDshHome()))
    await this.moveIdleAgentTo(moved.root)
    return { ...moved, roots: await this.libraryStore().roots() }
  }

  /** Point the live continuous-session agent at the new working directory; idle sessions pick it up on their next turn. */
  private async moveIdleAgentTo(root: string): Promise<void> {
    const pointer = await this.pointer?.get(CONTINUOUS_SESSION_KEY)
    if (pointer === undefined) return
    const agent = this.ctx.agents.get(brandString<SessionId>(pointer.sessionId))
    if (agent !== undefined) await this.ctx.workingDirectory.set(agent, root)
  }
```

`requireDshHome()`：启动时（约 300 行）已经算出 `const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')`，把它存进字段 `private dshHome: string | undefined`，`requireDshHome()` 读取它（未打开时报错，写法同 `requireWorkingDirectory()`），不要在这里再算一遍。
`requireStore()`：使用 index.ts 中已有的取 WorkStore 的方法（`grep -n "private .*Store(): WorkStore\|this.store ===" index.ts`）；`this.pointer.get` 的调用方式以 1278 行附近现有用法（`table.get(CONTINUOUS_SESSION_KEY)`）为准。

- [ ] **Step 6: 运行测试**

Run: `cd <repo> && ./node_modules/.bin/vitest run packages/athena/app-api/tests`
Expected: 全部通过。若 `copy failure` 测试以 root 身份运行（chmod 不生效）会失败，属环境问题，需在报告中说明。

`index.ts` 的改动会让 `docs/config-catalog.md`、`docs/config-catalog.zh.md` 里的行号失效：运行仓库的 `gen-config-catalog` 脚本重新生成，并确认它的 `--check` 通过，两个文件随本任务提交。

Run: `cd <repo> && ./node_modules/typescript/bin/tsc -b packages/athena/app-api/tsconfig.json && node --max-old-space-size=8192 ./node_modules/typescript/bin/tsc -p tsconfig.host.json --noEmit --tsBuildInfoFile "$(mktemp -d)/host.tsbuildinfo"`
Expected: 本任务改动的文件里没有错误；其余错误与基线（Task 1 记录的 34 条）相同。

Run: 对本任务新增的行检查长度，例如 `git diff <BASE> -U0 -- '*.ts' | grep '^+' | grep -v '^+++' | awk 'length > 141'`
Expected: 无输出。

---

### Task 3: 设置页"工作目录"（客户端）

**Files:**
- Create: `<repo>/apps/athena-client/src/client/settings/working-directory-page.tsx`
- Create: `<repo>/apps/athena-client/src/client/settings/working-directory-page.module.css`
- Modify: `<repo>/apps/athena-client/src/client/settings/page.tsx`（新增标签页）
- Modify: `<repo>/apps/athena-client/src/client/state/library.ts`（`LibraryRemoteFace` 加方法；`relocateManagedRoot` 动作和状态）
- Modify: `<repo>/apps/athena-client/src/client/shell/root.tsx`（把 library 状态和选目录桥接传给设置页）
- Modify: `<repo>/apps/athena-client/src/client/locales.ts`（中英文案；若 `locale/zh.json`、`locale/en.json` 是同一套键的镜像，同步加入）
- Test: `<repo>/apps/athena-client/tests/working-directory-page.spec.tsx`

**Interfaces:**
- Consumes: 远程方法 `libraryManagedRootRelocate`、错误码（Task 2）；`window.__DSH_DIRECTORY_PICKER__.pick(): Promise<string | null>`
- Produces:
  - `LibraryStore#relocateManagedRoot(targetPath: string): Promise<void>`（客户端状态）
  - 状态字段 `relocation: { readonly phase: 'idle' | 'moving' | 'moved' | 'failed'; readonly code?: string; readonly oldRootRemoved?: boolean }`
  - `WorkingDirectoryPage(props: { t; root: AthenaLibraryRootValue | undefined; relocation; onPick(): Promise<string | null>; onRelocate(path: string): void })`

- [ ] **Step 1: 先读现有代码确定接线方式**

先在 `<repo>` 运行一次 `build:artifacts`（固定 pnpm：`node "$(cd -P /tmp/athena-root && pwd)/.tooling/corepack/v1/pnpm/11.28.5/bin/pnpm.cjs" run build:artifacts`），让生成的 app-api `/remote` 客户端和类型包含 Task 2 新增的 `libraryManagedRootRelocate`、请求/返回类型和 `RelocationRefusal`（含 `contains-program-directory`）。

Run: `sed -n '1,80p' <repo>/apps/athena-client/src/client/settings/page.tsx`；`grep -n "SettingsPage" <repo>/apps/athena-client/src/client/shell/root.tsx`；`sed -n '30,80p' <repo>/apps/athena-client/src/client/state/library.ts`；`grep -rn "dsh-athena-app-api" <repo>/apps/athena-client/src | head`；`cat <repo>/apps/athena-client/locale/zh.json`；查看一个现有组件测试的写法（`ls <repo>/apps/athena-client/tests/*.spec.tsx | head`，读其中一个的前 40 行）。
据此确认：设置页标签状态的类型、`SettingsPage` 的 props 传入位置、客户端从哪个模块拿 app-api 类型（错误码声明需要在该模块的依赖链里）、`t()` 是否支持参数、测试用的渲染工具。

- [ ] **Step 2: 写失败的测试**

```tsx
// <repo>/apps/athena-client/tests/working-directory-page.spec.tsx
// 渲染工具与 t() 的构造方式按 Step 1 读到的现有测试写法调整。
import { describe, expect, it, vi } from 'vitest'
import { WorkingDirectoryPage } from '../src/client/settings/working-directory-page.tsx'

const root = { rootId: 'athena-managed-library', kind: 'managed', displayName: 'Athena资料库',
  displayPath: '/Users/u/Documents/Athena', status: 'online', attachedAt: '' } as const

describe('WorkingDirectoryPage', () => {
  it('shows the current location and asks before moving', async () => {
    const onRelocate = vi.fn()
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => '/Users/u/Documents/Athena 演示', onRelocate })
    expect(view.getByText('/Users/u/Documents/Athena')).toBeTruthy()
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.getByText('/Users/u/Documents/Athena 演示')).toBeTruthy()
    expect(onRelocate).not.toHaveBeenCalled()
    await view.click(view.getByRole('button', { name: '移动' }))
    expect(onRelocate).toHaveBeenCalledWith('/Users/u/Documents/Athena 演示')
  })

  it('does nothing when the picker is cancelled', async () => {
    const onRelocate = vi.fn()
    const view = renderPage({ root, relocation: { phase: 'idle' }, onPick: async () => null, onRelocate })
    await view.click(view.getByRole('button', { name: '更改位置…' }))
    expect(view.queryByRole('button', { name: '移动' })).toBeNull()
  })

  it('disables the button while moving', () => {
    const view = renderPage({ root, relocation: { phase: 'moving' }, onPick: async () => null, onRelocate: vi.fn() })
    expect((view.getByRole('button', { name: '正在移动…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('explains a refused move', () => {
    const view = renderPage({ root, relocation: { phase: 'failed', code: 'athena-working-directory/busy' }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('有工作正在进行，结束后再更改')).toBeTruthy()
  })

  it('explains a refused move of a folder that holds program data', () => {
    const view = renderPage({ root, relocation: { phase: 'failed', code: 'contains-program-directory' }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('当前工作目录里有 Athena 程序或内部数据，不能移动')).toBeTruthy()
  })

  it('warns when the old folder was kept', () => {
    const view = renderPage({ root, relocation: { phase: 'moved', oldRootRemoved: false }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('已移动，但旧文件夹没能删除，可以手动删除')).toBeTruthy()
  })

  it('marks a missing folder', () => {
    const view = renderPage({ root: { ...root, status: 'offline' }, relocation: { phase: 'idle' }, onPick: async () => null, onRelocate: vi.fn() })
    expect(view.getByText('找不到这个文件夹')).toBeTruthy()
  })
})
```

`renderPage` 在测试文件内实现：用现有测试的渲染方式挂载 `<WorkingDirectoryPage t={t} {...props} />`，`t` 用 `locales.ts` 的中文词典。

- [ ] **Step 3: 运行测试确认失败**

Run: `cd <repo> && ./node_modules/.bin/vitest run apps/athena-client/tests/working-directory-page.spec.tsx`
Expected: FAIL，模块不存在。

- [ ] **Step 4: 文案（locales.ts，中文段和英文段各加一组）**

```ts
  'settings.workingDirectory': '工作目录',
  'settings.workingDirectory.description': 'Athena 的资料和每项工作的文件都放在这里。没有工作在进行时，助手也在这里工作',
  'settings.workingDirectory.location': '当前位置',
  'settings.workingDirectory.offline': '找不到这个文件夹',
  'settings.workingDirectory.change': '更改位置…',
  'settings.workingDirectory.confirm': '把当前位置里的全部内容移动到',
  'settings.workingDirectory.move': '移动',
  'settings.workingDirectory.cancel': '取消',
  'settings.workingDirectory.moving': '正在移动…',
  'settings.workingDirectory.moved': '已移动到新位置',
  'settings.workingDirectory.oldKept': '已移动，但旧文件夹没能删除，可以手动删除',
  'settings.workingDirectory.error.busy': '有工作正在进行，结束后再更改',
  'settings.workingDirectory.error.notEmpty': '请选择一个空文件夹',
  'settings.workingDirectory.error.nested': '新位置不能在当前工作目录里面，也不能包含它',
  'settings.workingDirectory.error.program': '不能放在 Athena 程序或内部数据目录里',
  'settings.workingDirectory.error.copyFailed': '移动没有完成，文件仍在原位置',
  'settings.workingDirectory.error.generic': '没能更改位置',
  'settings.workingDirectory.error.picker': '没能打开选择文件夹的窗口',
  'settings.workingDirectory.error.containsProgram': '当前工作目录里有 Athena 程序或内部数据，不能移动',
```

```ts
  'settings.workingDirectory': 'Working directory',
  'settings.workingDirectory.description': 'Athena keeps your materials and the files for each work here. When no work is running, the assistant works here too.',
  'settings.workingDirectory.location': 'Current location',
  'settings.workingDirectory.offline': 'This folder can’t be found',
  'settings.workingDirectory.change': 'Change location…',
  'settings.workingDirectory.confirm': 'Move everything in the current location to',
  'settings.workingDirectory.move': 'Move',
  'settings.workingDirectory.cancel': 'Cancel',
  'settings.workingDirectory.moving': 'Moving…',
  'settings.workingDirectory.moved': 'Moved to the new location',
  'settings.workingDirectory.oldKept': 'Moved, but the old folder couldn’t be deleted. You can delete it yourself.',
  'settings.workingDirectory.error.busy': 'A work is in progress. Change the location after it finishes.',
  'settings.workingDirectory.error.notEmpty': 'Choose an empty folder.',
  'settings.workingDirectory.error.nested': 'The new location can’t be inside the current folder or contain it.',
  'settings.workingDirectory.error.program': 'The new location can’t be inside Athena’s program or internal data folders.',
  'settings.workingDirectory.error.copyFailed': 'The move didn’t finish. Your files are still in the old location.',
  'settings.workingDirectory.error.generic': 'Couldn’t change the location.',
  'settings.workingDirectory.error.picker': 'Couldn’t open the folder picker.',
  'settings.workingDirectory.error.containsProgram': 'The current folder contains Athena’s program or internal data and can’t be moved.',
```

用 Edit 在两个词典里 `'settings.models'` 那一行之后插入，避免碰到另一位正在改的段落。

- [ ] **Step 5: 组件**

```tsx
// <repo>/apps/athena-client/src/client/settings/working-directory-page.tsx
/** Settings section showing the Athena working directory and moving it to a new location. */
import { useState } from 'react'
import type { AthenaLibraryRootValue } from '<Step 1 确认的类型模块>'
import css from './working-directory-page.module.css'

/** Progress of the latest move request. */
export interface RelocationState {
  readonly phase: 'idle' | 'moving' | 'moved' | 'failed'
  readonly code?: string
  readonly oldRootRemoved?: boolean
}

interface Props {
  readonly t: (key: string) => string
  readonly root: AthenaLibraryRootValue | undefined
  readonly relocation: RelocationState
  readonly onPick: () => Promise<string | null>
  readonly onRelocate: (path: string) => void
}

const ERROR_KEYS: Readonly<Record<string, string>> = {
  'athena-working-directory/busy': 'settings.workingDirectory.error.busy',
  'athena-working-directory/copy-failed': 'settings.workingDirectory.error.copyFailed',
  'not-empty': 'settings.workingDirectory.error.notEmpty',
  nested: 'settings.workingDirectory.error.nested',
  'program-directory': 'settings.workingDirectory.error.program',
  'contains-program-directory': 'settings.workingDirectory.error.containsProgram',
  picker: 'settings.workingDirectory.error.picker',
}

/**
 * Working directory section.
 * @param props - current root, move progress, folder picker and move action.
 * @returns the section.
 */
export function WorkingDirectoryPage({ t, root, relocation, onPick, onRelocate }: Props) {
  const [pending, setPending] = useState<string | null>(null)
  const [pickerFailed, setPickerFailed] = useState(false)
  const moving = relocation.phase === 'moving'
  const errorKey = pickerFailed ? ERROR_KEYS.picker
    : relocation.phase === 'failed' ? (ERROR_KEYS[relocation.code ?? ''] ?? 'settings.workingDirectory.error.generic') : undefined
  const pick = (): void => {
    setPickerFailed(false)
    void onPick().then(path => setPending(path)).catch(() => setPickerFailed(true))
  }
  return (
    <section className={css.section} aria-labelledby="working-directory-title">
      <h3 id="working-directory-title" className={css.title}>{t('settings.workingDirectory')}</h3>
      <p className={css.description}>{t('settings.workingDirectory.description')}</p>
      <div className={css.location}>
        <span className={css.label}>{t('settings.workingDirectory.location')}</span>
        <code className={css.path}>{root?.displayPath ?? ''}</code>
        {root?.status === 'offline' ? <span className={css.offline}>{t('settings.workingDirectory.offline')}</span> : null}
      </div>
      {pending === null || moving ? (
        <button type="button" className={css.primary} disabled={moving} onClick={pick}>
          {t(moving ? 'settings.workingDirectory.moving' : 'settings.workingDirectory.change')}
        </button>
      ) : (
        <div className={css.confirm}>
          <p className={css.confirmText}>{t('settings.workingDirectory.confirm')}</p>
          <code className={css.path}>{pending}</code>
          <div className={css.actions}>
            <button type="button" className={css.primary} onClick={() => { onRelocate(pending); setPending(null) }}>
              {t('settings.workingDirectory.move')}
            </button>
            <button type="button" className={css.secondary} onClick={() => setPending(null)}>{t('settings.workingDirectory.cancel')}</button>
          </div>
        </div>
      )}
      {errorKey !== undefined ? <p className={css.error} role="alert">{t(errorKey)}</p> : null}
      {relocation.phase === 'moved'
        ? <p className={css.notice}>{t(relocation.oldRootRemoved === false ? 'settings.workingDirectory.oldKept' : 'settings.workingDirectory.moved')}</p>
        : null}
    </section>
  )
}
```

`relocation.code` 由客户端状态写入：错误码为 `athena-working-directory/invalid-target` 时写入 `details.reason`（`not-empty`、`nested`、`program-directory` 等），其他错误写入错误码本身。

CSS（沿用设置页的卡片和按钮风格，字重 ≤ 500）：

```css
/* <repo>/apps/athena-client/src/client/settings/working-directory-page.module.css */
.section { display: grid; gap: 12px; padding: 16px; border-radius: var(--athena-radius-md); background: var(--athena-raised); }
.title { margin: 0; color: var(--athena-text); font-size: 13px; font-weight: 500; }
.description, .confirmText { margin: 0; color: var(--athena-muted); font-size: 12px; line-height: 1.6; }
.location { display: grid; gap: 6px; }
.label { color: var(--athena-faint); font-size: 11px; font-weight: 500; }
.path { padding: 8px 10px; border-radius: var(--athena-radius-sm); background: var(--athena-sunken); color: var(--athena-text-secondary);
  font: 12px/1.5 var(--font-mono, monospace); overflow-wrap: anywhere; }
.offline, .error { margin: 0; color: var(--athena-danger); font-size: 12px; }
.notice { margin: 0; color: var(--athena-text-secondary); font-size: 12px; }
.confirm { display: grid; gap: 8px; }
.actions { display: flex; gap: 8px; }
.primary, .secondary { justify-self: start; padding: 7px 14px; border: 0; border-radius: var(--athena-radius-sm); font: inherit; font-size: 12px;
  font-weight: 500; cursor: pointer; }
.primary { background: var(--athena-accent); color: var(--athena-on-accent); }
.primary:disabled { opacity: 0.5; cursor: not-allowed; }
.secondary { background: var(--athena-hover); color: var(--athena-text-secondary); }
```

若设置页已有通用的卡片/按钮类（Step 1 读 `settings-page.module.css`），改用已有类，删掉这里重复的定义。

- [ ] **Step 6: 客户端状态**

在 `state/library.ts`：`LibraryRemoteFace` 增加

```ts
  libraryManagedRootRelocate(request: AthenaWorkingDirectoryRelocateRequest): Promise<RemoteResult<AthenaWorkingDirectoryRelocateValue>>
```

状态里增加 `relocation: RelocationState`（初值 `{ phase: 'idle' }`），并加入：

```ts
  /** Move the working directory to a picker-selected empty folder. */
  async relocateManagedRoot(targetPath: string): Promise<void> {
    this.update({ relocation: { phase: 'moving' } })
    const result = await this.remote.libraryManagedRootRelocate({ targetPath })
    if (!result.ok) {
      const error = result.error
      const code = error.code === 'athena-working-directory/invalid-target' ? error.details.reason : error.code
      this.update({ relocation: { phase: 'failed', code } })
      return
    }
    this.update({ relocation: { phase: 'moved', oldRootRemoved: result.value.oldRootRemoved } })
    await this.loadRoots()
  }
```

`this.update` / `this.loadRoots` 用 library.ts 中现有的状态更新和根目录加载方法（Step 1 读到的实际名称）。

- [ ] **Step 7: 设置页接线**

`settings/page.tsx` 增加第三个标签 `workingDirectory`（按钮文案 `t('settings.workingDirectory')`，样式与现有两个一致），内容区渲染

```tsx
<WorkingDirectoryPage t={t} root={libraryState.roots.find(root => root.kind === 'managed')} relocation={libraryState.relocation}
  onPick={pickDirectory} onRelocate={path => { void libraryStore.relocateManagedRoot(path) }} />
```

`SettingsPage` 新增 props `libraryStore`、`libraryState`、`pickDirectory: () => Promise<string | null>`；`root.tsx` 传入 `library`、`libraryState`，`pickDirectory` 为：

```ts
() => window.__DSH_DIRECTORY_PICKER__?.pick() ?? Promise.resolve(null)
```

打开设置页时如果 `libraryState.roots` 为空，调用一次 library 的根目录加载方法。

- [ ] **Step 8: 运行测试和检查**

Run: `cd <repo> && ./node_modules/.bin/vitest run apps/athena-client/tests`
Expected: 全部通过（另一位新增的 `work-context-panel.spec.tsx` 若因他们的未完成改动失败，单独记录，不算本任务回归）。

Run: 仓库的客户端类型检查与 i18n 检查（`grep -n "typecheck\|verify-client-ui-i18n" <repo>/package.json` 找到对应命令后运行）。
Expected: 无新增错误。

---


> **2026-11-17 修订：** Task 4 以后按设计修订版（3.4–3.8）重写；原 Task 4–6 的旧文本备份在 `<sdd>/plan-before-task4-rewrite.md`。

**命令约定：** 真实路径含中文，命令里不要手打。执行前先运行：

```sh
A="$(cd -P /tmp/athena-root && pwd)"; R="$A/vendor/deepseek-harness"; PNPM="$A/.tooling/corepack/v1/pnpm/11.28.5/bin/pnpm.cjs"
SDD="$R/.superpowers/sdd/2026-11-17-athena-data-separation"
DEMO="$HOME/Library/Application Support/Athena 演示"; CLAUDE_DATA="$HOME/Library/Application Support/AthenaClaude"; INSTALLED="$HOME/Library/Application Support/Athena"
```

`/tmp/athena-root`、`/tmp/dsh-repo` 是控制方建好的符号链接，分别指向 athena 根目录和仓库根目录。Task 4–8 中的 `$A`、`$R`、`$SDD` 即上面的变量。

### Task 4: 数据集脚本：启动、生成 AthenaClaude、复制模型密钥

`$A/scripts/` 不在 Git 里，本任务不产生仓库提交。

**Files:**
- Modify: `$A/scripts/run-athena-desktop.sh`、`$A/scripts/run-athena-host.sh`、`$A/scripts/启动AthenaClaude.command`
- Create: `$A/scripts/启动Athena演示.command`、`$A/scripts/regenerate-athenaclaude.mts`、`$A/scripts/copy-model-key.mts`

**Interfaces:**
- Produces:
  - 数据目录约定：数据目录就是 Electron userData，里面有 `dsh-home/`、`personal-memory/`；`DSH_HOME="$ATHENA_DATA_DIR/dsh-home"`；开发版脚本默认 `ATHENA_DATA_DIR="$HOME/Library/Application Support/Athena 演示"`
  - `node --import tsx/esm "$A/scripts/regenerate-athenaclaude.mts"`（在 `$R` 下运行）：profile 补丁不存在时写入，生成 `$R/apps/desktop/.desktop-build/athenaclaude/Athena Dev.app`，替换 `~/Applications/AthenaClaude.app`
  - `node --import tsx/esm "$A/scripts/copy-model-key.mts" <源 DSH_HOME> <目标 DSH_HOME>`（在 `$R` 下运行）：只复制 `refs.DEEPSEEK_API_KEY`

- [ ] **Step 1: 备份要改的原文件，供审查对比**

```sh
mkdir -p "$SDD/task-4-originals"
cp "$A/scripts/run-athena-desktop.sh" "$A/scripts/run-athena-host.sh" "$A/scripts/启动AthenaClaude.command" \
  "$A/.tooling/regenerate-athena-dev-app.mts" "$SDD/task-4-originals/"
```

- [ ] **Step 2: `run-athena-desktop.sh` 全文改为**

```sh
#!/bin/zsh
# Launch the Athena development desktop app against one data set.
# ATHENA_DATA_DIR is the data set folder: the Electron userData directory holding dsh-home/ and personal-memory/.
# The default is the demo data set. Two apps must not run against the same data set at once.
set -euo pipefail
ATHENA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DSH="$ATHENA_ROOT/vendor/deepseek-harness"
PNPM_PINNED="$ATHENA_ROOT/.tooling/corepack/v1/pnpm/11.28.5/bin/pnpm.cjs"
ATHENA_DATA_DIR="${ATHENA_DATA_DIR:-$HOME/Library/Application Support/Athena 演示}"
export DSH_HOME="$ATHENA_DATA_DIR/dsh-home"
export DSH_DESKTOP_USER_DATA_DIR="$ATHENA_DATA_DIR"
export DSH_DESKTOP_PRODUCT=athena
# The launch shell may itself run inside an Electron Node child; the desktop app must start as a GUI process,
# and inherited DSH session markers must not follow the development Host.
unset ELECTRON_RUN_AS_NODE
unset DSH_SHELL DSH_PROFILE DSH_PROFILE_DIR DSH_SESSION_ID DSH_WEB_URL
# One business window: the development shell must not open its extra DevTools window.
export DSH_DESKTOP_OPEN_DEVTOOLS="${DSH_DESKTOP_OPEN_DEVTOOLS:-0}"
cd "$DSH"
if [[ "${1:-}" == "--build" ]]; then
  exec node "$PNPM_PINNED" --filter @deepseek-ai/dsh-desktop run build
fi
if [[ ! -d "$DSH_HOME" ]]; then
  print -u2 "athena: data set not found: $DSH_HOME"
  exit 1
fi
exec node "$PNPM_PINNED" --filter @deepseek-ai/dsh-desktop run start
```

- [ ] **Step 3: `run-athena-host.sh` 全文改为**

```sh
#!/bin/zsh
# Launch the Athena web Host (profile athena, port 8792) against one data set; ATHENA_DATA_DIR as in run-athena-desktop.sh.
set -euo pipefail
ATHENA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DSH="$ATHENA_ROOT/vendor/deepseek-harness"
ATHENA_DATA_DIR="${ATHENA_DATA_DIR:-$HOME/Library/Application Support/Athena 演示}"
export DSH_HOME="$ATHENA_DATA_DIR/dsh-home"
# Restricted shells cannot write the default corepack cache; keep it workspace-local.
export COREPACK_HOME="${COREPACK_HOME:-$ATHENA_ROOT/.tooling/corepack}"
if [[ ! -d "$DSH_HOME" ]]; then
  print -u2 "athena: data set not found: $DSH_HOME"
  exit 1
fi
cd "$DSH"
exec corepack pnpm dsh --profile athena --no-open --port 8792 "$@"
```

- [ ] **Step 4: 新建 `启动Athena演示.command`，并 `chmod +x`**

```sh
#!/bin/zsh
# Double-click to open the demo data set in the Athena development app.
set -euo pipefail
export ATHENA_DATA_DIR="$HOME/Library/Application Support/Athena 演示"
exec "$(cd "$(dirname "$0")" && pwd)/run-athena-desktop.sh"
```

- [ ] **Step 5: `启动AthenaClaude.command` 全文改为**

```sh
#!/bin/zsh
# Double-click to open AthenaClaude. Its data set (~/Library/Application Support/AthenaClaude) is fixed inside the app;
# run regenerate-athenaclaude.mts to rebuild the app after changing it.
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
unset DSH_SHELL DSH_PROFILE DSH_PROFILE_DIR DSH_SESSION_ID DSH_WEB_URL
exec "$HOME/Applications/AthenaClaude.app/Contents/MacOS/AthenaDev"
```

- [ ] **Step 6: 新建 `regenerate-athenaclaude.mts`**

```ts
/**
 * Regenerate AthenaClaude: the Athena development app bound to the AthenaClaude data set.
 * Generates into apps/desktop/.desktop-build/athenaclaude, apart from the demo launcher's development directory,
 * then replaces ~/Applications/AthenaClaude.app. Before the data set's first start it writes the profile patch
 * that sets the initial working directory; an existing patch is never overwritten.
 * Run from the repository root: node --import tsx/esm <athena>/scripts/regenerate-athenaclaude.mts
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.env.DSH_DESKTOP_PRODUCT = 'athena'
const ATHENA = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DESKTOP = join(ATHENA, 'vendor', 'deepseek-harness', 'apps', 'desktop')
const DATA = join(homedir(), 'Library', 'Application Support', 'AthenaClaude')
const DSH_HOME = join(DATA, 'dsh-home')
const WORKING_DIRECTORY = join(homedir(), 'Documents', 'AthenaClaude')
const TARGET = join(homedir(), 'Applications', 'AthenaClaude.app')

async function load<T>(path: string): Promise<T> { return await import(pathToFileURL(path).href) as T }

const electron = createRequire(join(DESKTOP, 'package.json'))('electron') as string
const { prepareDevelopmentApp } = await load<{ prepareDevelopmentApp: (options: Record<string, unknown>) => string }>(
  join(DESKTOP, 'scripts', 'development-app.ts'))
const { developmentRuntimeDirectory } = await load<{ developmentRuntimeDirectory: () => string }>(
  join(DESKTOP, 'scripts', 'desktop-build-paths.mjs'))
const { currentProduct } = await load<{ currentProduct: () => unknown }>(join(DESKTOP, 'src', 'product.ts'))

const patch = join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml')
if (existsSync(patch)) {
  console.log(`kept existing profile patch: ${patch}`)
} else {
  mkdirSync(dirname(patch), { recursive: true, mode: 0o700 })
  writeFileSync(patch, [
    '# Your patch layer for this dsh profile, applied after every bundle layer:',
    '# a top-level YAML array of loader patch entries (id-targeted config',
    '# overrides, disables, and insert lists; `!!js` expressions allowed).',
    '- id: athena-app-api',
    '  config:',
    `    workingDirectory: ${JSON.stringify(WORKING_DIRECTORY)}`,
    '',
  ].join('\n'))
  console.log(`wrote profile patch: ${patch}`)
}

const executable = prepareDevelopmentApp({
  electron, appRoot: DESKTOP, directory: join(DESKTOP, '.desktop-build', 'athenaclaude'), home: DSH_HOME, userData: DATA,
  mainPort: 9329, rendererPort: 9322, hostPort: 9330, openDevtools: '0',
  primaryRuntime: developmentRuntimeDirectory(), product: currentProduct(),
})
const bundle = dirname(dirname(dirname(executable)))
const staging = `${TARGET}.new`
rmSync(staging, { recursive: true, force: true })
execFileSync('/usr/bin/ditto', [bundle, staging])
for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
  execFileSync('/usr/bin/plutil', ['-replace', key, '-string', 'AthenaClaude', join(staging, 'Contents', 'Info.plist')])
}
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', staging], { stdio: 'pipe' })
rmSync(TARGET, { recursive: true, force: true })
renameSync(staging, TARGET)
execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', TARGET])
console.log(`AthenaClaude: ${TARGET}`)
console.log(`data set: ${DATA}`)
```

调试端口 9329/9322/9330 与演示开发版（9229/9222/9230）错开。生成目录独立于 `.desktop-build/development`，启动演示数据时重新生成的 Dev 应用不会删掉 AthenaClaude 正在用的程序。

- [ ] **Step 7: 新建 `copy-model-key.mts`**

```ts
/**
 * Copy refs.DEEPSEEK_API_KEY from one DSH home's .credentials.yaml into another's. Only that entry is copied;
 * the target's other refs and records stay as they are. The key is never printed. Stop both apps before running.
 * Run from the repository root: node --import tsx/esm <athena>/scripts/copy-model-key.mts <source DSH_HOME> <target DSH_HOME>
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

interface YamlDocument {
  has(key: string): boolean
  set(key: string, value: unknown): void
  setIn(path: readonly string[], value: unknown): void
  toString(): string
}

const CREDENTIALS = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'vendor', 'deepseek-harness', 'packages', 'credentials', 'credentials-local')
const { parseDocument } = createRequire(join(CREDENTIALS, 'package.json'))('yaml') as { parseDocument: (text: string) => YamlDocument }
const { CREDENTIALS_FILENAME, DOCUMENT_VERSION, parseCredentialsDocument } = await import(pathToFileURL(join(CREDENTIALS, 'src', 'index.ts')).href) as {
  CREDENTIALS_FILENAME: string
  DOCUMENT_VERSION: number
  parseCredentialsDocument: (text: string, filename: string) => { refs: Map<string, string> }
}

const [sourceHome, targetHome] = process.argv.slice(2)
if (sourceHome === undefined || targetHome === undefined) {
  console.error('usage: copy-model-key.mts <source DSH_HOME> <target DSH_HOME>')
  process.exit(2)
}
const sourceFile = join(sourceHome, CREDENTIALS_FILENAME)
const targetFile = join(targetHome, CREDENTIALS_FILENAME)
const key = parseCredentialsDocument(readFileSync(sourceFile, 'utf8'), sourceFile).refs.get('DEEPSEEK_API_KEY')
if (key === undefined) {
  console.error(`copy-model-key: ${sourceFile} has no refs.DEEPSEEK_API_KEY`)
  process.exit(1)
}
const document = parseDocument(existsSync(targetFile) ? readFileSync(targetFile, 'utf8') : '')
if (!document.has('version')) document.set('version', DOCUMENT_VERSION)
document.setIn(['refs', 'DEEPSEEK_API_KEY'], key)
const text = document.toString()
parseCredentialsDocument(text, targetFile)
mkdirSync(targetHome, { recursive: true, mode: 0o700 })
const temporary = `${targetFile}.${String(process.pid)}.tmp`
writeFileSync(temporary, text, { mode: 0o600 })
renameSync(temporary, targetFile)
chmodSync(targetFile, 0o600)
console.log(`copy-model-key: refs.DEEPSEEK_API_KEY written to ${targetFile}`)
```

`parseCredentialsDocument` 的报错只含键名和位置，不含值。若导入 `credentials-local/src/index.ts` 失败，报告 NEEDS_CONTEXT，不要自己手写 YAML 解析。

- [ ] **Step 8: 用假密钥自测复制脚本（临时目录名带空格和中文）**

```sh
cd "$R"
T="$(mktemp -d)/密钥 测试"; mkdir -p "$T/src" "$T/dst"
printf 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-fake-for-test\n' > "$T/src/.credentials.yaml"
printf 'version: 1\nrefs:\n  OTHER_KEY: keep-me\n' > "$T/dst/.credentials.yaml"
out="$(node --import tsx/esm "$A/scripts/copy-model-key.mts" "$T/src" "$T/dst")"; print -r -- "$out"
print -r -- "$out" | grep -q sk-fake && echo "FAIL: key printed" || echo "ok: key not printed"
grep -q 'DEEPSEEK_API_KEY: sk-fake-for-test' "$T/dst/.credentials.yaml" && grep -q 'OTHER_KEY: keep-me' "$T/dst/.credentials.yaml" && echo "ok: merged"
stat -f '%Lp' "$T/dst/.credentials.yaml"
node --import tsx/esm "$A/scripts/copy-model-key.mts" "$T/src" "$T/new" >/dev/null && stat -f '%Lp' "$T/new/.credentials.yaml" && head -1 "$T/new/.credentials.yaml"
rm -rf "$(dirname "$T")"
```

Expected: `ok: key not printed`、`ok: merged`、`600`、`600`、`version: 1`。

- [ ] **Step 9: 检查脚本语法、引号和数据集不存在时的报错**

```sh
for f in run-athena-desktop.sh run-athena-host.sh 启动Athena演示.command 启动AthenaClaude.command; do zsh -n "$A/scripts/$f" && echo "ok $f"; done
ATHENA_DATA_DIR="$(mktemp -d)/不存在 的 数据" "$A/scripts/run-athena-desktop.sh"; echo "exit=$?"
ATHENA_DATA_DIR="$(mktemp -d)/不存在 的 数据" "$A/scripts/run-athena-host.sh"; echo "exit=$?"
```

Expected: 四个 `ok`；后两条各打印 `athena: data set not found: …/不存在 的 数据/dsh-home`（路径完整），`exit=1`。

- [ ] **Step 10: 写报告。** 本任务没有仓库提交；报告里附上每个改动文件与 `$SDD/task-4-originals/` 中原文件的 `diff -u`，新文件附全文路径。`regenerate-athenaclaude.mts` 会替换用户日常用的应用，本任务不运行它，由 Task 5 运行。

---

### Task 5: 构建，把 AthenaClaude 换到自己的数据

**Files:** 无代码改动。产物：构建输出、`~/Applications/AthenaClaude.app`、`$CLAUDE_DATA`。核对中发现的代码缺陷交回控制方，按对应任务修复。

**Interfaces:**
- Consumes: Task 4 的 `regenerate-athenaclaude.mts`、`copy-model-key.mts`；Task 1–3 的工作目录设置页。

- [ ] **Step 1: 停止所有 Athena 开发版进程（用户已同意直接关闭）**

```sh
pkill -f 'Athena Dev.app/Contents/MacOS/Electron' || true
```

用 `pgrep -fl 'Athena Dev.app/Contents/MacOS/Electron'` 确认没有输出（进程退出需要几秒，必要时重查）。

- [ ] **Step 2: 构建（local profile，开发版和 Task 7 打包共用）**

```sh
cd "$R" && DSH_BUILD_SKIP_NATIVE=1 PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false \
  node --import tsx/esm scripts/build.ts --scope artifacts --profile local --serial
git -C "$R" rev-parse HEAD > "$SDD/task-5-build-head.txt"
```

Expected: 7 个构建 gate 全部通过。

- [ ] **Step 3: 生成 AthenaClaude**

`$CLAUDE_DATA` 在第一次运行前应不存在；存在时先确认它是否是本任务上一次运行留下的，不是就停下报告。

```sh
cd "$R" && node --import tsx/esm "$A/scripts/regenerate-athenaclaude.mts"
/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$HOME/Applications/AthenaClaude.app/Contents/Info.plist"
grep -c 'athenaclaude/Athena Dev.app/Contents/MacOS/Electron' "$HOME/Applications/AthenaClaude.app/Contents/MacOS/AthenaDev"
grep -c 'Application Support/AthenaClaude' "$HOME/Applications/AthenaClaude.app/Contents/MacOS/AthenaDev"
cat "$CLAUDE_DATA/dsh-home/profiles/desktop/cordis.patch.yml"
```

Expected: 打印 `wrote profile patch: …` 和 `AthenaClaude: …/Applications/AthenaClaude.app`；`AthenaClaude`；`1`；不少于 `1`；补丁里有 `id: athena-app-api` 和 `workingDirectory: "…/Documents/AthenaClaude"`。

- [ ] **Step 4: 复制模型密钥（演示数据此时还在 `$A/runtime/athena-home`）**

```sh
cd "$R" && node --import tsx/esm "$A/scripts/copy-model-key.mts" "$A/runtime/athena-home" "$CLAUDE_DATA/dsh-home"
sed -E 's/^([[:space:]]*[^:#]+:)[[:space:]]*.+$/\1 <masked>/' "$CLAUDE_DATA/dsh-home/.credentials.yaml"
```

Expected: 只看到键名 `version`、`refs`、`DEEPSEEK_API_KEY`，值被遮住。

- [ ] **Step 5: 启动并核对**

```sh
open "$HOME/Applications/AthenaClaude.app"
```

主窗口出现后：

1. 数据库：`sqlite3 -readonly "file:$CLAUDE_DATA/dsh-home/storages/athena-work.sqlite?mode=ro" "SELECT absolute_path FROM library_roots WHERE root_kind='managed'"` 输出 `$HOME/Documents/AthenaClaude`，该文件夹已存在。
2. 界面：在 `$SDD/` 下写一次性脚本，用 Playwright 连接渲染进程（`createRequire(join(R, 'apps/web/package.json'))('playwright')`，`chromium.connectOverCDP('http://127.0.0.1:9322')`）。进入设置 →"工作目录"，截图 `$SDD/task-5-settings-dark.png`；用设置里现有的主题入口切到浅色，再截 `$SDD/task-5-settings-light.png`，然后切回原主题。截图里能看到当前位置 `…/Documents/AthenaClaude` 和"更改位置…"按钮。
3. 对话：在输入框发送"请只运行 pwd 命令，并原样回复输出。"；出现审批卡片时选择允许。回复或会话里的工具结果应为 `$HOME/Documents/AthenaClaude`。这一步调用真实模型，消耗少量额度。

"更改位置…"会打开系统选择文件夹窗口，自动化无法操作；这一步列入最后交给用户的手动检查。

- [ ] **Step 6: 写报告。** 附截图路径和三项核对的原始输出。本任务没有仓库提交。

---

### Task 6: 搬迁演示数据

**Files:** 无代码改动。一次性脚本放在 `$SDD/`，不进仓库。

**Interfaces:**
- Consumes: `openWorkDatabase`（`$R/packages/athena/app-api/src/work/schema.ts`）；`LibraryStore.recordedManagedRoot`、`LibraryStore#relocateManagedRoot`、`WorkStore#activeTaskIds`、`AthenaWorkingDirectory`（Task 1–2）；`rebaseLibraryPaths`、`rebaseProjectPaths`、`programDirectories`（Task 2）。

- [ ] **Step 1: 停止 AthenaClaude 和演示开发版，确认没有进程打开演示数据**

```sh
pkill -f 'Athena Dev.app/Contents/MacOS/Electron' || true
lsof +D "$A/runtime/athena-home/storages" 2>/dev/null | head -3
```

Expected: `pgrep -fl 'Athena Dev.app/Contents/MacOS/Electron'` 和 `lsof` 都没有输出。

- [ ] **Step 2: 移动数据集**

```sh
test ! -e "$DEMO" || { echo "demo data set already exists; stop and report"; exit 1; }
mkdir -p "$DEMO"
mv "$A/runtime/athena-home" "$DEMO/dsh-home"
mv "$A/runtime/personal-memory" "$DEMO/personal-memory"
find "$A/runtime/athena-desktop-userdata" -mindepth 1 -maxdepth 1 -exec mv -n {} "$DEMO/" \;
rmdir "$A/runtime/athena-desktop-userdata"
ls -A "$DEMO"
```

Expected: `rmdir` 成功（失败说明有同名条目没移动，停下报告）；`$DEMO` 里有 `dsh-home`、`personal-memory` 和原 userData 的内容。

- [ ] **Step 3: 移动工作目录（与设置页"更改位置"同一个后端流程）**

一次性脚本 `$SDD/relocate-demo.mts`：

```ts
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = process.argv[2]
const source = (path: string): string => pathToFileURL(join(repo, 'packages', 'athena', 'app-api', 'src', path)).href
const { openWorkDatabase } = await import(source('work/schema.ts'))
const { LibraryStore } = await import(source('library/store.ts'))
const { WorkStore } = await import(source('work/store.ts'))
const { AthenaWorkingDirectory } = await import(source('working-directory.ts'))
const { programDirectories } = await import(source('library/relocate.ts'))

const dshHome = join(homedir(), 'Library', 'Application Support', 'Athena 演示', 'dsh-home')
const target = join(homedir(), 'Documents', 'Athena 演示')
const db = await openWorkDatabase(join(dshHome, 'storages', 'athena-work.sqlite'))
const active = new WorkStore(db).activeTaskIds()
if (active.length > 0) throw new Error(`active works: ${active.join(', ')}`)
const recorded = LibraryStore.recordedManagedRoot(db)
if (recorded === undefined) throw new Error('the demo data set has no recorded working directory')
const library = new LibraryStore(db, new AthenaWorkingDirectory(recorded))
const moved = await library.relocateManagedRoot(target, await programDirectories(source('index.ts'), dshHome))
console.log(JSON.stringify({ from: recorded, ...moved }))
db.close()
```

```sh
cd "$R" && node --import tsx/esm "$SDD/relocate-demo.mts" "$R"
ls -A "$HOME/Documents/Athena 演示"; test -e "$R/.tooling/m3a-acceptance/library" && echo "old folder still there" || echo "old folder removed"
```

Expected: JSON 里 `from` 以 `/.tooling/m3a-acceptance/library` 结尾、`root` 为 `$HOME/Documents/Athena 演示`、`oldRootRemoved: true`；新位置有 `00_待整理`、`03_工作文件`、`.athena`；打印 `old folder removed`。

- [ ] **Step 4: 复制外部原始文件，改写来源路径和 M4C 项目目录**

```sh
E="$HOME/Documents/Athena 演示/外部来源"; mkdir -p "$E/m3a" "$E/m3c" "$E/m4c"
cp -p "$R/.tooling/m3a-acceptance/fixtures/guide.md" "$R/.tooling/m3a-acceptance/external/reference.txt" "$E/m3a/"
cp -p "$R/.tooling/m3c-acceptance/fixtures/"* "$E/m3c/"
cp -p /private/tmp/athena-m4c-acceptance/* "$E/m4c/"
DB="$DEMO/dsh-home/storages/athena-work.sqlite"
sqlite3 "$DB" ".backup '$DEMO/dsh-home/storages/athena-work.before-external-rebase.sqlite'"
sqlite3 -readonly "file:$DB?mode=ro" "SELECT COUNT(*) FROM library_sources WHERE source_path LIKE '%/.tooling/%' OR source_path LIKE '/private/tmp/athena-m4c-acceptance/%'"
```

记下最后一条的行数 N。一次性脚本 `$SDD/rebase-external.mts`：

```ts
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = process.argv[2]
const source = (path: string): string => pathToFileURL(join(repo, 'packages', 'athena', 'app-api', 'src', path)).href
const { openWorkDatabase } = await import(source('work/schema.ts'))
const { rebaseLibraryPaths, rebaseProjectPaths } = await import(source('library/relocate.ts'))

const external = join(homedir(), 'Documents', 'Athena 演示', '外部来源')
const tooling = join(repo, '.tooling')
const moves: readonly (readonly [string, string])[] = [
  [join(tooling, 'm3a-acceptance', 'fixtures'), join(external, 'm3a')],
  [join(tooling, 'm3a-acceptance', 'external'), join(external, 'm3a')],
  [join(tooling, 'm3c-acceptance', 'fixtures'), join(external, 'm3c')],
  ['/private/tmp/athena-m4c-acceptance', join(external, 'm4c')],
]
const db = await openWorkDatabase(join(homedir(), 'Library', 'Application Support', 'Athena 演示', 'dsh-home', 'storages', 'athena-work.sqlite'))
db.exec('BEGIN IMMEDIATE')
try {
  for (const [from, to] of moves) {
    console.log(JSON.stringify({ from, to, sources: rebaseLibraryPaths(db, from, to), projects: rebaseProjectPaths(db, from, to) }))
  }
  db.exec('COMMIT')
} catch (error) {
  db.exec('ROLLBACK')
  throw error
}
db.close()
```

```sh
cd "$R" && node --import tsx/esm "$SDD/rebase-external.mts" "$R"
sqlite3 -readonly "file:$DB?mode=ro" "SELECT COUNT(*) FROM library_sources WHERE source_path LIKE '%/.tooling/%' OR source_path LIKE '/private/tmp/athena-m4c-acceptance/%'"
```

Expected: 四行 JSON 的 `sources` 之和等于 N；m4c 一行 `projects` 为 5（2 条待用项目选择 + 3 条执行绑定），其余为 0；最后的查询输出 `0`。

- [ ] **Step 5: 启动演示数据并核对**

用后台方式运行 `"$A/scripts/启动Athena演示.command"`，主窗口出现后：

```sh
sqlite3 -readonly "file:$DB?mode=ro" "SELECT COUNT(*) FROM tasks"
sqlite3 -readonly "file:$DB?mode=ro" "SELECT absolute_path FROM library_roots WHERE root_kind='managed'"
sqlite3 -readonly "file:$DB?mode=ro" "SELECT source_path FROM library_sources WHERE source_path IS NOT NULL" | while IFS= read -r p; do [ -e "$p" ] || echo "MISSING $p"; done
```

Expected: `21`；`$HOME/Documents/Athena 演示`；没有 `MISSING` 行。

界面（Playwright 连接 `http://127.0.0.1:9222`，脚本放 `$SDD/`）：设置 →"工作目录"显示新位置（截图 `$SDD/task-6-settings.png`）；打开 M3C、M4A 两项工作的详情，各打开一个成果文件和一个原始来源（截图 `$SDD/task-6-*.png`）；在对话里发送"请只运行 pwd 命令，并原样回复输出。"，结果为 `$HOME/Documents/Athena 演示`。

- [ ] **Step 6: 停止演示开发版，写报告。** 附命令输出和截图路径。本任务没有仓库提交。

---

### Task 7: 重新打安装包，装到 ~/Applications

**Files:** 无代码改动。产物：`~/Applications/Athena.app`。

**前置条件：** 用户已确认开发版（AthenaClaude、演示数据）完善。

- [ ] **Step 1: 确认 Task 5 的构建可以复用**

`git -C "$R" rev-parse HEAD` 与 `$SDD/task-5-build-head.txt` 相同且 `git -C "$R" status --short` 没有输出时直接复用；否则先重跑 Task 5 Step 2 的构建命令。

- [ ] **Step 2: 构建桌面端**

```sh
cd "$R" && node "$PNPM" --filter @deepseek-ai/dsh-desktop run build
```

- [ ] **Step 3: 打包（与 M5 相同的方式）**

```sh
cd "$R" && DSH_DESKTOP_PRODUCT=athena npm_execpath="$PNPM" PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false \
  node --import tsx/esm apps/desktop/scripts/package-target.ts mac-arm64 --unsigned --dir --skip-build
SRC="$R/apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/mac-arm64/Athena.app"
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$SRC/Contents/Info.plist"
```

Expected: 命令成功，最新的 `apps/desktop/.desktop-build/packaging-runs/*/events.jsonl` 里 `macos-package` 成功、runtime smoke 退出码 0；输出 `com.athena.desktop`。

- [ ] **Step 4: 安装**

```sh
pgrep -fl 'Applications/Athena.app/Contents/MacOS/Athena' && { echo "installed Athena is running; quit it first"; exit 1; }
rm -rf "$HOME/Applications/Athena.app.new" && ditto "$SRC" "$HOME/Applications/Athena.app.new"
rm -rf "$HOME/Applications/Athena.app" && mv "$HOME/Applications/Athena.app.new" "$HOME/Applications/Athena.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$HOME/Applications/Athena.app"
```

- [ ] **Step 5: 复制模型密钥**

```sh
cd "$R" && node --import tsx/esm "$A/scripts/copy-model-key.mts" "$DEMO/dsh-home" "$INSTALLED/dsh-home"
sed -E 's/^([[:space:]]*[^:#]+:)[[:space:]]*.+$/\1 <masked>/' "$INSTALLED/dsh-home/.credentials.yaml"
```

Expected: 键名里有 `refs` → `DEEPSEEK_API_KEY`，原有的 `records` → `client-connection/browser-session` 仍在。

- [ ] **Step 6: 启动并核对**

不带开发环境变量启动，并打开调试端口供核对：

```sh
env -u DSH_HOME -u DSH_DESKTOP_USER_DATA_DIR -u DSH_DESKTOP_PRODUCT -u ELECTRON_RUN_AS_NODE \
  "$HOME/Applications/Athena.app/Contents/MacOS/Athena" --remote-debugging-port=9422
```

（后台运行。）核对：`sqlite3 -readonly "file:$INSTALLED/dsh-home/storages/athena-work.sqlite?mode=ro" "SELECT absolute_path FROM library_roots WHERE root_kind='managed'"` 输出 `$HOME/Documents/Athena`；设置 →"工作目录"截图 `$SDD/task-7-settings.png`；对话"请只运行 pwd 命令，并原样回复输出。"结果为 `$HOME/Documents/Athena`。再打开 AthenaClaude，两个应用各完成一次简短问答（快捷键只归先启动的那个，属已知限制）。

- [ ] **Step 7: 退出两个应用，写报告。** 本任务没有仓库提交。

---

### Task 8: 清理与说明文档

**Files:**
- Modify: `$A/README.md`（"日常启动与数据"一节和开头的状态段）
- Modify: `$R/apps/athena-client/README.md`（"Current delivery" 第一条，只改这一条）
- Delete: 设计 3.8 的清单

**分两次执行（2026-11-17）：** 开发版检查点（Task 6 之后、交给用户试用之前）先执行 Step 3 里删除旧脚本的那一行、Step 5、Step 6 并提交。旧脚本在 Task 6 之后会在代码目录里重新建出数据，所以提前删除。README 的安装版一行写"v0.3 打包后装在 `~/Applications/Athena.app`"；AthenaClaude 一条写明：运行 `pnpm run clean` 或升级 Electron 后，先重新构建，再重新生成 AthenaClaude。其余步骤在 Task 7 之后执行，届时把安装版一行改为现状。

- [ ] **Step 1: 前置条件**

Task 5–7 已通过；`pgrep -fl 'Athena'` 没有 Athena 进程。

- [ ] **Step 2: 核对清单，出现清单以外的内容就停下报告（`.DS_Store` 视为可删）**

```sh
ls -A "$A/runtime"
git -C "$R" ls-files .tooling | head -1
cmp "$R/.tooling/m3a-acceptance/fixtures/guide.md" "$HOME/Documents/Athena 演示/外部来源/m3a/guide.md"
cmp "$R/.tooling/m3a-acceptance/external/reference.txt" "$HOME/Documents/Athena 演示/外部来源/m3a/reference.txt"
for f in "$R/.tooling/m3c-acceptance/fixtures/"*; do cmp "$f" "$HOME/Documents/Athena 演示/外部来源/m3c/${f:t}"; done
for f in /private/tmp/athena-m4c-acceptance/*; do cmp "$f" "$HOME/Documents/Athena 演示/外部来源/m4c/${f:t}"; done
ls -A "$R/apps/desktop/.desktop-build/development"
cd "$A/.tooling" && setopt nullglob
DEL=( *.log jar*.txt *.html *dump*.yml athena-client-bundle.js m1a-client.js validate-athena-work-tools.mjs verify-without-client.patch.yml regenerate-athena-dev-app.mts .DS_Store )
KEEP=( node corepack electron-cache cache node-headers.tar.gz data desktop-env-home )
comm -23 <(ls -A | sort) <(printf '%s\n' "${DEL[@]}" "${KEEP[@]}" | sort)
```

Expected：`$A/runtime` 只剩 `home`、`m0-verify`、`memory`、`memory-host.log`、`verification`（可有 `.DS_Store`）；`git ls-files` 无输出；所有 `cmp` 无输出；`development` 下有 `home`、`electron-user-data`；最后的 `comm` 无输出。

- [ ] **Step 3: 删除**

```sh
rm -rf "$A/runtime/home" "$A/runtime/memory" "$A/runtime/memory-host.log" "$A/runtime/m0-verify" "$A/runtime/verification" "$A/runtime/.DS_Store"
rmdir "$A/runtime"
rm -rf "$R/.tooling" /private/tmp/athena-m4c-acceptance
rm -rf "$R/apps/desktop/.desktop-build/development/home" "$R/apps/desktop/.desktop-build/development/electron-user-data"
(cd "$A/.tooling" && setopt nullglob && DEL=( *.log jar*.txt *.html *dump*.yml athena-client-bundle.js m1a-client.js validate-athena-work-tools.mjs verify-without-client.patch.yml regenerate-athena-dev-app.mts .DS_Store ) && rm -rf -- "${DEL[@]}")
rm -rf "$A/scripts/启动Athena_M4A.command" "$A/scripts/run-memory-host.sh" "$A/scripts/memory-smoke.patch.yml" "$A/scripts/memory-smoke"
ls -A "$A/.tooling"
```

Expected: `rmdir` 成功；最后一条只列出 `cache corepack data desktop-env-home electron-cache node node-headers.tar.gz`。

- [ ] **Step 4: 确认代码目录下没有运行数据**

```sh
find "$A" -name node_modules -prune -o \( -name '*.sqlite' -o -name '*.sqlite-wal' -o -name '.credentials.yaml' \) -print
```

Expected: 没有输出；如有输出，逐个确认是否为 Git 跟踪的测试数据（`git -C "$R" ls-files --error-unmatch <file>`），不是就停下报告。

- [ ] **Step 5: 更新 `$A/README.md`**

开头的状态段补一句"程序与数据已分离：三套数据都在代码目录之外"。"## 日常启动与数据"一节整体替换为：

```markdown
## 日常启动与数据

程序和数据分开存放。三套数据互不相通，可以同时打开：

| 数据 | 打开方式 | 数据目录 | 工作目录 |
|---|---|---|---|
| 安装版 | `~/Applications/Athena.app` | `~/Library/Application Support/Athena` | `~/Documents/Athena` |
| AthenaClaude（日常开发版） | `~/Applications/AthenaClaude.app` 或 `scripts/启动AthenaClaude.command` | `~/Library/Application Support/AthenaClaude` | `~/Documents/AthenaClaude` |
| 演示 | `scripts/启动Athena演示.command` | `~/Library/Application Support/Athena 演示` | `~/Documents/Athena 演示` |

- 数据目录里有 `dsh-home/`（会话、工作数据库、插件配置、模型密钥）和 `personal-memory/`。工作目录在设置的"工作目录"里查看和移动。
- AthenaClaude 运行项目里的开发构建，数据路径写在应用里。重新构建后，在 `vendor/deepseek-harness` 下运行 `node --import tsx/esm ../../scripts/regenerate-athenaclaude.mts` 重新生成。
- 开发版脚本用 `ATHENA_DATA_DIR` 选择数据目录，默认是演示数据，例如 `ATHENA_DATA_DIR="$HOME/Library/Application Support/AthenaClaude" scripts/run-athena-host.sh`。
- `scripts/copy-model-key.mts` 在两套数据之间复制模型密钥，只复制 `DEEPSEEK_API_KEY`。
- 已知限制：快捷面板的快捷键 `Control+Alt+Space` 固定，安装版和 AthenaClaude 同时打开时只有先启动的那个响应。
```

- [ ] **Step 6: 更新 `$R/apps/athena-client/README.md`**

"## Current delivery" 第一条 `- AthenaClaude launches the project development build with the existing personal data.` 改为：

```markdown
- AthenaClaude launches the project development build against its own data set; the installed app and the demo data set each use a separate data set with the same layout.
```

- [ ] **Step 7: 提交（只有仓库内的 README）**

```sh
cd "$R" && git add apps/athena-client/README.md && git commit -F - <<'MSG'
docs(athena-client): describe the separate AthenaClaude data set

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```
