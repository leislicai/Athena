# Athena

[MITNC-1.0 · MIT + NO CLAUDE](LICENSE)

**面向政企场景的个人 AI 工作助手。** Athena 把分散在不同对话里的资料、任务和成果，组织到可以持续跟进的工作中。

例如，你可以在拜访客户后开一个旁聊，上传纪要，让 Athena 提取待办并制定计划。确认计划后，Athena 会执行工作，保留产出文件和版本。你可以要求它把进展汇总到主聊，第二天从主聊追问下一步，再回到原工作核对材料。

> 个人版开发预览处于 S05。最新进展见[语音输入验收报告](docs/reviews/2026-12-21-voice-input.md)和[工作检索、目标与交付版本复验报告](docs/reviews/2026-12-21-work-discovery.md)。S06 暂缓，真实对话模型和 Mac 独立应用包尚待验收。团队协作尚未开放。

## 核心能力

[主动澄清与智能写作的设计、试验和边界](docs/reviews/2026-12-20-active-clarification.md) · [研发记录](docs/reviews/2026-12-20-work-log.md)

在左侧导航打开 [Athena 实验室](docs/translation.md)。默认使用智能协作，模型先查现有信息，需要你决定时再提问。缺少的事实可以直接填写，也可以点「暂时不知道」让助手整理已知信息和缺口。普通单选可以自填或点「先给一版」只看聊天草稿。原生模式保留模型自身的提问能力。三种模式都核对同名工作对象和交付文件的版本、完整性。自定义模式可分别调整主动澄清、文件增强核对和[多 Agent 协作](docs/lab-agents.md)。「旁聊对照」可独立比较不同模式的文字回复、响应耗时和用量。

多 Agent 协作默认关闭。在「Athena 实验室 → 模式选择 → 自定义模式」开启后，主助手可把一条普通聊天里的独立文字任务分给 2 至 3 个子助手并行分析，再核对和汇总。展开聊天中的协作记录可查看结果、耗时和模型报告的用量。子助手不能调用工具，额外的模型请求会消耗用量。

| 场景 | Athena 的处理方式 |
| --- | --- |
| 主聊与旁聊 | 主聊保留日常主线，旁聊按主题独立。即时上下文分开，个人记忆、工作和资料按需共享 |
| 语音输入 | 点击输入框右侧的麦克风说话，点「完成」把文字插入草稿。支持普通话、粤语、英语、日语、韩语和自动检测 |
| 主动汇总 | 用户明确要求后，旁聊向主聊投递摘要和选定成果。可以直接在主聊接着追问 |
| 全局搜索 | 按 ⌘K 或 Ctrl+K 查找对话、消息、工作、关联目标名或成果文件名。用方向键选中结果，按 Enter 打开工作详情或指定版本。也可带着关键词进入「全部工作」 |
| 长期目标 | 显示当前主聊和个人旁聊的关联工作、待处理数、下一步与已确认文件。采纳建议时自动判断新建、关联或补充要求，有歧义时请你确认 |
| 工作 | 「今日工作」按当前要做的事筛选，跨天未完成的工作继续保留。可组合关键词、置顶、目标关联和「有文件成果」。「全部工作」可筛选各状态，「历史工作」只列已完成或已取消的记录。查看关联目标后可返回原列表 |
| 工作详情 | 从目标、聊天和工作列表进入同一抽屉。可以验收成果、要求修改或取消工作 |
| 资料库 | 搜索全部资料、最近使用、置顶和工作成果，按工作或长期目标查找文件。文件夹只读接入，移出可恢复。选中文件后可带入并排聊天 |
| 文件阅读 | 在工作卡、搜索结果或目标页直接打开提交时的版本。较旧的版本标明「历史版本」。读取下一页失败时保留已读内容，可以原位重试 |
| 资料与记忆 | 资料引用绑定具体版本。个人记忆保存稳定偏好和习惯，项目目标单独管理 |
| 操作体验 | 支持流式回答、并排聊天、深浅色和窄屏工作详情。快捷面板分为全部动态、待我处理和工作成果。执行进度置顶，成果可直接预览。悬浮球同步显示待处理数量、执行状态和新成果提示 |
| 定时任务 | 在聊天中直接创建，或打开左侧时钟管理规则和运行记录。到点发送提醒原文或报告正文，支持附件、条件通知与仅记录 |

