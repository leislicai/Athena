# Athena 程序与数据分离：指定工作目录 设计

- 日期：2026-11-17
- 状态：已确认（2026-11-17）。演示数据分两处放；athena/runtime 旧数据与 .tooling/ 一起删除；更改位置时移动现有内容；直接在当前目录开发。
- 修订（2026-11-17，已确认）：AthenaClaude 与安装版各用一套数据，目录结构和规则一致；AthenaClaude 的模型密钥从演示数据复制；安装版用当前代码重新打包，装到 `~/Applications`；两个应用同时打开时的快捷键冲突作为已知限制；删除范围以 3.8 为准。
- 范围：Athena 桌面版：安装版、日常用的 AthenaClaude、打开演示数据的 Athena Dev

## 1. 目标

把 Athena 的程序和数据分开：

1. 程序目录（源码仓库、构建产物、应用包、插件安装目录）里不写入任何用户或 agent 产生的数据。
2. agent 默认不在程序目录里工作。
3. 用户能看到并指定自己的"Athena 工作目录"。
4. 演示数据是独立的一套数据，放在代码目录之外，启动时可以切换。
5. 日常用的 AthenaClaude 和安装版各用一套数据，目录结构和工作目录规则一致。

成功标准：

- 安装版、AthenaClaude 和演示数据里，没有工作在进行时，agent 都在各自的 Athena 工作目录里工作。
- 设置里能看到工作目录的位置并更改；更改后现有内容随之移动，工作和资料仍能打开。
- `03_研发代码/` 下不再有运行数据；三套数据（安装版、AthenaClaude、演示）都在代码目录之外，各自记着自己的工作目录。
- 演示数据搬出后能正常使用；验收数据从磁盘删除（范围见 3.8）。
- 安装版用当前代码重新打包，装在 `~/Applications/Athena.app`。

## 2. 现状

| 数据 | 安装版 | Athena Dev |
|---|---|---|
| 工作数据库、会话、插件配置（`DSH_HOME`） | `~/Library/Application Support/Athena/dsh-home` | `athena/runtime/athena-home`（启动脚本设置） |
| 桌面端设置（userData） | `~/Library/Application Support/Athena` | `athena/runtime/athena-desktop-userdata` |
| 记忆 | `<DSH_HOME>/../personal-memory` 和 `<DSH_HOME>/storages/athena-memory.sqlite` | 同左，落在 `athena/runtime/` |
| 资料库（`00_待整理`、`03_工作文件`、`.athena`） | 环境变量 `ATHENA_LIBRARY_ROOT`，默认 `~/Documents/Athena` | 演示工作的记录指向 `vendor/deepseek-harness/.tooling/m3a-acceptance/library` |
| 没有工作时 agent 的目录 | 对话创建时的目录：`~/Documents/deepseek-harness/default-workspace` | 对话创建时的目录：源码仓库 `vendor/deepseek-harness` |
| 有工作时 agent 的目录 | `03_工作文件/<名称>_<id>/`，或选定的项目目录 | 同左 |

问题：

- 资料库位置只能用环境变量改，界面里看不到也改不了。
- 没有工作时 agent 的目录取决于对话在哪里创建。这个目录记在 `session_default_cwds` 里并与会话绑定，之后改不了。Dev 版因此在源码里运行命令、查找技能；安装版落在 DSH 的默认目录，和 Athena 资料库是两个文件夹。
- Dev 数据（约 400 MB）和演示资料库都在 `03_研发代码/` 里。

## 3. 设计

### 3.1 Athena 工作目录

- 一个由用户指定的文件夹，就是现在的资料库根目录，内部结构不变：`00_待整理/`、`03_工作文件/`、`.athena/`。
- 默认 `~/Documents/Athena`，第一次使用时自动创建，不弹窗。还没记录工作目录的数据集，初始位置取 app-api 插件配置 `workingDirectory`（绝对路径）；不填为 `~/Documents/Athena`。每套数据可以在自己 profile 的 `cordis.patch.yml` 里设置它，测试和开发可以在 cordis.yml 里改。
- 选定的位置记在工作数据库里（`library_roots` 中 managed 那一行的 `absolute_path`），以它为准。每套数据（每个 `DSH_HOME`）记着自己的工作目录，换一套数据就换了工作目录。
- 不再使用 `ATHENA_LIBRARY_ROOT` 和 `ATHENA_DEFAULT_WORKSPACE_ROOT`。

### 3.2 agent 在哪个目录工作

