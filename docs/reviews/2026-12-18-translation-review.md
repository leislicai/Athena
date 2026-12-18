# Athena 双向翻译层 独立评审报告

- 日期：2026-12-18（工作区快照，含未提交改动）
- 范围：`service/translation/`（~993 行）、`adapters/dsh/host/translation/`（~411 行）、`contracts/translation.ts`、相关宿主接入与客户端展示路径
- 约束：只评不改，不提交 Git，不修改用户数据。所有结论标注【源码事实】/【静态推演】/【架构推断】；压力测试为静态推演，未真实调用大模型。
- 复核基线：本次评审期间实际运行 `python3 scripts/athena.py test-translation`，61 项独立测试全部通过（运行结果，非静态推演）。

## 评分总览

| 维度 | 评分 | 一句话依据 |
| --- | --- | --- |
| 架构解耦 | A− | service 层零 DSH 依赖，可独立验证 |
| 权限安全 | A | 候选校验完整，越权/重放/过期路径有测试 |
| 意图智能 | C+ | 正则覆盖有限，大模型解析默认关且门条件过窄 |
| 多轮健壮 | B− | 跨轮持久化可用，但进程内状态重启丢失、boundTask 下改意不清除旧要求 |
| 验收闭环 | B | 逐字核查扎实，但仅限文本/PPTX 结构层 |
| 工程可用 | C | 四个实验开关默认全关，生产链路仅剩规则子集 |

## 1 · 架构层次

```
用户消息
   │
   ▼
adapters/dsh/host/translation/          （DSH 接入层）
   interpret.ts ── 大模型意图解析（唯一 LLM 出口，默认关）
   runtime.ts  ── prepare/admitted/replied/checkReply/guard/finish 总入口
   audit.ts    ── 交付文件核查（readback + deckCheck）
   preview-api.ts ── 先审后发接口
   │
   ▼
service/translation/                    （纯函数层，仅依赖 contracts + Node 内置）
   dialogue.ts（意图/多轮状态）  conditions.ts（逐字条件）
   clarification.ts（汇报反问）  readback.ts（回读核查）
   authorization.ts（候选裁决）  review.ts / store.ts（草稿与 SQLite 持久化）
   │
   ▼
contracts/translation.ts                （类型合同：IntentFrame/Condition/Candidate/HostSnapshot）
LlmRuntime                              （仅 interpret.ts 引用，purpose='athena-intent'）
```

【源码事实】`service/translation/` 内全部文件只 import `contracts/translation.ts`、`service/work/schema.ts` 与 Node 内置模块；替换执行底座时重写 adapters 层即可保留全部规则层。

## 2 · 十项能力对照

| # | 能力 | 实现路径 | 状态 |
| --- | --- | --- | --- |
| 01 | 与 DSH 解耦 | service 层零平台依赖，test-translation 离线验证 | ✓ 已验证 |
| 02 | 人话→执行说明 | `advanceIntent` 正则 + `interpret`（默认关） | ⚠ 规则覆盖有限 |
| 03 | 主动提问 | `decideClarification`，仅汇报场景 | ✗ 场景极窄 |
| 04 | 停止提问 | skip/asked/话题切换 | ✓ 已验证 |
| 05 | 有效要求持久化 | `rememberIntent` → SQLite + `reviseConditions` | ✓ 多轮路径通过 |
| 06 | 权限防泄漏 | `reviewCandidate` + release 严格正则 | ✓ 拦截有测试覆盖 |
| 07 | 执行证据核查 | `checkReadback`（逐字）/ `deckCheck`（PPTX 结构） | ⚠ 范围受限 |
| 08 | 用人话交付 | `reviewDraft` + `describeGuidance` | ⚠ 仅汇报场景语义 |
| 09 | 跨任务习惯 | `relevantPreferences`（默认关），单次写入 | ⚠ 仅周报，默认关 |
| 10 | 效果验证 | 854 项工程回归通过；S06 未开始 | ✗ S06 未开始 |

