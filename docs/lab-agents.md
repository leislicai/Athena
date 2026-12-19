# Athena 实验室 · 多 Agent 协作

## 使用

在左侧烧瓶图标打开「Athena 实验室 → 模式选择 → 自定义模式」，开启「多 Agent 协作」，然后返回聊天。开关默认关闭，只对接下来发送的普通主聊、旁聊消息生效。切回「智能协作」或「原生模式」会停用，切回「自定义模式」保留上次选择。对照旁聊、定时执行和长期目标建议都不参与。

可以试试这条消息。

> 发布会定在周五，场地尚未确认，周三前要发邀请。请分别提取确定的事实、分析风险、梳理行动项，最后按日期汇总。不要实际发送邀请。

主助手按任务独立性决定是否分派。简单问题、需要依次处理的任务或指定由主助手独立完成的请求都应直接处理。主助手也可以先澄清。开启开关不会保证每轮都有分派，实际选择取决于当前模型对工具调用的支持和判断。

- 正在分派时，聊天显示等待提示。结束后，展开「多 Agent 协作」查看各项结论、耗时和模型实际报告的 Token。总耗时按整批计时，多个子任务可能同时运行。缺失的用量不估算。
- 超时、并发名额已满或输出被截断时，卡片标出未完成的分工。主助手拿到可用结果和失败状态，负责补足、核对分歧并说明缺口。子助手返回的文字只作为参考，不代表实际完成了文件操作或发送。
- 点击输入框的「停止」取消整轮。刷新或重新打开聊天会读取原会话记录。若记录中没有可信的结果，界面会说明未确认或已停止。
- 分派会增加当前模型的用量。未指定原文范围时，子助手会收到本条消息的全部文字。不要在问题或随附材料中填写无关的敏感信息。

## 执行路径

本实现对应 [Athena 的宿主锁定清单](../adapters/dsh/compatibility.json) 中的 DSH `fcc0ad46`。下表中的 `packages/` 路径以装配后的 `vendor/deepseek-harness/` 为根。

| 环节 | 使用的接口和边界 |
| --- | --- |
| 宿主装配 | `packages/bundle/base/cordis.patch.yml` 注册 `subagents` 和进程内 `spawn`。Web 将通用分派工具和工作流移入预设。标准预设的 `packages/bundle/web-app/presets/standard.patch.yml` 在独立的 Cordis 作用域内提供 `workflowEngine`。Athena 保留原有提供者和 Agent Loop。 |
| 开关和授权 | [TranslationLab](../service/translation/lab.ts) 在 `tr_run` 固定每条消息的模式，在 `tr_experiment` 固定旁聊对照。旧记录缺少开关时视为关闭。[WorkRuntime](../adapters/dsh/host/work/runtime.ts) 在 `agent/step-setup` 识别正在处理的用户请求，排除原生分派、工作流和团队工具，保留其余既有权限限制。 |
| 拆单 | [分工规则](../service/delegation/assignments.ts) 引导主助手选择事实、风险、行动、方案、起草或复核。只有符合条件的步骤通过 `ctx.tools.register` 的 `when` 条件得到 `athena_delegate`。它必须单独调用。执行时再次检查当前主聊归属、真实用户消息、请求、轮次、工具集合和现有审批限制。 |
| 输入 | 每批 2 至 3 项。每项的 `focus` 必须是本次用户文字的连续片段，省略时用整条文字。`excerpt` 只能从同一请求的 `plugin:athena-library`、`message-references` 文字中截取。两者合计最多 6,000 个 UTF-16 码元。拒绝重复分工、改写的材料、历史资料和工具输出。 |
| 并行启动 | [DelegationRuntime](../adapters/dsh/host/translation/delegation.ts) 调用 `ctx.get('subagents').startActivation`，向 `spawn` 传递独立 ID、一次性的空预设和 `delivery: 'caller'`。每个子会话使用主助手本步的模型路线，结果只回到本次工具调用。不会再向父会话收件箱投递一份。 |
| 隔离 | `packages/subagent/subagent/src/child-agent.ts` 会继承部分沙箱选项，不能仅靠继承保证只读。Athena 校验父子身份、层数、预设和无历史种子的条件，在子作用域同时设置空工具清单、工具守卫、独立系统指令和上下文限制。`agent/pre-step` 只接纳一次与分工一致的输入。子助手不能调用文件、命令、外发、提权或递归分派工具。 |
| 结果与复核 | 仅接纳成功完成的非空文本。主助手在下一步按原文核对依据，处理冲突并统一回复。程序核对来源、状态、长度和工具权限，语义核实由主模型完成。分派不会给主助手增加原有工具权限。 |
| 展示 | 子会话的 `turn/end` 触发 DSH `deriveTurnTokenUsage`。父会话的 `tool/result.meta.athenaDelegation` 保存[版本化报告](../contracts/delegation.ts)。[客户端](../client/state/conversation/delegation.ts) 将报告与同一轮、同一步、同一调用的 `tool/call` 配对。卡片按纯文本显示，不执行链接、不附加到主回复正文。 |