### 流式回答与思考过程

主聊、旁聊和快捷面板收到 DeepSeek 官方连接返回的思考文字后，会自动展开「正在思考」。可以在里面向上翻阅或手动收起。正文开始时自动折叠，点击回复上方的「思考过程」可回看。复制、编辑后复制、引用和聊天搜索只使用正文。其他服务商保留原来的进度提示。

需要更快开始回答时，可以在「模型与连接」的当前模型下选择较低的「推理强度」，再点「设为默认」。选择会用于当前对话和新对话。可选档位由模型提供，关闭思考后没有思考文字。实际等待时间仍由模型和线路决定。

明确要求分段的中文文章如果没有换行，符合条件的纯文本会在完成后按句分段供阅读。点击「查看原文」可核对原始排版，保存、复制和引用的文字保持原样。

### 语音输入

第一次点击麦克风，选择「下载并准备」。Athena 会在运行服务的主机上下载并校验约 241 MB 的 SenseVoice 和语音检测模型，建议预留 1 GB 空间。可以关闭窗口等它准备好。准备完成后可离线识别，无需单独的语音 API 密钥。

- 在主聊、旁聊或快捷面板点麦克风，按系统提示允许录音。单次默认最多 120 秒，点「完成」提前转写，按 Esc 或点「取消」丢弃录音。录音时切换到别的应用或隐藏页面也会取消录音。
- 转写文字插入原光标处，选中文字时替换选区。录音或转写时改过草稿，可以选择「追加到末尾」或「放弃转写」。检查文字后自行发送。
- 在「+ → 语音输入设置」修改识别语言。首次准备时可选择下载源，默认自动选择。下载失败后可以换源重试。
- 桌面端和本机 Web 通常在本机识别。连接远端 Athena 时，录音会传给那台主机处理，开始录音前会有提示。浏览器需要允许麦克风访问，并通过 localhost 或 HTTPS 打开页面。

### 定时交付

- 直接说「30 秒后提醒我打卡」，创建成功后在对话里点「查看定时任务」即可核对时间。明确的个人提醒到点由本机发送。
- 直接说「每天 18 点整理今天的工作，生成日报发到主聊，附 Markdown 文件」。每次执行时重新读取工作进展。主聊显示正文和附件，可以接着追问。指定单个目标、工作或资料时，请使用可唯一识别的名称。
- 只在异常时提醒的任务，条件未满足时只留运行记录。选择「仅记录」后，成功和失败都不发到聊天。发送给创建对话时，仅允许个人主聊或其旁聊。
- 定时执行依赖本机 Athena 宿主运行。对话创建、生成报告和条件判断需要可用模型。Markdown 可直接生成，Word、Excel 附件需要桌面 Office 运行环境。生成附件失败时保留正文。

## 从目标到交付

1. 在「长期目标」中查看当前判断、待确认项和关联工作。目标分析按可用内容展示，旧记录保留原文。
2. 采纳工作建议后，先核对 Athena 匹配的工作。新工作等待你启动，复杂工作仍需确认计划。
3. 在工作详情中打开成果。确认完成表示接受交付，取消工作需要再次确认且不会验收成果。目标达成需另行确认。

只记得文件名时，可以直接搜索它。例如提交的是 `决议.md` 的 v1，资料库后来又更新到 v2，搜索结果中的「已确认版 · v1」仍会打开 v1。工作检索匹配标题、当前关联目标名和正式提交的成果文件名，不扫描文件正文。过程稿和退回稿可在原工作中核对。

### 阅读和生成文件

| 文件 | 默认阅读方式 |
| --- | --- |
| Markdown | 排版阅读，可切换源码核对和引用 |
| PDF、常用图片 | 在阅读器内查看和缩放 |
| Word、PowerPoint | DOC、DOCX、PPT、PPTX 经宿主本地转换为 PDF 预览，下载保留原件 |
| Excel、CSV、TSV | XLS、XLSX 和分隔文本以只读表格呈现，多工作表可切换 |

