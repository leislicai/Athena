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

## 数据目录

Web 示例通过 `scripts/init-web-profile.py` 在 runtime/dev/dsh-home/profiles/athena 创建 Cordis 配置和本地包链接，工作目录为 runtime/dev/workspace。启动前将 DSH_HOME 设为 runtime/dev/dsh-home。已有 macOS 开发启动器可以沿用原有独立数据目录。启动不同实例时避免共用同一个运行库。专用演示数据、历史迁移脚本和本地安装包不随仓库发布。分享日志前清除访问链接、模型凭据及个人内容。