当前只需要一次有界并行和一次顺序汇总。DSH 的 `packages/workflow/workflow-ptc` 处理脚本工作流，`fork` 复用父上下文，都超出了这项文字协作所需的范围。本功能没有注册第二个工作流提供者，也没有另写模型调用循环。宿主补丁的本次变更仅更新 Athena 包对 DSH 子助手和用量模块的锁文件关联。

## 资源与恢复

- 每条消息最多一批，深度为 1，每个子会话最多一个模型步骤。请求的输出上限取 1,536 Token 和父请求已有上限的较小值，单项结果超过 4,000 个 UTF-16 码元或被截断均不作为可用内容。供应商重试、计费和总输入成本仍由已有模型通道处理，没有整轮金额上限。
- 同时服从 DSH 的 `maxDepth` 和 `maxActiveSubagents`。深度为零、缺少服务或缺少非继承式本地提供者时，返回不可用。名额不足的分工直接报告，不排队补跑。
- 每项从启动起默认 45 秒。可在 `athena-app-api` 配置 `delegationTimeoutMs`，范围为 1,000 至 120,000 毫秒。启动阶段传入取消信号，句柄发布后使用本次 `activation.dispose()`，等待清理再释放临时预设。停止和超时依赖底层适配器响应取消，清理可能超过时限。
- 工作库由 v32 升至 v33。原迁移流程先备份并核对文件库，再新增 `tr_agent_batch`。只有已接纳的用户请求可以在启动前以会话与请求编号唯一占用一次机会。占用后即使校验失败、进程退出或结果未确认，也不自动重跑。测试旧版本时使用独立数据目录。
- DSH 仍将本地子会话登记到父会话目录，日志可包含分配的文字、结果和宿主元数据。子模型不自动接收主聊历史、个人记忆、项目工作目录或其他资料。运行在同一进程内，没有独立的操作系统沙箱。当前不支持后台续跑、人工接管子会话、跨机器协作、子助手互发消息和共享文件写入。

## 验收

按[开发说明](development.md)完成本地依赖准备。Web 验收使用工作区的 Playwright 和对应的完整版 Chromium，使用临时配置和本地脚本化模型，不需要设置模型密钥。测试模型未登记真实的模型连接，顶部连接状态不用于判断这些测试是否通过。

```sh
python3 scripts/athena.py sync
python3 scripts/verify-athena-host.py
python3 scripts/athena.py build
python3 scripts/athena.py test
node tests/web/lab-agents.mjs
```

[Web 验收](../tests/web/lab-agents.mjs)从左侧实验室入口操作，覆盖默认状态、切换、简单回复、双任务汇总、部分超时、停止、刷新、无效输入、普通旁聊、深色窄窗和对照隔离。[宿主循环测试](../tests/service/agent-delegation.spec.ts)还覆盖三项并行、子助手伪造工具调用、所选摘录、并发名额、启动中取消和重复请求。[工作库测试](../tests/translation/delegation.test.mjs)验证升级、备份、多连接和重启。上述测试验证调度和执行边界，不能推断真实模型的分派率、最终答案质量、费用或原生客户端表现。
