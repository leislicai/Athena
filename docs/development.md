# Athena 工程维护

## 首次检出

按[仓库首页](../README.md)准备开发环境。项目根目录是 Athena，DSH 保留独立的上游 Git 历史。宿主项目体积较大，首次检出使用固定提交的浅克隆。依赖安装分为 DSH 工作区、记忆引擎和个人记忆插件三处。

如果系统没有 pnpm，可以在支持 Corepack 的 Node 环境里把项目工具放到本地缓存。以下命令只在项目根目录运行。

```sh
export COREPACK_HOME="$PWD/.tooling/corepack"
mkdir -p "$PWD/.tooling/bin"
corepack enable --install-directory "$PWD/.tooling/bin" pnpm
export PATH="$PWD/.tooling/bin:$PATH"
(cd vendor/deepseek-harness && pnpm --version)
```

在宿主目录运行 pnpm 时应显示 11.28.5。若提示缺少 node_api.h，请使用包含开发头文件的 Node 安装。只有同平台原生模块已完成构建时才可复用它。

```sh
DSH_BUILD_SKIP_NATIVE=1 python3 scripts/athena.py build
```

若受限终端报告 `listen EPERM` 且报错路径包含 `tsx-…/*.pipe`，可由 Node 直接加载 TypeScript 构建脚本。第一条命令成功后，第二条才会复用刚编好的原生模块。

```sh
(cd vendor/deepseek-harness && node --import tsx native/system/scripts/build.ts --host-addon-only) &&
  DSH_BUILD_SKIP_NATIVE=1 python3 scripts/athena.py build
```

记忆插件的重启测试依赖 DSH 构建生成的 dsh-llm 模块。首次检出请先完成宿主构建，再运行插件测试。

## 修改和验证

1. 在外层修改 client、service、contracts 或适配器。若要调整团队协作边界，先修改 team/port.ts 并检查个人版是否仍能独立运行。
2. 用 `python3 scripts/athena.py sync` 装配。目标文件存在未识别修改时，先把差异移到外层维护位置，避免丢失手工编辑。
3. 执行首页列出的构建与两组测试。本机已存在独立开发应用时，重启它以加载新构建。构建期间避免刷新应用。
4. 界面复验覆盖主聊与旁聊、流式输出、目标资料、结果版本、切换焦点和深浅主题。用新数据目录验证重启后的上下文恢复。

## DSH 版本升级

[compatibility.json](../adapters/dsh/compatibility.json) 记录宿主提交和关键文件摘要。[host.patch](../adapters/dsh/host.patch) 保留 Athena 使用的桌面、调度及运行时改动。类型与导入映射分别在 [editor.json](../adapters/dsh/editor.json) 和 [imports.json](../adapters/dsh/imports.json) 维护。

在单独的 Athena 检出中试验升级，保留可工作的旧版本。逐项审阅补丁冲突、Cordis 服务生命周期、会话事件、模型接口与桌面集成。同步更新来源记录、补丁及兼容清单。先运行 `python3 scripts/verify-athena-host.py`，再执行完整构建与两组回归。仅修改哈希不能证明新版本可用。

## Mac 流式回答的验证

DeepSeek Messages 通过 `Accept-Encoding: identity` 请求未经压缩的 SSE，避免部分网关等到压缩缓冲区填满才转发。文件和模型列表请求保持原样。全新宿主通过 `scripts/bootstrap-host.py` 取得此补丁。

已有开发环境若在本次更新后报告 `Host drift: packages/llm/llm-deepseek/...`，可在确认该包仍是固定版本的原始内容后，从 Athena 根目录仅应用该包的差异。以下命令用同一份宿主补丁核对并更新，遇到已有修改时应先复核差异。

```sh
git -C vendor/deepseek-harness diff --quiet fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159 -- packages/llm/llm-deepseek &&
  git -C vendor/deepseek-harness apply --check --include='packages/llm/llm-deepseek/**' "$PWD/adapters/dsh/host.patch" &&
  git -C vendor/deepseek-harness apply --include='packages/llm/llm-deepseek/**' "$PWD/adapters/dsh/host.patch" &&
  python3 scripts/athena.py sync
```

构建完成后运行 `node tests/desktop/streaming.mjs`。脚本在独立的临时数据目录启动 Electron 和本机 SSE 服务，不使用个人资料或模型凭据。测试按照屏幕刷新时刻采样可见正文，要求末段发出之前至少看到两次增长。首次输出延迟从测试服务发送第一段公开正文算起，不包括模型推理等待。详见[流式回归记录](reviews/2026-12-26-macos-streaming.md)。

加上 `--deepseek` 时，脚本禁用真实连接，在临时窗口用官方路由名称注册指向本机模拟服务的 DeepSeek 适配器，验证思考区与正文的分离和恢复。再加 `--full-duration` 可在主聊模拟约 37 秒后开始接收正文，期间三次检查上翻阅读与回到底部跟随。测试独立统计两个区域，要求先出现多帧思考文字，首个正文分块触发折叠。主聊返回单行长文，旁聊和快捷面板带原始段落。用 `ATHENA_STREAM_PROOF` 指定已有目录可保存模拟界面截图。

## 长期目标页的分层与验收

