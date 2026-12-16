# Athena

**面向政企场景的个人 AI 工作助手。** Athena 把分散在不同对话里的资料、任务和成果，组织到可以持续跟进的工作中。

例如，你可以在拜访客户后开一个旁聊，上传纪要，让 Athena 提取待办并制定计划。确认计划后，Athena 会执行工作，保留产出文件和版本。你可以要求它把进展汇总到主聊，第二天从主聊追问下一步，再回到原工作核对材料。

> 当前为个人版开发预览。团队协作已预留接口，尚未开放。真实模型与独立应用包的最终验收仍待完成。

## 核心能力

| 场景 | Athena 的处理方式 |
| --- | --- |
| 主聊与旁聊 | 主聊保留日常主线，旁聊按主题独立。即时上下文分开，个人记忆、工作和资料按需共享 |
| 主动汇总 | 用户明确要求后，旁聊向主聊投递摘要和选定成果。可以直接在主聊接着追问 |
| 长期目标 | 跨对话关联工作，根据完整任务记录确定下一步，保留已验收的成果版本 |
| 工作执行 | 支持计划确认、修改、暂停、补充要求和结果验收，详情中可查看执行上下文 |
| 资料与记忆 | 资料引用绑定具体版本。个人记忆保存稳定偏好和习惯，项目目标单独管理 |
| 操作体验 | 支持流式回答、并排聊天、快捷面板、深浅色和窄屏工作详情 |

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

## 日常开发

在工程根目录编辑源码。DSH 工作区里的 Athena 包由脚本生成，手工修改会触发冲突保护。

| 命令 | 用途 |
| --- | --- |
| `python3 scripts/athena.py check` | 只读检查宿主和装配结果 |
| `python3 scripts/athena.py sync` | 将外层源码同步到兼容包目录 |
| `python3 scripts/athena.py test` | 同步并运行客户端、服务、桌面入口和调度回归 |
| `python3 scripts/athena.py build` | 同步后构建产物，检查类型和界面文案 |
| `python3 scripts/verify-athena-host.py` | 在临时副本中验证宿主重建和冲突保护 |

**升级 DSH** 时，先在独立副本核对插件接口、类型和宿主补丁，再运行构建、回归及界面验收。当前版本可从固定提交重建。新版本仍需逐一验证兼容性。详见[维护说明](docs/development.md)。

## 数据边界与第三方代码

运行库、用户会话、个人记忆、模型凭据、客户材料和本地演示数据留在开发机。请使用合成数据进行测试。

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 使用 [MIT 许可证](adapters/dsh/LICENSE.upstream)。仓库保留[固定版本](vendor/deepseek-harness-source.json)及 Athena 配套补丁。
- [dsh-meow-memory](https://github.com/Phant0Meow/dsh-meow-memory) 使用 [MIT 许可证](vendor/dsh-meow-memory/LICENSE)。仓库包含供 Athena 使用的源码及[来源记录](vendor/meow-memory-source.json)。

## 延伸阅读

- [长期目标开发任务与接口](docs/plans/2026-11-17-athena-goal-mvp-development-gap.md)
- [助手执行与连接接口](docs/specs/2026-11-17-athena-runtime-contracts.md)
- [模型连接实施计划](docs/plans/2026-11-17-athena-model-connections.md)
- [个人与演示数据隔离](docs/specs/2026-11-17-athena-data-separation-design.md)
