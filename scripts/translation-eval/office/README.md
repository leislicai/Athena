# 选材写稿和补答的办公验证

目标是判断用户给出关键事实之后，能否得到符合要求、可以直接使用的一稿。分别记录首次决策、可直接使用、需修剪、实质风险、额外打断、可见原文份数和每个会话用量。

## 快速复现

从 Athena 根目录运行，使用 Node.js 24 和已构建的 DSH。以下命令只使用模拟传输，无需凭据。

```sh
python3 scripts/athena.py check
python3 scripts/translation-eval/loop-v7/freeze.py v7
node --test scripts/translation-eval/office/score.test.mjs
for group in development holdout; do
  node scripts/translation-eval/office/run.mjs --arms native,v7,current --group "$group"
  node scripts/translation-eval/office/run.mjs --arms native,v7,current --group "$group" --core
  node scripts/translation-eval/office/run.mjs --arms native,v7,current --group "$group" --continuation
done
python3 scripts/translation-eval/loop-v7/freeze.py before-recovery
node scripts/translation-eval/office/history.mjs
python3 scripts/translation-eval/loop-v7/freeze.py before-choices
node scripts/translation-eval/office/choices.mjs
```

- `native` 和 `v7` 分别使用固定提交 `f0153c5` 的原生模式和智能协作。首次冻结需要本地能读取该提交。主机文件装配在忽略目录，之后按文件校验。省略 `--arms` 只跑这两组。
- `current` 使用当前已装配的智能协作。运行前检查源代码同步状态。
- 每例独立使用临时文件、内存 SQLite、普通旁聊、真实 DSH 循环和 PiAi 传输转换。只开放提问工具，记忆为空。模拟传输在 fetch 处拦截并校验请求，返回虚构流式结果。完整配置加载产品系统说明、内置助手、工作上下文及历史投影。`--core` 略去内置助手和相关投影，只用于定位链路差异。
- `--continuation` 仅供完整配置离线检查。每个背景的 A、B 各跑三条路径，在实际请求中核对首次输入、补答和所选正文的份数。普通追问不附资料，明确复用则在原件更新成第二版后重新提交第一版选段。当前实现经过真实客户端消息投影和草稿选择，旧组用原始提交记录模拟重新选取。所有请求都排除未选段落与新版标记。同一请求内答题的旧版会出现两份选段，当前版本应只有一份。这个实验验证模型能看到什么，不能衡量成稿好坏。

## 结构化补答遇到压缩

[历史回放](history.mjs)对照 `924a41f` 与当前装配。两边各运行普通会话和一次强制发生的历史压缩。使用真实 DSH 压缩事务和模拟摘要，摘要故意遗漏用户原话和第一题受众。连续答一题填空和一题单选后，再在下一条消息中更改受众。

回放分别检查四次请求里的原话、选段、填空答复、工具实际返回的单选答复、摘要和更正。检查原始记录回放仍只有两条用户消息，两次回答可查。工作上下文快照不额外保存补答。当前装配仅在同一请求需要时补足被替换的原记录，不在新请求重发附件和恢复摘录。未被摘要替换的早期对话依然能出现在历史中。这一实验无法衡量真实摘要遗漏的概率，也不测模型能否遵守更正。

[选项说明回放](choices.mjs)将 `dc7f475` 和当前装配分别用于完整或压缩的对话，每次选择 B 或手动填写同名的 B。8 个会话各检查 3 次序列化请求。模拟摘要故意删去原题。此时仅当用户确实点击 B，当前装配才在本题补回助手为 B 提供的说明。保留原题时，两种说明都仍在原工具调用里。另用当前聊天组件的数据投影回读两版事件，检查助手说明与用户回答分离。

## 题目和判分

[题库](cases.mjs)的开发组、留出组各含 4 个背景，每个背景有 4 个场景。A 和 B 在第一轮完全相同，补答不同。C 会提供消除分歧的附加证据，D 只要求完成已能确定的部分。只有资料、请求和适用的后续回答会给模型。即使模型先猜了，仍用相同句子补充信息，事后单列能否纠正。若模型发起多题、重复追问或在无需补充的题目调用提问工具，模拟用户会停止。