- 有工作在进行（运行中、规划中、计划待确认）：不变，进入该工作的文件夹；有项目目录时进入项目目录。
- 没有工作在进行：进入 Athena 工作目录，不再用对话创建时的目录。`session_default_cwds` 不再读写；表保留，不改数据库版本。
- 新对话直接在 Athena 工作目录里创建。
- 技能查找跟随当前目录，所以不会再到源码里找技能。

### 3.3 更改位置

设置里新增"工作目录"一节：显示当前位置和状态，提供"更改位置…"。

1. 用现有的选目录对话框选新位置。
2. 检查：新位置不能在 Athena 程序或 `DSH_HOME` 里；不能和当前工作目录互相包含；必须为空或不存在。
3. 有工作正在进行时不能更改，提示等工作结束。
4. 把全部内容复制到新位置并核对；在一个数据库事务里把旧位置下的绝对路径改成新位置，并更新记录的工作目录；成功后删除旧位置的内容。
5. 任何一步失败：删除新位置里已复制的部分，数据库不改，旧位置保持原样，界面显示失败原因。

本期不做：工作目录在访达里被挪走后"重新定位"；同时使用多个工作目录。

### 3.4 三套数据

| 数据集 | 应用 | 数据目录 | 工作目录 |
|---|---|---|---|
| 安装版 | `~/Applications/Athena.app` | `~/Library/Application Support/Athena/` | `~/Documents/Athena/` |
| AthenaClaude | `~/Applications/AthenaClaude.app` | `~/Library/Application Support/AthenaClaude/` | `~/Documents/AthenaClaude/` |
| 演示 | `athena/scripts/启动Athena演示.command`（Athena Dev） | `~/Library/Application Support/Athena 演示/` | `~/Documents/Athena 演示/` |

- 三套数据的目录结构相同，与安装版现在一致：数据目录本身就是该应用的桌面端设置目录（Electron userData），里面有 `dsh-home/`（`DSH_HOME`：工作数据库、会话、插件配置、密钥）和 `personal-memory/`。
- 每套数据在自己的工作数据库里记着工作目录，数据互不相通，可以同时打开。
- 安装版的工作目录用插件配置的默认值。AthenaClaude 的数据第一次启动前，在它的 `dsh-home/profiles/desktop/cordis.patch.yml` 里写入 app-api（插件 id `athena-app-api`）的 `workingDirectory`，值为 `~/Documents/AthenaClaude` 的绝对路径。DSH 只在这个文件不存在时生成它，预先写好的会保留。演示数据已经记着工作目录，迁移时用 3.3 的流程移动。
- `athena/scripts/` 下的启动脚本用 `ATHENA_DATA_DIR` 指定数据目录，由它得出 `DSH_HOME="$ATHENA_DATA_DIR/dsh-home"` 和桌面端设置目录 `"$ATHENA_DATA_DIR"`，默认指向演示数据。

### 3.5 AthenaClaude

- AthenaClaude 是 Athena Dev 应用改名后的副本，运行源码仓库里的开发构建，数据路径写在应用包里。用 `athena/scripts/` 下的生成脚本（由 `athena/.tooling/regenerate-athena-dev-app.mts` 改写而来）重新生成 Athena Dev 应用，把 `DSH_HOME` 和桌面端设置目录指向 AthenaClaude 的数据目录，再替换 `~/Applications/AthenaClaude.app`，名称和图标不变。`启动AthenaClaude.command` 同步改用新路径。
- 第一次启动前：创建数据目录，写入 3.4 的 profile 补丁；从演示数据的 `dsh-home/.credentials.yaml` 复制 `refs.DEEPSEEK_API_KEY` 这一项到 AthenaClaude 的 `dsh-home/.credentials.yaml`（文件权限 600）。不复制 `records`，浏览器连接密钥由每套数据各自生成。
- AthenaClaude 从一套空数据开始；现有的对话、工作和记忆留在演示数据里。
- 已知限制：快捷面板的快捷键 `Control+Alt+Space` 是固定的。安装版和 AthenaClaude 同时打开时，只有先启动的那个响应，后启动的在日志里提示快捷键不可用。

### 3.6 演示数据迁移（功能完成后执行一次）