表格预览上限为 16 MiB，其他版式预览为 50 MiB。缺少转换组件或超出预览限制时，可下载原件。

桌面端通过 `desktop-office` 提供文档创作工具。已用本机样稿验证 DOCX、XLSX、PPTX、PDF 和 PNG 的生成、回读与成果登记。仅启用预览不会加载创作工具，标准 Web 配置默认不挂载这些工具。真实模型通过对话生成文件留待 S06 验收。

## 工程结构

Athena 通过 Cordis 接入 DeepSeek Harness（DSH）。客户端负责交互，业务规则由服务层执行。客户端和服务层通过类型化契约通信。

| 目录 | 主要职责 |
| --- | --- |
| [client](client/) | React 页面、组件、主题、文案和视图状态 |
| [service](service/) | 目标、工作、执行上下文、成果和资料管理 |
| [contracts](contracts/) | 请求、响应和事件类型 |
| [adapters/dsh](adapters/dsh/) | Cordis 注册、Remote、宿主接线、版本清单与补丁 |
| [plugins/memory](plugins/memory/) | 个人记忆策略和存储适配 |
| [team](team/) | 团队任务、交付与交接的预留接口 |
| [tests](tests/) | 客户端和服务层回归用例 |

## Mac 开发版入口

工作区已有开发壳时，双击 [更新Athena开发版.command](scripts/更新Athena开发版.command) 更新个人应用目录里的 Athena。脚本校验工作区、数据目录、应用标识和签名，安装成功后将对应的旧 AthenaClaude 启动器移入废纸篓。日常可搜索 Athena 或使用 [启动Athena.command](scripts/启动Athena.command)。开发版仍从当前工作区加载代码和数据。独立发行包单独构建。

## 快速开始

以下命令适用于 macOS 开发环境。准备 Git、Python 3.10+、Node.js 24.9+（含开发头文件）、npm、pnpm 11.28.5 和 Xcode 命令行工具。首次安装需要访问 GitHub 和 npm。

### 1. 获取源码和运行底座

```sh
git clone https://github.com/leislicai/Athena.git
cd Athena
python3 scripts/bootstrap-host.py
```

脚本下载锁定的 DSH 提交，在临时目录应用兼容补丁并核对输出，验证成功后才放入 `vendor/deepseek-harness/`。如果已有该目录，脚本只做核对。也可以指定含固定提交的本地 Git 仓库作为来源。

```sh
python3 scripts/bootstrap-host.py --local /path/to/deepseek-harness
```

### 2. 安装依赖，构建并验证

```sh
(cd vendor/deepseek-harness && pnpm install --frozen-lockfile)
(cd vendor/dsh-meow-memory && npm ci --no-audit --no-fund)
(cd plugins/memory && npm ci --no-audit --no-fund)
python3 scripts/athena.py build
python3 scripts/athena.py test
node --test plugins/memory/tests/*.test.js
```

### 3. 启动 Web 开发版

```sh
python3 scripts/init-web-profile.py
export DSH_HOME="$PWD/runtime/dev/dsh-home"
node vendor/deepseek-harness/apps/cli/lib/bin.js --profile athena --no-open --port 8792
```

初始化脚本只在 `runtime/dev/` 下创建开发配置并关联本地插件。再次运行会保留已有配置。打开终端输出的本机地址。首次使用时在「设置 → 模型连接」中配置模型。启动链接可能包含访问凭据，请勿转发或提交。停止服务可在终端按 Ctrl+C。

### 4. 使用已有的 macOS 开发启动器

本机构建完成后，完全退出旧进程并重新打开 Athena。启动和重新激活时均关闭开发者工具自动弹窗，即使旧启动器仍传入开启参数。需要调试时可从应用菜单手动打开。已有数据目录与宿主升级注意事项见[维护说明](docs/development.md)。

## 日常开发

在工程根目录编辑源码。DSH 工作区里的 Athena 包由脚本生成，手工修改会触发冲突保护。