- `service/goal/action.ts` 定义处理优先级。`service/goal/workspace.ts` 使用主聊与个人旁聊的全部关联工作决定主卡，同一优先级按更新时间和工作 ID 排序。列表分页不影响主卡。已关联工作都结束时，提示用户核对达成条件，目标状态仍由用户确认。
- `contracts/types.ts` 定义 `AthenaGoalOverview` 和 `AthenaGoalAnalysisView`。目标分析保留 `summary`、`gaps`、`changes`，可附一份结构化视图和待关注事项。`service/goal/analysis.ts` 在写入和读取时校验，可选视图不合法时回退到文字。历史文档无需迁移。
- `adapters/dsh/host/goal/evidence.ts` 适配工具参数。扩展视图时同步更新契约、服务校验、适配器以及 `client/goals/analysis.tsx` 的渲染分支。客户端只渲染约定的字段，不执行模型生成的标记或脚本。
- 页面按所在窗格宽度布局。宽度不超过 990 像素时使用目标切换器，不超过 720 像素时把待关注事项放到当前行动下方。查看工作在目标页打开详情，明确选择到对话开始后再切换。
- 回归入口为 `tests/service/goal-analysis.spec.ts`、`tests/service/goal-workspace.spec.ts`、`tests/service/goal-planning.spec.ts` 和 `tests/client/goal-page.spec.tsx`。手动验收应覆盖普通与并排视图、深浅色、旧版纯文字分析、建议采纳和确认目标达成。

### 采纳工作建议

- `service/goal/matching.ts` 在当前个人空间内核对主聊和旁聊工作。已结束、已确认或属于其他目标的工作不参与匹配。尚未关联的工作仅在本地比对，模型只会看到本目标关联工作的标识和内容。
- `matchTaskId` 与 `matchKind` 是可选提示。服务校验归属和状态，采纳时在同一事务内复核 `decisionToken`。同一请求重试返回原结果。候选发生变化时重新读取建议，存在歧义时需要用户指定。手动关联不会追加要求。
- 新工作等待用户开始。补充要求只适用于待开始、暂停、阻塞或中断的工作，复杂建议不能通过补充简单工作跳过计划。采纳不会发送消息、执行或批准计划。
- 回归覆盖 `tests/service/goal-matching.spec.ts` 中的旧库升级、重启、重复操作和权限边界，以及 `tests/client/goal-page.spec.tsx` 中的调整、撤销和候选确认。

## 文件阅读与引用

引用的共同字段由 [resource-reference.ts](../contracts/resource-reference.ts) 定义。界面只修改用途和显示字段。消息按提交时的顺序和范围匹配持久化链接，不能凭后来挂上的同名文件扩大读取。任务清单保存原选择，执行基线另记实际读取的解析结果。选中全文产生的全部块编号只属于读取记录，不能凭这些编号把全文重写成选段。

读取固定 Office 或 PDF 解析结果时，按原解析记录、版本、块编号和首段位置校验。段落之间用换行符连接，禁止跳段拼接一条连续引文。显式选段在工作目录中保存为只读文本。旧清单如已记录所有段落且无法判断原来的选择意图，重新生成输入时按选段处理。此处不清理历史副本，也不改变用户打开、下载原件的操作。

- 聊天、资料库和工作详情共用 `client/conversation/resource-reader.tsx`。Markdown 默认用平台提供的 `MarkdownText` 只读渲染，禁用原始 HTML。切换源码和下载沿用同一文件版本。
- `client/conversation/markdown-quote.ts` 将选区还原为原文片段。无法核对时提示从源码引用。`service/library/store.ts` 在发送前按归档版本再次校验，并兼容阅读时已统一的 Windows 换行。回归用例见 `tests/client/secondary-pages.spec.tsx` 和 `tests/service/library-runtime.spec.ts`。
- 图片、PDF、Word、PowerPoint 和表格由 `libraryPreviewRead` 按文件和版本读取。`adapters/dsh/client/document-view.tsx` 复用上游 PDF、表格和缩放组件，`adapters/dsh/web-package/tsdown.config.ts` 一并加载上游 Worker、字体和许可证。保持 DSH 通用右侧栏关闭。升级时检查这两个入口及 `imports.json`，用实际样稿确认懒加载分包能打开。
- Word 和 PowerPoint 复用 `officeToPdf` 在主机本地转换，下载始终返回原件。Excel、CSV、TSV 限制为 16 MiB，其他版式预览为 50 MiB。DOCX、PPTX、XLSX 和 PDF 保留提取文本供引用，CSV、TSV 使用原文。只有版式预览的格式不假定具备文字识别能力。
- 预览与生成分别验收。桌面主机通过 `desktop-office` 挂载创作工具及依赖，标准 Web 配置不默认挂载。检查 `assistantOptionsGet` 中可调用的 Office 工具，并用同一套运行时生成和回读样稿。预览成功不能作为聊天生成的验收依据。

## 桌面启动与调试

Athena 在创建工作区和重新激活窗口时共用同一条规则。即使旧启动器传入 `DSH_DESKTOP_OPEN_DEVTOOLS=1`，也只允许手动打开开发者工具。非 Athena 产品保留 DSH 的开发版默认行为。规则与回归用例随 `adapters/dsh/host.patch` 和 `compatibility.json` 交付。

更新已有开发机时，先保存宿主本地改动。若 `python3 scripts/athena.py check` 报宿主漂移，按上文在独立目录从固定版本重新装配并构建，避免直接覆盖旧宿主。验收时用隔离数据冷启动，隐藏后再激活，检查没有独立调试窗口，再从菜单手动打开和关闭开发者工具。

## 数据目录

Web 示例通过 `scripts/init-web-profile.py` 在 runtime/dev/dsh-home/profiles/athena 创建 Cordis 配置和本地包链接，工作目录为 runtime/dev/workspace。启动前将 DSH_HOME 设为 runtime/dev/dsh-home。已有 macOS 开发启动器可以沿用原有独立数据目录。启动不同实例时避免共用同一个运行库。专用演示数据、历史迁移脚本和本地安装包不随仓库发布。分享日志前清除访问链接、模型凭据及个人内容。
