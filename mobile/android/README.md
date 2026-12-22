# Athena Android 个人版 0.2.0

[Mac 功能对照与验收](../../docs/reviews/2026-12-22-android-personal.md) · [个人版装配配置](personal.gradle) · [模型清单与哈希](prepare.py) · [第三方许可](app/src/main/assets/licenses/NOTICE.txt)

原生 Android 应用，包名 `cn.athena.mobile.preview`，版本号 2，最低 Android 8.0（API 26），目标 API 35，仅支持 `arm64-v8a`。初次使用直接进入主聊。从 0.1.0 升级会保留已有对话、工作、版本和草稿，继续上次会话。点选「体验示例工作」才会创建一个虚构样例。

## 上手

1. 在主聊或新建旁聊点麦克风，授权后说“帮我整理本周的工作计划，明天下午三点开会”。点「完成」后检查草稿，再点发送。也可以点「＋ → 导入录音」选择 120 秒内的 WAV、MP3 或 M4A，支持情况取决于系统解码器。识别不使用外部语音服务。
2. 在输入框下方切换模型。默认在本机用 Qwen3 生成回复，第一次需解包。要连接个人模型，在「我的 → 模型与连接」填写 HTTPS 基础地址、模型 ID 和密钥。可先保存、再手动检查连接。在线请求前会显示目标、请求次数和将发送的文字，可能产生费用。
3. 点问题下的「转为工作」，或从「＋ → 交办一项工作」带入草稿和引用。选「先制定计划」后核对并确认，再看交付 v1。可用麦克风、导入录音或键盘补充修改要求。核对转写后生成并验收 v2。明确要求在结尾增加清单时会保留原稿，勾选进度单独保存在本机。可以从原工作回读 v1。只有看过当前版的正文才能确认。
4. 「资料」里可以导入文件、核对指定版本、边读边问和导出。回复可「编辑后复制」或存入资料。旁聊可先起草摘要，自行核对后将摘要和至多 8 份指定版本发到主聊。
5. 输入“30 秒后提醒我打卡”后核对并保存。也可说“每天 18 点整理今天的工作，生成日报发到主聊，附 Markdown 文件”。定时汇总从手机工作记录重新生成。可用「每天 18 点汇总《巡店记录》」指定目标或工作，或用「每天 18 点摘录《巡店记录.md》，仅记录」指定资料。遇到同名对象先选择。资料摘录始终绑定所选版本，只取正文前 1200 字。长按麦克风选择语言，左上角球体打开快捷面板，右上角「我的」管理个人记忆、连接、实验室、长期目标、定时任务、免打扰和外观。

## 安装包选择

| 构建参数 | 内置模型 | APK 约占 | 首次解包增加 | 建议预留可用空间 |
| --- | --- | ---: | ---: | ---: |
| `balanced`（默认） | Qwen3 1.7B Q5_K_M | 1.53 GB | 1.26 GB | 4 GB 以上 |
| `lite` | Qwen3 0.6B Q8_0 | 908 MB | 640 MB | 2.5 GB 以上 |

两版使用相同应用标识和签名，二选一。换版时「我的 → 模型与连接 → 清理解包副本」可回收两种模型的解包文件。不会删除安装包内资源、设置、聊天或资料。两版都有约 241 MB 的同一套 SenseVoiceSmall INT8、词表和 Silero VAD。模型运行消耗内存和电量，CPU 速度因手机而异。轻量版适合短问答，复杂写作建议优先选 1.7B。两版生成的事实、日程、计算和承诺均需人工核对。

`personal` 继承 release，禁用调试、备份和明文网络。内部覆盖安装使用工程本地调试密钥，不能用作商店发行签名。换机自行生成的密钥与已有包不同。遇到签名冲突请先确认应用来源和需要保留的资料。清除应用数据或卸载会丢失本机内容。账号登录、自动同步、远程推送和电脑工具调用未开通。个人版不显示调试联调入口。

## 构建