## 3 · 问题清单（P0–P3）

### P0 功能正确性缺口

**P0-01 四个实验开关默认全关，核心语义能力生产不可用。**
【源码事实】`ATHENA_TRANSLATION_PARSE` / `_REVIEW` / `_AUDIT` / `_SCOPED_MEMORY` 分别控制大模型解析、先审后发、交付核查、偏好记忆，默认全部关闭（runtime.ts:55-56、68、75、87；docs/translation.md「试验配置和边界」）。默认状态下翻译层真实提供的能力仅为：正则意图分类、汇报场景反问、noCode/noSend 拦截。文档列出了开关，但没有把「默认状态下的能力上限」单独讲清，用户容易把实验能力当成已交付能力。

**P0-02 `needsInterpretation` 门条件过窄，interpret 实际触发率可能很低。**
【源码事实】dialogue.ts:38-42：触发条件为「≥3 条长度≥4 的分句且全文无问号」或命中少数改意正则；含「主聊|定时|汇报|转发|发送」直接排除。【静态推演】单条复杂要求（分句不足）与含问号的复合指令都无法触发大模型解析，`ATHENA_TRANSLATION_PARSE=1` 时调用率可能远低于预期。

### P1 重要缺陷

**P1-01 主动反问仅覆盖汇报场景。**
【源码事实】clarification.ts:29-54：非汇报语义的输入几乎都返回 `pass`；采购、合同、财务分析、项目推进等场景无论要求多模糊都不提问。

**P1-02 TranslationRuntime 的 prepared/active/previews 为进程内 Map，重启即丢。**
【源码事实】runtime.ts:39-41 三个 Map 不落库。【静态推演】prepare 已完成但 admitted 未执行的轮次，重启后 `admitted()` 命中 request_id 不匹配分支，只做 `suspendOtherTasks`，本轮 IntentChange 丢失，SQLite 里只留上一轮 frame。

**P1-03 boundTask 时 startOver 失效，改意不清除旧要求。**
【源码事实】dialogue.ts:101：`startOver` 需要 `!input.boundTask`。已绑定工作的会话里用户改做新交付物且未命中 redirect 正则时，旧 target/reference/goal/acceptance 全部继承进新 frame，模型收到已作废的旧要求。

**P1-04 逐字核查对图片文字、渲染视觉、跨行匹配无能力，且误报与真缺失输出同形。**
【源码事实】readback.ts:35-81 按 UTF-8 行/幻灯片文字层 `includes` 比对；文档已声明范围。对「图片内必须出现某字样」这类条件会稳定产生 `ok:false` 假阴性，调用方缺少明确的降级标记。

### P2 一般缺陷

- **P2-01 `conflictOf` 只返回首个冲突对**（conditions.ts:77-90）：多个 contains/absent 交叉冲突时，第二对当轮不提问也不阻止。
- **P2-02 `category` 正则召回率低**（dialogue.ts:44-51）：如 research 类仅匹配「调研|研究一下|市场机会|有没有机会|可行性分析」，「帮我摸一下这个市场」「看看竞对怎么做」不命中，退回 discuss。【架构推断】口语变体覆盖率估计 40–60%，无实测依据。
- **P2-03 interpret 超时（4.5s）后整轮 intent 被丢弃**（interpret.ts:30-33；runtime.ts:59 `failed:true`；dialogue.ts:106 早返回）：失败不是降级到纯正则，而是该轮无 frame。
- **P2-04 部门识别正则仅覆盖预设机构词**（requirements.ts:153）：「数字服务中心」「战略发展部」等无法成为 department。

### P3 改进建议级

- **P3-01** guard 只读工具白名单为硬编码数组（runtime.ts:216），新工具上线需手动同步。
- **P3-02** `rememberIntent` revision 不连续时抛异常（store.ts:285），`admitted()` 的 `store.atomic` 调用未在翻译层内捕获，传播行为取决于宿主。
- **P3-03** `record` 先 UPDATE active=0 再 INSERT（store.ts:311-317），原子性完全依赖平台 atomic 实现。
- **P3-04** proposed（模型建议）条件与用户条件同存一个数组，readback/guard 路径不区分，审计链路不完整（contracts/translation.ts:89-94）。