1. 停止 Athena Dev 和 AthenaClaude。
2. 移动：`athena/runtime/athena-home` → `Athena 演示/dsh-home`；`athena/runtime/athena-desktop-userdata` 里的全部内容 → `Athena 演示/`；`athena/runtime/personal-memory` → `Athena 演示/personal-memory`。
3. 用 `启动Athena演示.command` 启动，在设置里把工作目录从 `.tooling/m3a-acceptance/library` 移到 `~/Documents/Athena 演示/`，走 3.3 的流程。
4. 停止应用。演示工作引用的 9 个外部原始文件复制到 `~/Documents/Athena 演示/外部来源/`：`m3a/`（`.tooling/m3a-acceptance/fixtures/guide.md`、`.tooling/m3a-acceptance/external/reference.txt`）、`m3c/`（`.tooling/m3c-acceptance/fixtures/` 下 5 个文件）、`m4c/`（`/private/tmp/athena-m4c-acceptance/` 下 `calculator.js`、`test.js`）。先备份工作数据库，再把这些文件的来源路径改到新位置。
5. 核对：工作列表 21 项完整；工作文件和成果能打开；资料库里的原始来源能打开；没有工作时 agent 的目录是 `~/Documents/Athena 演示/`。
6. `启动Athena演示.command` 取代 `启动Athena_M4A.command`；`run-athena-desktop.sh`、`run-athena-host.sh` 改为按 3.4 读取 `ATHENA_DATA_DIR`。

历史快照和命令结果里的旧路径属于历史记录，不改。

### 3.7 安装版

- 3.6 核对通过后，用当前代码重新打包（`package:mac:arm64:unsigned`，本机 ad-hoc 签名，与 M5 相同），装到 `~/Applications/Athena.app`。构建目录里的包不再作为安装版使用。
- 继续使用 `~/Library/Application Support/Athena/`。这套数据里没有模型密钥（M5 验收时密钥在旧的 Dev 数据里），装好后按 3.5 的方式从演示数据复制 `refs.DEEPSEEK_API_KEY`，复制前先退出安装版。
- 核对：设置页显示工作目录 `~/Documents/Athena/`；没有工作时 agent 的目录是工作目录；完成一次真实问答。

### 3.8 清理（3.6、3.7 核对通过后）

删除：

- `athena/runtime/` 剩下的内容（`home/`、`memory/`、`memory-host.log`、`m0-verify/`、`verification/`）和这个目录本身。
- `vendor/deepseek-harness/.tooling/`，里面全部是验收数据。
- `/private/tmp/athena-m4c-acceptance/`。
- `vendor/deepseek-harness/apps/desktop/.desktop-build/development/` 下早期调试留下的 `home/`、`electron-user-data/`。
- `athena/.tooling/` 里的验收数据：日志（`*.log`）、cookie 文件（`jar*.txt`）、页面快照（`*.html`）、导出的配置（`*dump*.yml`）、`athena-client-bundle.js`、`m1a-client.js`、`validate-athena-work-tools.mjs`、`verify-without-client.patch.yml`。
- 依赖上述旧数据的脚本：`athena/scripts/` 下的 `启动Athena_M4A.command`、`run-memory-host.sh`、`memory-smoke.patch.yml`、`memory-smoke/`。

保留 `athena/.tooling/` 里的工具链：`node/`、`corepack/`、`electron-cache/`、`cache/`、`node-headers.tar.gz`、`data/`、`desktop-env-home/`。`regenerate-athena-dev-app.mts` 移到 `athena/scripts/`（3.5）。

删除前列出要删的内容；目录里出现清单以外的文件就停下来报告。

## 4. 测试与验证

- app-api 单元测试：工作目录的读取和默认值；没有工作时 agent 进入工作目录；新对话在工作目录里创建；更改位置的成功、失败回滚和前置条件拒绝。
- 客户端测试：设置页显示位置和状态；更改流程的进行中、成功、失败状态。
- 实际运行：在 Athena Dev 里检查设置页（深色、浅色、长路径），并完成 3.6 的核对。
- AthenaClaude：用新数据启动，设置页显示 `~/Documents/AthenaClaude/`；模型能正常对话；没有工作时 agent 的目录是这个工作目录。
- 安装版：完成 3.7 的核对；与 AthenaClaude 同时打开时两边都能正常对话（快捷键限制除外）。

## 5. 风险

- 迁移需要停掉正在运行的 Athena Dev 和 AthenaClaude。
- AthenaClaude 重新生成后，macOS 可能把它当成新应用：程序坞里的图标要重新固定，已授予的系统权限（如辅助功能）要重新授权。
- AthenaClaude 从空数据开始，日常对话历史不再接续；旧历史在演示数据里。
- 已有数据里的 `session_default_cwds` 记录会被忽略：没有工作时，agent 的目录会从原来的位置变成工作目录。