在 `mobile/android` 下执行。需要 Python 3.11+。已验证 Apple Silicon macOS、Python 3.13.3、Android Studio JBR 25、SDK Platform 35、Build Tools 36.0.0、Gradle 9.3.1、AGP 9.0.1。Java 源码级别 11。新环境需准备 Xcode 命令行工具、curl、tar、unzip。初次下载和本地编译需要数 GB 空间，建议预留 20 GB。Gradle 插件和体积较大的第三方依赖都留在 Git 之外。

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
python3 -B prepare.py --download --model balanced
python3 -B build.py personal --online --model balanced
python3 -B verify_apk.py app/build/outputs/apk/personal/app-personal.apk --model balanced
```

- `prepare.py` 默认只用本机缓存。加 `--download` 才下载固定版本的依赖，按 SHA-256 校验。Darwin 缺工具时把 Android NDK r28c 和 CMake 3.31.5 准备到工程 `.tooling/personal`，也可设置 `ANDROID_NDK_HOME` 和带 `bin/cmake`、`bin/ninja` 的 `ATHENA_CMAKE_HOME`。不会向手机推送文件或修改 Android Studio 默认 SDK。
- [JNI](native/inference.cpp) 基于 llama.cpp b6760，CPU 推理，4096 token 上下文。主包使用 Qwen 官方 1.7B Q8_0 权重，经 `llama-quantize --allow-requantize` 转为 Q5_K_M。会同时检查来源和量化输出。其他平台如不能生成相同哈希，先选 `lite` 验证或核对工具链，不要跳过校验。
- `build.py` 首次在 `.debug/debug.keystore` 创建本地内部测试签名。`--online` 仅供 Gradle 获取缺失依赖。两种模型切换时该脚本会清理目标模块的构建产物，避免增量 ZIP 残留上一组权重占用。需要保留先构建的 APK 时先另存。Android Studio 可在准备依赖后直接打开工程。
- `verify_apk.py` 读取最终签名包，检查版本、权限、测试入口、明文网络、v2 签名、ZIP 和两套 arm64 原生库的 16 KiB 对齐，逐项核对模型和许可。可加 `--upgrade-from 旧版.apk` 验证安装身份。

已有缓存后构建轻量版只需以下命令。第一次准备轻量模型需为第一条命令加 `--download`。

```sh
python3 -B prepare.py --model lite
python3 -B build.py personal --model lite
python3 -B verify_apk.py app/build/outputs/apk/personal/app-personal.apk --model lite
```

## 测试与验收

桌面规则测试需要 Node 24.9+。运行 `--office` 交叉读取时，Python 环境需有 python-docx、openpyxl、python-pptx。测试在独立临时库里用真实 [WorkStore](../../service/work/store.ts) 和 [LibraryStore](../../service/library/store.ts) 核对状态、验收条件与版本，使用一个仅监听本机的随机回环端口。

```sh
python3 -B build.py test --office
python3 -B prepare.py --fixture
python3 -B build.py check --office
```

`--fixture` 只为独立自测包准备多语言合成 PCM、修订语音、双声道 MP3 与 M4A，使用 macOS 的 say（Tingting、Sinji、Samantha、Kyoko、Yuna）及 ffmpeg。`check` 会重跑桌面测试、构建个人包和自测包，并运行 Android Lint。`--model lite` 需要在准备和构建时同时选用。构建过程不会连接设备。也可单独运行 `python3 -B build.py device-tests` 或 `python3 -B build.py lint`。

将 `SERIAL` 设为确认过的专用测试模拟器。自测包 `cn.athena.mobile.checks` 使用独立的 UID、测试数据、文件提供者和内部 Activity，测试代码只重建自测库。它不会请求麦克风和通知权限，不应交付给用户。

```sh
adb -s "$SERIAL" emu avd name
adb -s "$SERIAL" install -r app/build/outputs/apk/personal/app-personal.apk
adb -s "$SERIAL" shell am start -n cn.athena.mobile.preview/cn.athena.mobile.MainActivity
adb -s "$SERIAL" install -r checks/build/outputs/apk/debug/checks-debug.apk
for suite in WorkspaceChecks JourneyChecks PersonalChecks VoiceChecks EngineChecks InteractionChecks
do
  adb -s "$SERIAL" shell am instrument -w "cn.athena.mobile.checks/cn.athena.mobile.$suite"