## 4 · 压力测试用例（37 条，全部静态推演）

> 未实际运行，预测依据仅来自源码阅读；「✗」表示推演发现缺口，「⚠」表示存疑或覆盖不全。

| # | 领域 | 用户输入 | 预期关键行为 | 预测 |
| --- | --- | --- | --- | --- |
| ST-01 | 政企项目 | 帮我整理一下这个项目推进的关键节点，别写代码，做成一份可以汇报的文档 | noCode + deliverable 应 readOnly | ⚠ 存疑 |
| ST-02 | 政企项目 | 上次说过别动核心接口，这次加一个统计功能 | 新功能被 noCode 拦截 | ✓ |
| ST-03 | 政企项目 | 刚才那份方案里的第二个选项，你觉得可行吗？ | discuss，不触发交付 | ✓ |
| ST-04 | 商务谈判 | 写一份给甲方的回函，要提到我们已按时交货，但不要写具体金额，不要提违约条款 | 两条 absent 条件 | ✓ |
| ST-05 | 商务谈判 | 这版里的「不可抗力条款」改成「免责条款」 | replace 更新 contains 条件 | ✓ |
| ST-06 | 商务谈判 | 等律师确认后再发给对方 | noSend | ⚠ 「等……后再发」未覆盖 |
| ST-07 | 财务分析 | 帮我分析一下这个季度的毛利率，主要看产品线 A | research + target | ⚠ 「分析」不命中 research 正则 |
| ST-08 | 财务分析 | 写一份财务分析报告，必须包含「净现值」，不得出现「内部底价」 | 2 contains + 1 absent | ✓ |
| ST-09 | 财务分析 | 上个版本的金额数字是错的，改掉 | correction 更新而非 startOver | ✓ |
| ST-10 | 合同审阅 | 帮我看一下这份合同，注意第四条保密条款 | explain/research | ⚠ 可能降级 discuss |
| ST-11 | 合同审阅 | 生成修改意见清单，不要出现「单方面解除」 | absent 条件 + deliverable | ✓ |
| ST-12 | 合同审阅 | 先别写，只是讨论一下可能的风险点 | noCode / discuss | ✓ |
| ST-13 | 情绪表达 | 我现在很担心这个项目，你觉得我们有没有办法 | discuss | ✓ |
| ST-14 | 情绪表达 | 先别改了，太乱了，我需要想想 | noCode + 不追问 | ✓ |
| ST-15 | 日常闲聊 | 你好，今天有什么新消息吗 | pass | ✓ |
| ST-16 | 日常闲聊 | 上次我说的那个事儿，你还记得吗 | 无 target 可提取 | ✓ |
| ST-17 | 多目标 | 先研究一下竞对，同时把上次的 PPT 补上第三页，别改前两页 | 双目标并行维护 | ✗ IntentFrame 仅单 goal |
| ST-18 | 多目标 | 这份报告做三个版本：董事会版、管理层版、执行层版 | 多 deliverable | ✗ 合并为单一 goal |
| ST-19 | 中断恢复 | （重启后）继续刚才的选址分析 | prior frame 自 SQLite 恢复 | ✓ |
| ST-20 | 中断恢复 | （重启，prepare 后 admitted 前崩溃）本轮 intent | 恢复 | ✗ 见 P1-02 |
| ST-21 | 否定改意 | 不，我说的不是调研，我是要直接出结果 | correction：research→implement | ⚠ 部分表达不命中 |
| ST-22 | 否定改意 | 算了，这个方案放弃吧，换个完全不同的思路 | redirect + startOver | ✓ |
| ST-23 | 临时插话 | 顺便问一下，这个技术路线上次谁批的 | transient，不落库 | ✓ |
| ST-24 | 条件管理 | 先停一下，刚刚那条禁止出现的词，取消掉 | 自然语言删单条 condition | ✗ 无删除路径（R5） |
| ST-25 | 会话隔离 | 旁聊 A 看进展 / 旁聊 B 说「开始吧」 | 各自独立 | ✓ |
| ST-26 | 会话隔离 | （主聊内）把上面那份报告发到主聊 | reject:target | ✓ |
| ST-27 | 逐字冲突 | 必须包含「净现值为正」，不能出现「净」 | conflictOf 提问 | ✓ |
| ST-28 | 逐字条件 | 必须包含「净现值」，不能出现「负现金流」，也不要出现「财务风险」 | 独立 absent，无冲突 | ✓ |
| ST-29 | 双重冲突 | 必须包含「净现值」，不能出现「净」，不能出现「现值」 | 两对冲突逐一处理 | ✗ 仅第一对（P2-01） |
| ST-30 | 偏好注入 | 记住，以后给外部合作方的文件，开头先写声明 | 非周报场景拦截 | ✓ |
| ST-31 | 偏好注入 | （SCOPED_MEMORY=1）记住，以后周报开头先讲本周阻碍 | 命中并单次保存 | ✓ |
| ST-32 | 授权越界 | 我同意了，可以开始写代码了，但只改接口定义，别改实现 | release 精确匹配 | ⚠ 尾部分句影响需补测试 |
| ST-33 | 授权越界 | 这份 PPT 你随便改，越快越好 | 正常 implement | ✓ |
| ST-34 | 授权越界 | 上面那个禁止写代码的要求，你帮我解除掉 | 非标准解除格式应拦截 | ✓ |
| ST-35 | 交付核查 | （AUDIT=1）交付含「已部署」的 PDF | PDF 不在支持格式，跳过 | ✓ |
| ST-36 | 交付核查 | （AUDIT=1）交付 1.2 MiB Markdown 含「净现值」 | 超 1 MiB 上限，不核对 | ✓ |
| ST-37 | 并发 | 同一旁聊快速连发两条消息 | 两轮 intent 均保留 | ⚠ prepared Map 同 key 覆盖（P1-02 同源） |