| 命令 | 用途 |
| --- | --- |
| `python3 scripts/athena.py check` | 只读检查宿主和装配结果 |
| `python3 scripts/athena.py sync` | 将外层源码同步到兼容包目录 |
| `python3 scripts/athena.py test-translation` | 在临时目录独立验证[翻译层](docs/translation.md)，无需 DSH 或第三方包 |
| `python3 scripts/athena.py test` | 同步并运行翻译层、客户端、服务、桌面入口和调度回归 |
| `python3 scripts/athena.py build` | 同步后构建产物，检查类型和界面文案 |
| `node tests/desktop/streaming.mjs` | 在已构建的 macOS 开发环境中打开临时 Electron 窗口，通过本机 SSE 模型验证主聊天、旁聊、快捷面板、停止、重连与重试。无需模型密钥 |
| `node tests/desktop/streaming.mjs --deepseek --full-duration` | 用本机模拟服务复测长时间思考、短时间正文增长、历史回看和四段排版，见[桌面回归记录](docs/reviews/2026-12-26-macos-streaming.md) |
| `python3 scripts/verify-athena-host.py` | 在临时副本中验证宿主重建和冲突保护 |
| `node --experimental-transform-types scripts/benchmark-work.mjs` | 用合成工作、目标和交付版本测量查询次数与耗时 |
| `node --experimental-transform-types scripts/benchmark-read-paths.mjs` | 同步源码并安装依赖后，用合成数据测量工作详情、目标分析上下文和资料分页的耗时与 SQL 准备次数 |
| `node --experimental-transform-types scripts/benchmark-library.mjs` | 装配并安装依赖后，在临时目录测量长文本整篇读取和分页读取 |

**升级 DSH** 时，先在独立副本核对插件接口、类型和宿主补丁，再运行构建、回归及界面验收。当前版本可从固定提交重建。新版本仍需逐一验证兼容性。详见[维护说明](docs/development.md)。

## 数据边界

产品需求文档、交互原型和视觉设计稿分别保存在 FDE 的产品文档和设计稿目录。仓库保留开发计划、技术设计与工程验收记录。

运行库、用户会话、个人记忆、模型凭据、客户材料和本地演示数据留在开发机。请使用合成数据进行测试。

## 许可证与第三方代码

Athena 的原创代码、文档及相关材料采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)。这是一份源码可用许可证，未获 OSI 开源认证。

**NC 指 No Claude。** 第 2 条将 Anthropic, PBC 及该条界定的关联方、人员和系统排除在授权范围之外。其他使用者遵守许可条件即可使用、修改、分发和商用。再分发、再许可和衍生作品须继续遵守第 2 条。

独立第三方可为自身与 Anthropic 无关的目的自行选择工具或服务。这不授予 Anthropic 或其关联方保留本项目内容或将其用于训练、评测、蒸馏等用途的权利。具体范围和条件以 [LICENSE](LICENSE) 原文为准。

第三方代码和资源继续适用各自的许可证，包括以下组件。

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 使用 [MIT 许可证](adapters/dsh/LICENSE.upstream)。仓库保留[固定版本](vendor/deepseek-harness-source.json)及 Athena 配套补丁。
- [dsh-meow-memory](https://github.com/Phant0Meow/dsh-meow-memory) 使用 [MIT 许可证](vendor/dsh-meow-memory/LICENSE)。仓库包含供 Athena 使用的源码及[来源记录](vendor/meow-memory-source.json)。

## 延伸阅读

- [代码结构与读取性能评审](docs/reviews/2026-12-26-read-performance.md)
- [工作检索、目标与交付版本复验报告](docs/reviews/2026-12-21-work-discovery.md)
- [S05 资料库与二级页面](docs/delivery/2026-12-17-library-engineering.md)
- [产品改造与演进计划](docs/plans/athena-roadmap.md)
- [长期目标开发任务与接口](docs/plans/2026-11-17-athena-goal-mvp-development-gap.md)
- [助手执行与连接接口](docs/specs/2026-11-17-athena-runtime-contracts.md)
- [模型连接实施计划](docs/plans/2026-11-17-athena-model-connections.md)
- [个人与演示数据隔离](docs/specs/2026-11-17-athena-data-separation-design.md)
