# Athena Android 预览版

0.1.0 · 包名 `cn.athena.mobile.preview` · 最低 Android 8.0（API 26）· 编译与目标 API 35

这是一套原生 Android 界面。首次打开进入空的「今日工作」，没有预置用户或自动导入。可全程在本机使用。仅调试包的「我的 → 隔离联调」能主动连接电脑上的临时示例服务。

## 先走一遍

1. 「工作 → 体验示例工作」，给「莲湖拜访跟进清单」补充日期，生成 v1。返回工作页可看到待处理数字及资料圆点。
2. 阅读 v1，选择「要求修改 → 加一列负责人 → 预览修改」，核对或编辑后提交生成 v2。打开旧版只能回看。新版本可见后清除这一份的未读。
3. 核对 v2，选择「确认此版本」。取消确认不会改变状态。确认后在「文件操作 → 另存资料副本」生成 v3，验收仍固定在 v2。
4. 在「对话」输入「待办」，或输入「整理：核对需求；安排回访」。普通消息只做记录。可将消息转为工作，或从「＋」交办当前草稿。引用一份资料只记录指定版本，不解析附件。
5. 在未结束的工作上设置提醒。未授权系统通知时也可在应用内查看、推迟或结束提醒。点左上角 Athena 球体查看待处理、成果、提醒与动态。

**本机规则的能力范围**　按换行或标点拆分清单，按模板补负责人字段，其他修改可直接编辑正文。示例中的人名都是虚构的。没有远程模型问答、邮件登录、云同步、远程工具执行或系统推送。示例工作只在点选后建立一次，结束后保留为历史。

## 构建

