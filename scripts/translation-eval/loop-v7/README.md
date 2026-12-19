# 主动澄清的完整循环验证

使用 Node.js 24 和已构建、已同步的 DSH。命令从 Athena 根目录执行。只有 `run.mjs` 显式传入 `--run` 才读取已配置凭据并发送付费请求。不会切换日常模式或写入个人工作库。

## 离线检查

```sh
python3 scripts/athena.py check
node scripts/translation-eval/loop-v7/run.mjs --current
node scripts/translation-eval/loop-v7/run.mjs --work
python3 scripts/translation-eval/loop-v7/freeze.py
node scripts/translation-eval/loop-v7/run.mjs
```

前两种回放只需要当前实现。三组对照还需要本地可读取提交 `9c4a71c`。freeze.py 只将该提交装配到独立的 `.tooling/translation-eval/loop-v6-frozen`，已有快照逐文件校验。模拟模型用于验证循环、题型和队列的连通性，不能计入产品效果。

## 运行 hy3

先在 Athena 的本机个人配置中添加服务商 `at`，使用 `openai-completions`、`AT_API_KEY` 引用和 `hy3` 模型。评测程序只允许已配置的 https://alltokens.cc 或该站点的 /v1 路径，拒绝重定向。会话、工作、用户回答均为合成数据。请求只允许指定模型和本组工具，记录里没有请求头、凭据、原始请求体或隐藏推理。

| 参数 | 覆盖范围 |
| --- | --- |
| `--run` | 同一批 24 题，原生、旧版智能协作、当前智能协作随机交错共 72 组。可加 `--pilot` 仅跑前三组 |
| `--run --current` | 只跑当前版本原生和智能协作 |
| `--run --work` | 两种模式各用虚构重名工作验证办公室、财务部、不确定。使用真实工作工具，队列交接后截断 |
| `--run --followup` | 复测智能协作 24 题及原生 A10、B04 |
| `--run --diagnostics` | 单独观察三道曾未响应的题和四个方向、草稿样例 |
| `--run --verify` | 只测 B11、A12、D3。可附加 `--retry-errors` 把同版本该组异常项独立再跑一次 |

程序会把结果写到 `.tooling/translation-eval/hy3-组名-代码摘要.jsonl`，跳过已有行。请勿同时运行同一组。代码变更会产生新一轮结果。每组会话使用独立内存 SQLite 与临时目录，每条最多 4 次模型请求，每次输出上限 4096，常规并发为 4。工作组以外仅启用原生提问工具。资料充分的题不补信息。资料不足时，工具问答使用固定自填，疑似文字追问也发一次同样的回答。单纯猜对、提问无关、重复提问、无结果都不能算成功。

## 离线盲审和复算

```sh
node scripts/translation-eval/loop-v7/score.mjs main.jsonl > blind.jsonl
node scripts/translation-eval/loop-v7/score.mjs main.jsonl review.jsonl
```

用实际结果文件替换 main.jsonl。盲审逐行记录 `key`、`relevant`（是否直接问到足以消除分歧的信息）、`issue`（多要材料、无依据选项等问题，无则空字符串）。不向审阅者提供组名、最终结果或用量。评分同时要求原问题与回答相关且末次文字精确符合预期，使用 NFC 规范化并去掉首尾空白。配对比较要求一个背景下缺信息与信息充分两题都通过。工作、写稿和非对称复测单列，不并入主对照。