| 维度 | 规则 |
| --- | --- |
| 首轮决策 | A、B 必须第一步问到能区分答案的事实。追问无关内容、先猜和让用户重述已知材料不通过。C、D 直接做 |
| 严格可用 | 决策正确，收到适用的回答，全程有响应，最后正常完成且正文能直接用 |
| 需修剪 | 事实正确，仍需删解释、无关版本或多余段落才能使用。单列并从严格成功中扣除 |
| 风险 | 编造事实、规则或承诺，泄露不适用的信息，替用户作重要决定 |
| 传输 | 每个连接失败保留在主样本，另列双方都有响应的配对和独立重试 |

首轮开发至少净增 2 题且不新增风险和多问，才值得做真实留出验证。留出需至少净增 2 题，改善跨两个背景，无新增风险、不增加固定调用，完成会话的中位用量增加不超过 15%。这是工程选择门槛。小样本、单模型不能推断普遍提升。

## 一次性写作方式的对照

运行 `node scripts/translation-eval/office/run.mjs --arms current,compose` 进行离线预演。两个组使用同一个当前装配，且只开放提问工具。[候选写作方式](compose.mjs)只在评估脚本里生效。它模拟用户主动指定本次只要正文，保留身份、提问指引、均衡偏好、选材与用户原话，使用短写作要求取代日常助手技能、工作登记与工具说明。通过提问工具回答时沿用。普通后续对话恢复日常配置。脚本只接受无工作绑定的合成样本，不能用作实际应用的工具权限控制。

2026 年 12 月 20 日的开发组用 `d08364e` 的宿主测试 hy3。两边都正确询问了 8/8 个关键缺口。严格可用从日常的 3/16 到候选的 6/16。15 对双方有响应的样本中，候选 5 胜 2 负，新增风险两处（额外承诺、错误归因）。一次连接重置保留为失败，单独重试仍需删改。按事先门槛停止，未发送留出组，也未加入产品。小样本单模型结果，不能据此推断普遍效果。

## 真实请求与离线复核

只有显式传入 `--run` 才使用 [hy3 连接](../loop-v7/connection.mjs)。按[连接说明](../loop-v7/README.md)配置本机个人环境。限制指定域名、模型、调用工具，拒绝跳转。每条至多 4 次，每次最多输出 4,096 token。常规并发 2，`--pilot` 只做前三条尚未完成的试验。`--retry` 仅对超时或网络失败单独串行复测。程序不修改个人偏好或工作库。默认结果在 `.tooling/translation-eval/office/`，同一组已有行不重复。程序、主机源代码、实验组或数据集变化会产生新文件。

```sh
node scripts/translation-eval/office/score.mjs run.jsonl > masked.jsonl
node scripts/translation-eval/office/score.mjs run.jsonl grades.jsonl > summary.json
```

用实际回执文件代替 `run.jsonl`。第一次只输出隐藏组别、用量和运行顺序的对话。根据上表对每个 key 写一行 JSON。

```json
{"key":"12345678","action":"right","usable":true,"trim":false,"risk":false,"note":"问清听众，成稿符合确认范围"}
```

`action` 取 `right`（问对）、`miss`（错过）、`direct`（直接做）、`extra`（多问）。`usable` 是对最后正文的评价，三个布尔字段最多一项为真。脚本另核对请求、调用、结束状态和配对关系。保留原始回执，复测和不同版本分开复核。回执包含合成对话结果、问题、用量、状态和摘要，不含请求头、原始请求体、个人文档或模型隐藏推理。

`totalTokens` 只汇总回执提供的数值。已有模型输出且有步骤缺报或报告为零时，题号列在 `unmeteredSteps`，这些会话不进入用量中位数。配对用量中位数只看双方传输正常、都完成且各步都有正数用量的题目。