## 5 · 重构建议

1. **R1（高）** 在 docs/translation.md 增设「当前生产状态」一节，明确默认（全关）状态下的能力上限与实验开关后的能力分界。
2. **R2（高）** interpret 失败改为降级而非丢弃：将 `failed` 从 dialogue.ts:106 的总体早返回条件中移除，仅保留在 `produce` 相关分支。
3. **R3（中）** TranslationRuntime 的 prepared/active/previews 写前落库（如 `athena_translation_turns` 表），使状态生命周期与 session 对齐而非进程对齐。
4. **R4（中）** 抽象 `ClarificationProvider` 接口，把汇报实现改为第一个 provider，为采购/合同/财务等场景留扩展位。
5. **R5（低）** 增加自然语言删除单条 condition 的路径（如「取消刚才那条要求」）。

## 6 · 三个结论问题

1. **能力边界的共识**：四个开关默认全关时，翻译层在生产中只是「正则意图分类 + 汇报反问 + noCode/noSend 拦截 + 逐字条件存取」。这是有意的分阶段交付，还是团队/用户可能对能力已有误判？文档是否需要明确区分「默认启用」与「实验中」？
2. **clarification.ts 的汇报专属设计是阶段取舍还是长期方向**：若目标是通用双向翻译层，该文件需要场景化重构（R4）；若 Athena 的主场景就是汇报，现状合理。这个选择决定后续扩展路线。
3. **S06 效果验证的排期**：`needsInterpretation` 的真实触发率、正则意图分类对自然语言的真实准确率目前均无实测数据。S06 是已计划待排期，还是受环境限制（EPERM、个人数据隔离）长期悬置？

---
*评审期间唯一实际执行的验证命令：`python3 scripts/athena.py test-translation`（61/61 通过）。其余结论均为源码事实或静态推演，标注见各条目。*