以下命令均从 `mobile/android` 执行。Android Studio 可直接打开本目录。工程使用 Java 11 语言级别、Android SDK Platform 35、Build Tools 36.0.0。已验证 JBR 25、Gradle 9.3.1、Android Gradle Plugin 9.0.1。使用已配置的 `JAVA_HOME` 和 `ANDROID_HOME`。macOS 安装 Android Studio 默认路径时可用下列设置。

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
```

### 标准 Android 构建

```sh
./gradlew :app:assembleDebug :app:lintDebug
```

首次构建会下载构建工具和插件。Wrapper 固定官方发行包的 SHA-256。缓存就绪后支持 `./gradlew --offline :app:assembleDebug :app:lintDebug`。Windows 开发机可用 `gradlew.bat`。输出为 `app/build/outputs/apk/debug/app-debug.apk`。

### 已有 SDK 的离线构建

Python 3.10+ 的直接构建入口调用 aapt2、javac、D8、zipalign 与 apksigner。构建 APK 无需网络、Gradle、Node、DSH 或真实个人配置。默认选择 Build Tools 36.0.0，可用 `ATHENA_BUILD_TOOLS` 选择本机版本。该脚本实测环境为 macOS。

```sh
python3 build.py debug
python3 build.py lint
```

输出为 `app/build/outputs/sdk/debug/app-debug.apk`。独立 Lint 需要 Android SDK Command-line Tools（latest）。两条构建路径的打包和签名格式可以不同。

**预览签名**　要交替使用两种构建路径，请先运行一次 `python3 build.py debug`。它在被忽略的 `.debug/debug.keystore` 创建本项目的调试密钥，Gradle 在该文件存在时复用。缺少该文件时 Gradle 使用标准 Android 调试签名。不同签名不能覆盖安装。不要因签名冲突直接卸载有数据的预览包。调试密钥不用于发布，不提交或外发。

### 安装到指定的测试模拟器

将 `SERIAL` 设为自行创建的测试模拟器序列号。先核对目标，再执行安装。日常使用不依赖 adb。

```sh
adb -s "$SERIAL" emu avd name
adb -s "$SERIAL" install -r app/build/outputs/apk/debug/app-debug.apk
adb -s "$SERIAL" shell am start -n cn.athena.mobile.preview/cn.athena.mobile.MainActivity
```

## 自动化验证

```sh
python3 build.py test
python3 build.py check
python3 build.py device-tests
```

- `test` 需要 Node 24.9+。从仓库 [任务契约](../../contracts/types.ts) 读取状态，用 [WorkStore](../../service/work/store.ts) 与[桌面分组](../../client/state/work/open-sections.ts) 生成预期结果，交给 JVM 对照。随后运行隔离服务的读写与并发测试。其中一项只在本机回环随机端口做 HTTP 往返。
- `check` 运行相同测试并直接构建、校验 APK。不会安装。
- `device-tests` 生成独立的 `cn.athena.mobile.checks` 自测试包。无启动图标，不申请权限。只在测试模拟器使用。`WorkspaceChecks` 使用临时数据库，`JourneyChecks` 每次只初始化自身测试包内的合成数据。测试类不会打进预览包。

```sh
adb -s "$SERIAL" install -r app/build/outputs/sdk/debug/workspace-checks.apk
adb -s "$SERIAL" shell am instrument -w cn.athena.mobile.checks/cn.athena.mobile.WorkspaceChecks
adb -s "$SERIAL" shell am instrument -w cn.athena.mobile.checks/cn.athena.mobile.JourneyChecks
```

核对末尾出现 `WORKSPACE_OK` 和 `JOURNEY_OK`，只看 adb 退出码可能漏掉断言失败。UI 测试触发测试包内的原生控件和自身前台 Activity 的通知查看动作。测试不向通知栏发送消息，不操作系统权限。真实入口、软键盘和文件选择器需另做模拟器或真机复验。

## 连接独立的电脑端示例

在仓库内运行，使用测试模拟器和 Node 24.9+。没有本地服务时，本机对话、工作、资料和提醒照常可用。

```sh
node --experimental-transform-types bridge/host.mjs
```

另开一个终端，在同一台电脑上指定同一个测试模拟器。

```sh
adb -s "$SERIAL" reverse tcp:18792 tcp:18792
```

进入「我的 → 隔离联调 → 读取电脑端示例」。核对「回访安排核对」v1，提交固定的修改意见，核对 v2 负责人后确认，再读取一次。停止电脑端进程后重新读取，只保留上次成功回执和只读缓存。测试结束时在电脑端用 Ctrl+C 关闭进程，并移除本轮映射。

```sh
adb -s "$SERIAL" reverse --remove tcp:18792
```

**联调边界**

- 仅监听 `127.0.0.1:18792`。所有业务记录在独立内存 SQLite 库，示例文件写入新建的临时目录，服务正常关闭时删除。没有接入已安装的 Mac 应用、个人目录、用户文件、账号或模型密钥。
- `GET /v1/sample` 读取当次提交的文件版本。`POST /v1/decisions` 只接受合成空间、工作、执行、修订、版本、操作 ID、接受与否和固定意见。不会发送本机草稿、附件或工作计数。发生冲突或回执不明时重新读取，不自动重试。
- [联调服务](bridge/host.mjs) 复用工作执行、退回、验收与分组。[文件夹具](bridge/fixture-library.mjs) 调用真实 [LibraryStore](../../service/library/store.ts) 创建两个版本并校验字节。v2 内容预先准备，不调用模型。服务装载时只为资料库两个模块的目录移动异常类型提供本地适配，随即注销装载钩子。不会启动 DSH。
- `X-Athena-Lab` 仅用于识别协议，不提供身份认证。不得把该端口暴露到网络，不可用于个人数据。服务重启会创建新的工作和空间，旧决定不可重放。

## 本机数据与交互

| 模块 | 行为 |
| --- | --- |
| [工作库](app/src/main/java/cn/athena/mobile/Workspace.java) | SQLite 事务保存会话、输入草稿、工作表单、修改意见、固定版本、提醒。工作按 ID 计数，已读按交付处理。正式交付和资料副本分开 |
| [版本阅读](app/src/main/java/cn/athena/mobile/LibraryPages.java) | 正文可见才标记本版已读。提交时核对当前任务、修订、交付 ID、已读和状态。UTF-8 文本、Markdown、CSV 等以纯文本处理，单份上限 256 KiB |
| [提醒](app/src/main/java/cn/athena/mobile/ReminderReceiver.java) | 两个系统渠道，锁屏替代通知不带工作名或正文。每次改时或稍后 10 分钟都生成新轮次。支持免打扰开关，后台使用非精确闹钟，启动时补查 |
| [联调客户端](app/src/main/java/cn/athena/mobile/LabClient.java) | 仅在调试包由用户主动发起。固定回环地址、无代理、不跟随重定向。测试回执和业务数据库隔离。进入后台或离开页面后需重新读取才可决定 |

使用应用私有存储，禁止自动备份，并在 Android 12+ 声明排除云备份及设备传输。安装包可调试，请只用测试数据。没有整库导出或恢复功能。卸载或清除应用数据会丢失本机记录。通过系统文件选择器另存的副本由所选目标管理。

## 还需要的生产接口

| 能力 | 接口与验收条件 |
| --- | --- |
| 个人登录 | 邮箱验证、设备会话签发与轮换、撤销、退出。令牌由系统安全存储托管。按服务域、账号、空间和数据集隔离本地数据 |
| 同步与迁入 | 首次快照、增量游标、断点续传、删除标记、已读合并和变更订阅。旧 Mac 数据经用户预览、选择、确认后导入 |
| 交付与决定 | 经鉴权的工作详情、固定版本下载、完整性校验、条件写入、幂等回执及结果查询。离线只读与草稿，不能代替服务端验收 |
| 聊天与运行 | 会话历史、流式回复、可取消请求、模型授权与额度、电脑能力及在线状态。未获授权的个人连接不传给手机 |
| 通知 | 设备令牌、首选设备、按决定轮次去重、撤销和失效落点。验证国内厂商、无 Google 服务、锁屏与后台重启 |

更多测试边界见[首轮验收](../../docs/reviews/2026-12-22-android-preview.md)。