done
```

逐组核对输出 `WORKSPACE_OK`、`JOURNEY_OK`、`PERSONAL_OK`、`VOICE_OK`、`ENGINE_OK`、`INTERACTION_OK`。adb 退出码无法反映所有断言。`VoiceChecks` 将合成 PCM 接入录音控件的采集循环，检查完成、取消、倒计时、焦点与草稿。它不打开 AudioRecord 或模拟授权，无法验证手机硬件。模型日志包含合成问题和实际输出，需要人工抽查内容。系统文件选择器、软键盘、真实内存压力、用户授权和厂商后台行为还需要单独验收。

## 运行与数据边界

| 模块 | 实现及边界 |
| --- | --- |
| [语音](app/src/main/java/cn/athena/mobile/VoiceInput.java) | 前台 AudioRecord，16 kHz 单声道，最长 120 秒。支持自动、普通话、粤语、英语、日语和韩语。取消或离开不保留录音，编辑冲突先询问，转写不自动发送 |
| [对话](app/src/main/java/cn/athena/mobile/Assistant.java) | 主聊与旁聊独立，显式记忆按开关带入。只在明确配置后用 HTTPS 文本请求，可选 OpenAI Chat Completions、DeepSeek 兼容接口和 Anthropic Messages。自行保管服务商密钥，应用用 Android Keystore 加密保存。不支持远程工具调用 |
| [工作](app/src/main/java/cn/athena/mobile/Personal.java) | SQLite 升级 v2 → v3，分别记录状态、版本、修订、阅读和验收。中断后保留已写入片段，按原要求重新开始。有限的写作规则会阻止重复计划并标出部分来源不明的人名、项目和日期，未覆盖全部事实 |
| [资料](app/src/main/java/cn/athena/mobile/PortableFiles.java) | UTF-8 文本、Markdown、CSV、TSV 最高 256 KiB。PDF、图片、Office 原件最高 50 MiB。XLSX 预览至 16 MiB。DOCX、PPTX 提取文字，DOC、PPT、XLS 仅保留原件。PDF 文字提取需 API 35+，至多前 40 页。图片没有 OCR。文件夹授权只读当前层 |
| [定时](app/src/main/java/cn/athena/mobile/Schedules.java) | 设备时区，非精确 AlarmManager，前台复查。工作日按周一到周五。到点可发送提醒原文、工作汇总或指定版本资料摘录及 Markdown 附件，支持仅记录或异常时发送。摘要范围和资料版本由本机 ID 锁定，不自动执行模型请求。后台投递受省电策略和权限影响 |
| [实验室](app/src/main/java/cn/athena/mobile/ModelPages.java) | 三种模式、旁聊对照、两名助手分析后汇总。为控制手机内存，本机依次推理，在线分别请求并汇总。额外请求可能产生费用 |

## 仅调试包可用的电脑端联调

请用 `python3 -B build.py debug` 单独构建调试包，在测试模拟器中与 Node 24.9+ 联调。没有本地服务时，本机对话、工作、资料和提醒照常可用。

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

## 还需要的生产接口

| 能力 | 接口与验收条件 |
| --- | --- |
| 个人登录 | 邮箱验证、设备会话签发与轮换、撤销、退出。令牌由系统安全存储托管。按服务域、账号、空间和数据集隔离本地数据 |
| 同步与迁入 | 首次快照、增量游标、断点续传、删除标记、已读合并和变更订阅。旧 Mac 数据经用户预览、选择、确认后导入 |
| 交付与决定 | 经鉴权的工作详情、固定版本下载、完整性校验、条件写入、幂等回执及结果查询。离线只读与草稿，不能代替服务端验收 |
| 聊天与运行 | 会话历史、流式回复、可取消请求、模型授权与额度、电脑能力及在线状态。未获授权的个人连接不传给手机 |
| 通知 | 设备令牌、首选设备、按决定轮次去重、撤销和失效落点。验证国内厂商、无 Google 服务、锁屏与后台重启 |

[个人版验收](../../docs/reviews/2026-12-22-android-personal.md) · [0.1.0 首轮验收与联调存档](../../docs/reviews/2026-12-22-android-preview.md)
