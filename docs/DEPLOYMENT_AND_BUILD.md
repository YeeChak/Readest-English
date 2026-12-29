# 英语学习版开发、部署与维护

以下命令从仓库根目录开始，使用 Bash，Windows 可用 Git Bash。移动端初始化会生成文件，请使用干净的构建副本。用户操作见[英语学习指南](ENGLISH_LEARNING_EDITION.md)。

## 1. 准备环境

安装 Git、nvm、Node.js 24、Corepack。原生端另需 rustup 和对应平台工具链。Windows 上使用 nvm-windows，先在短路径克隆，启用 Git 长路径支持。已有工作区直接从子模块初始化开始，先检查本地改动。

```bash
git clone --branch main https://github.com/YeeChak/Readest-English.git Readest
cd Readest
git submodule update --init --recursive
# 首次初始化时应用多行选框和翻页预加载修复。已有工作区先检查是否已应用。
git -C packages/foliate-js apply --reverse --check -q ../../patches/foliate-js-reading.patch || \
  git -C packages/foliate-js apply ../../patches/foliate-js-reading.patch
nvm install 24
nvm use 24
corepack enable
corepack pnpm --version
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @readest/readest-app setup-vendors
rustup toolchain install stable --component rustfmt,clippy
rustup show active-toolchain
```

根目录 `packageManager` 锁定 pnpm 11.1.1。若 rustup 没有活动工具链，在当前终端设置 `export RUSTUP_TOOLCHAIN=stable`，自定义安装还需正确设置 `RUSTUP_HOME`、`CARGO_HOME`。使用仓库的 Tauri、foliate-js 等子模块版本。不要用远端最新分支替换固定提交。

每个新终端可先定义下列函数。后文的 `readest_app` 均通过 pnpm 的 workspace 过滤器在应用目录执行。

```bash
readest_app() { corepack pnpm --filter @readest/readest-app "$@"; }
readest_app dev-web
# 停止 Web 服务后再启动桌面端，两者默认使用 3000
readest_app exec tauri info
readest_app exec tauri dev
```

Web 开发入口为 `http://localhost:3000`。`.env.web` 选择 Web 服务端输出，`.env.tauri` 选择原生 WebView 的静态资源。可选的公开配置放在应用目录的 `.env.local`。不要把私钥、个人模型令牌或存储密钥写进 `NEXT_PUBLIC_*`。

本版已移除 Readest 账号、计费、云端分享、行为分析和崩溃上报 SDK。首次启动无需登录或部署身份服务。EPUB、PDF、插图查看、词典和本机复习可直接使用。五个可选模块默认为关，在 **Modules** 分别启用 OPDS、Calibre 自定义列、Readwise、AI X-Ray 或高级排版。升级后检查个人开关，关闭订阅和后台同步模块后确认不再发起定时请求。

## 2. 验证

日常开发在仓库根目录执行 `corepack pnpm test:changed`。也可以在后面加 `HEAD~1`，覆盖上一次提交。静态文件读取、原生回调和动态路径可能超出依赖图的范围，改动这些路径时单独指定对应测试。发布前用 `corepack pnpm test:full` 执行全量单测。只改文档时，推送前仍检查格式、类型和 lint。

桌面和 Android 共用 `build-tauri` 生成的静态目录。构建会校验阅读页、书库、授权回调和脚本是否齐全。Web 的 `/reader/[ids]` 和 DeepL 接口仍由 `build-web` 提供。两个构建共用 `.next`，请依次执行。

```bash
corepack pnpm exec biome lint apps/readest-app/src
corepack pnpm exec biome check apps/readest-app/bench apps/readest-app/src/__tests__/services/{ai-unified,english-learning,local-first-sync,ai-sync-ux,learning-ux,perf-and-motion,tts-custom,feature-registry,open-source-audit,read-frog-interop}
readest_app exec tsc --noEmit
readest_app exec vitest run src/__tests__/
readest_app run build-tauri
export CARGO_NET_GIT_FETCH_WITH_CLI=true
(cd apps/readest-app/src-tauri && cargo fmt --check)
cargo clippy -p Readest --no-deps -- -D warnings
cargo test -p Readest --lib
node apps/readest-app/bench/run-edition-benchmarks.mjs --smoke
node apps/readest-app/bench/run-edition-benchmarks.mjs
cargo test --locked -p Readest --release --lib dict_engine::tests::warm_lookup_latency -- --nocapture
```

完整运行需要本机 Rust 构建环境，第一次编译可能显著长于测量。单独运行示例为 `readest_app exec tsx bench/ai-pipeline.bench.ts`。专用入口输出 JSON 后接 Markdown，不追加旧基准的历史文件。冒烟模式仅跑三个 JS 套件，每项预热一次、采样两次，完整模式采样十次，另运行 Rust 热查词测试。

- p50、p95、均值是每批耗时，按最近秩计算分位数。10 个样本的 p95 即最大值。每秒操作数按批量除以平均秒数。堆差是测量窗口内 V8 的净变化，可因垃圾回收为负。Rust 只报告 10,000 次热查词的实测平均值和换算吞吐。
- 英语套件使用 Alice 原文或约 30,000 词的替代文本，单独测 Map 和使用轻量 DOM 替身的 provider。AI 模拟 5 ms 网络定时器，按上游调用数估算等单价节省，实际延迟另计。优先级测量只计交互请求，另有一个占用中的后台任务和 40 个排队任务。
- 同步套件使用内存后端和 Node 下的内存 outbox，不测真实网络或浏览器磁盘延迟。加解密包含口令派生。性能比较应在同一设备、电源模式和空闲负载下重复，CI 只检查执行和数据不变量。

### 联动与设备验收

- Readest 与 Read Frog 本地学习版均使用 `ts-fsrs@6.0.1` 的 FSRS-7 模型。用相同时间戳和评分序列比较到期时间、短期与长期稳定性、S90。升级前导出两端备份。完整旧日志可重放，缺少的评分无法从现有卡片推回。
- 在 **集成 → Read Frog** 配对 WebDAV、S3（同一目录和前缀）或自托管 `POST /sync`。分别在阅读器和扩展端新增、修改并评分，交替同步两轮检查去重。该通道的事件和快照使用明文 JSON，独立于第 6 节的实体加密。联动配置默认省略密码。检查 AI Coach 的解释与纠错路由 `chat_rag`，再解压词汇导出的 Obsidian Markdown，确认 YAML 能解析。
- 在 Read Frog 仓库根运行 `corepack pnpm exec vitest run src/study/__tests__` 和 `node --test study/core.node-test.mjs`。各仓库通过 Corepack 选取自己的 pnpm 版本。
- 在朗读设置添加自定义 TTS。可用 OpenAI 兼容服务、Azure 区域或端点、ElevenLabs、Fish Audio，以及自行启动的 Kokoro 或 Piper HTTP。配置音色、模型、请求头和预取量，用含 `&` 和尖括号的句子试音，检查暂停、跳转、重启续读。自定义服务凭据需在各设备单独填写。统一 AI 的本地模式不替代 TTS 的网络设置。
- 用触控笔设备打开带文字层的 EPUB，在 **Word Lens** 开启 **Stylus-Only Selection**，在阅读控制选择 **Page Curl** 并打开动画。核对手指滑动、S Pen 轻点与拖选、页边和页脚翻页，以及系统取消笔输入后恢复手指操作。另测 PDF 缩放与 EPUB 插图放大。电子墨水和滚动布局单独验收，不要求卷页动画。

## 3. 桌面打包

以下示例关闭 updater 签名产物生成，适合本地验收。公开分发前另配自己的更新地址、签名与验证公钥，并处理平台签名。项目 `beforeBuildCommand` 会执行前端构建。

### Windows x64 与 ARM64

安装 VS 2022 或更新版本的 Desktop development with C++、Windows SDK、WebView2。交叉编译还需 MSVC ARM64 工具、C++ Clang Compiler for Windows 和可从 PATH 调用的 clang。Windows 可在克隆前执行 `git config --global core.longpaths true`。在 Git Bash 中执行以下命令，先生成 NSIS，再以便携模式重新编译。

```bash
rustup target add x86_64-pc-windows-msvc aarch64-pc-windows-msvc
for target in x86_64-pc-windows-msvc aarch64-pc-windows-msvc
do
  readest_app exec tauri build --target "$target" --bundles nsis --config '{"bundle":{"createUpdaterArtifacts":false}}'
  NEXT_PUBLIC_PORTABLE_APP=true readest_app exec tauri build --target "$target" --no-bundle
  cp "target/$target/release/readest.exe" "Readest-$target-portable.exe"
done
```

安装包在 `target/<target>/release/bundle/nsis/`。便携文件在仓库根目录。请在对应架构上检查启动、导入 EPUB、退出重开和本机数据位置。

### macOS Universal DMG

在 macOS 安装完整 Xcode 和命令行工具，首次打开 Xcode 完成组件安装。

```bash
rustup target add x86_64-apple-darwin aarch64-apple-darwin
readest_app exec tauri build --target universal-apple-darwin --bundles dmg --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

产物在 `target/universal-apple-darwin/release/bundle/dmg/`。Developer ID、公证和 iCloud 描述文件需与自己的标识符匹配。

### Ubuntu 24.04 x64 AppImage

```bash
sudo apt-get update
sudo apt-get install -y pkg-config libasound2-dev libclang-dev g++ libfontconfig-dev libglib2.0-dev libgtk-3-dev libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev libsoup-3.0-dev patchelf xdg-utils
rustup target add x86_64-unknown-linux-gnu
APPIMAGE_EXTRACT_AND_RUN=1 readest_app exec tauri build --target x86_64-unknown-linux-gnu --bundles appimage --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

输出在 `target/x86_64-unknown-linux-gnu/release/bundle/appimage/`。这里和专用 CI 直接调用 npm CLI，选用 WebKitGTK / wry。上游 `pnpm tauri build` 的 Linux 包装脚本使用 CEF 和独立锁文件，维护该渠道时参考[上游发布流程](https://github.com/readest/readest/blob/v0.12.26/.github/workflows/release.yml)。

## 4. 移动端

### Android ARM64 APK

Windows 已有本地签名环境时，日常验证可用 `./scripts/build-android-fast.ps1 -OutputDirectory target/reader-qa-local`，把测试包与 `target/android-release` 分开。改动前端后必须重新嵌入 Rust 库。只有前端和 Rust 均未改动时才使用 `-SkipRust`。公开发布用 `-Profile release`。切换版本后，核对 `apps/readest-app/src-tauri/gen/android/app/tauri.properties` 的版本名与应用版本一致、版本码高于上一版。签名后用 `aapt2 dump badging` 复核安装包中的实际版本。

默认的 `android-fast` 配置只为应用生成 APK 需要的 `libreadestlib.so`。同目录里旧的 `.a` 和 `.rlib` 文件不会随这条命令更新。如需这些库，请用常规 Cargo 构建。发布配置仍按清单生成全部库。

安装 JDK 17、Android SDK Command-line Tools，设置 `JAVA_HOME`、`ANDROID_HOME` 并将 `sdkmanager` 加入 PATH。接受 SDK 协议。在全新构建副本中生成缺失的 Gradle 文件，保留仓库定制的 Manifest、Kotlin 和签名配置。

```bash
sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-36" "ndk;28.2.13676358"
export NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
rustup target add aarch64-linux-android
(
  set -e
  cd apps/readest-app
  overlay=$(mktemp -d)
  mv src-tauri/gen/android "$overlay/android"
  corepack pnpm exec tauri android init --ci
  corepack pnpm exec tauri icon ../../data/icons/readest-book.png
  cp -R "$overlay/android/." src-tauri/gen/android/
  corepack pnpm exec tauri android build -t aarch64 --apk
)
```

已有 Gradle wrapper 的工作区只需 `readest_app exec tauri android build -t aarch64 --apk`。在 `apps/readest-app/src-tauri/gen/android/app/build/outputs/apk/` 下查找 release APK。没有签名配置时按未签名包处理。签名构建前在 `apps/readest-app/src-tauri/gen/android/keystore.properties` 私下填写 `keyAlias`、`password` 和指向密钥库绝对路径的 `storeFile`。不要提交凭据。开发调试可用 `readest_app exec tauri android dev`。

> **Windows 本地快速构建 Android ARM64 APK（推荐脚本）**：
> 仓库已提供 [`scripts/build-android-fast.ps1`](../scripts/build-android-fast.ps1)，使用 Cargo `[profile.android-fast]`（`codegen-units = 16` + `incremental = true`）并自动完成前端构建、Rust 增量编译、绕过 Windows symlink 复制 `.so`、Gradle 打包（仅在 `android-fast` 下跳过 `:app:lintVitalArm64Release` 及其依赖的插件分析）、`zipalign`、`apksigner` 与可选 `adb install -r`：
> ```powershell
> # 设置 ANDROID_HOME。签名文件用 $env:USERPROFILE\.android\readest-local.jks，别名 readest。
> # 用本地环境变量 READEST_KEYSTORE_PASSWORD 提供自己的签名口令。只连接一台设备时可省略 -Device 参数。
> # 日常增量构建并安装到已连接设备。清空 Cargo 中间产物后需重新编译依赖。
> .\scripts\build-android-fast.ps1 -Install -Device $env:ANDROID_SERIAL
>
> # 仅修改 Android Kotlin 代码的极速重装（约 5–45 秒）
> .\scripts\build-android-fast.ps1 -SkipFrontend -SkipRust -Install -Device $env:ANDROID_SERIAL
>
> # 公开分发最小体积 Release 构建（codegen-units = 1）
> .\scripts\build-android-fast.ps1 -Profile release
> ```
> 若手动分步执行：前端变更会通过 `tauri-codegen` 内嵌进 `libreadestlib.so`，需按序执行 `build-tauri` → `tauri android build --apk -t aarch64`（忽略末尾 symlink 报错）→ 复制 `.so` 至 `jniLibs/arm64-v8a/` → `gradlew.bat assembleArm64Release -x rustBuildArm64Release` → `zipalign` + `apksigner`。
>
> *Android 14/15 OAuth 说明*：`tauri-plugin-native-bridge` 内置了 `OAuthLoopbackService`（`foregroundServiceType="shortService"`），仅在 Chrome Custom Tab OAuth 授权期间短暂保持前台状态，防止系统 `APP_BACKGROUND` 防火墙拦截 `127.0.0.1` 回环回调。

### iOS

使用 macOS、Xcode、CocoaPods 和可用的模拟器。若只有仓库跟踪的部分工程文件，在干净副本中先生成工程，再回填定制内容。

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
(
  set -e
  cd apps/readest-app
  overlay=$(mktemp -d)
  mv src-tauri/gen/apple "$overlay/apple"
  corepack pnpm exec tauri ios init
  corepack pnpm exec tauri icon ../../data/icons/readest-book.png
  cp -R "$overlay/apple/." src-tauri/gen/apple/
)
readest_app exec tauri ios dev
# 在 Xcode 配好 Team、应用和 Widget 标识符、权限与描述文件后
readest_app exec tauri ios build --target aarch64
```

设备包检查 `apps/readest-app/src-tauri/gen/apple/build/arm64/`。自定义应用标识符时同步检查 App Groups。专用工作流未包含 iOS 签名和上传。

## 5. Web 和 Docker

本地只检查在线页面和接口时用 `readest_app build-web`。需要离线 PWA 时，给同一命令加 `--webpack`。默认的 Turbopack 构建也能打开 `/offline`，但不会生成接管离线请求的 Service Worker。Dockerfile 已选择 webpack。

```bash
readest_app build-web --webpack
readest_app start-web
# 或在仓库根目录使用现有多阶段 Dockerfile
docker build -t readest-english:local .
docker run --rm -p 127.0.0.1:3000:3000 readest-english:local
```

用浏览器访问本地服务，确认 `/sw.js` 返回 JavaScript，Service Worker 已接管当前页面。联网打开书库和一本书，再断网刷新阅读页。构建时部分较大的 Wasm 文件不会预缓存，若阅读需要这些资源，还应检查首次使用后的离线行为。切换到原生构建时，先结束 Web 测试并确认 `public` 中没有本次生成的 `sw.js` 和 `swe-worker-*.js`，避免它们被复制进原生包。

两种服务分开运行。`build-web` 默认生成 Next.js 服务端构建，Docker 使用 standalone。原生静态导出在 `apps/readest-app/out`，不能代替依赖服务端路由的 Web 部署。对外访问时配置 HTTPS 反向代理、上传大小和超时。固定站点域名以保留浏览器存储来源。重建容器前确认浏览器内未同步的数据已有备份。用两台设备实际测试导入、刷新、离线重开与同步。

## 6. 自管存储

在设置的集成面板选择一个后端。先建独立测试目录，两端设置相同根路径，例如 `/reading`。客户端再创建 `Readest/`。选择 **Send and receive**，需要书籍正文时开启 **Upload Book Files**。先用 **Sync now** 验证单本书，再启用全量同步。只发送或只接收适用于单向迁移，迁移前核对方向。

|WebDAV 服务|服务器 URL 示例与凭据|
|---|---|
|Nextcloud|`https://cloud.example/remote.php/dav/files/USER/`，复制文件设置中的 DAV 地址并使用应用密码|
|AList|`https://files.example/dav/`，开启账户 WebDAV 权限，确认挂载可写|
|坚果云 Jianguoyun|`https://dav.jianguoyun.com/dav/`，使用账户邮箱和第三方应用密码|
|Caddy|例如 `https://dav.example/`，反代启用认证的 DAV 服务，或安装 WebDAV 模块。普通静态文件服务无法处理 DAV 写入|

确认服务器和反代放行 PROPFIND、MKCOL、HEAD、GET、PUT、DELETE，保留 ETag 与条件头。若跨域从 Web 访问，限制允许的站点来源，允许 OPTIONS 预检、Authorization、Depth、If-Match、If-None-Match 和 Content-Type，暴露 ETag。401 优先检查应用密码，403 检查目录权限，持续 412 检查并发写入和代理是否改写 ETag。

|S3 服务|Endpoint 示例|Region|
|---|---|---|
|Cloudflare R2|`https://ACCOUNT_ID.r2.cloudflarestorage.com`|`auto`|
|MinIO|`https://objects.example`，使用对象 API 端口|与实例匹配，如 `us-east-1`|
|AWS S3|`https://s3.eu-west-1.amazonaws.com`|对应桶区域，如 `eu-west-1`|
|Backblaze B2|`https://s3.us-west-004.backblazeb2.com`|使用桶详情中的区域|

单独填写桶名、Access Key ID、Secret Access Key 和根路径。客户端使用路径式寻址与 SigV4，请勿在 Endpoint 重复加入桶名。只给专用桶或前缀授予所需的列举、读写和删除权限。浏览器跨域还需允许签名请求头 `x-amz-*`，暴露 ETag。签名失败先检查时间、区域和代理对路径的编码。

在 **Local-first sync** 选择词汇、设置、AI、书架和词典。词典二进制默认关闭，启用前检查授权及单文件上限。在 **End-to-End Encryption** 开启 **AES-256-GCM**，设置独立长口令并安全备份，其他设备用相同口令解锁。使用 PBKDF2-SHA256 派生密钥，解密验证绑定文件路径。先在第二台设备验证，再迁移主要数据。口令丢失后应保留仍能读取的本机副本。加密仅保护词汇、AI 配置与同步的设置，历史明文版本、书籍、笔记、书架、词典文件和清单仍需自行保护。

## 7. AI 提供商

在 **AI → Provider Profiles** 新增并启用档案（编辑页为独立子页面）。填写服务地址与凭据后，可先点击 **`探测模型`** 自动拉取服务端可用模型列表，再测试连接并保存。

|类型|Base URL|检查项|
|---|---|---|
|OpenAI-compatible|`https://api.openai.com/v1` 或兼容网关|支持 `/v1/chat/completions` 流式返回与 `/v1/models` 探测，填写 API Key|
|OpenAI Responses（API Key / ChatGPT OAuth）|`https://api.openai.com/v1`|原生 `/v1/responses`；选择 **ChatGPT / Codex (OAuth)** 预设即可通过官方「Sign in with ChatGPT」（PKCE + `dynamic_agent_client` + `chatgpt.tokens.use.direct`）使用个人订阅额度，令牌严格绑定官方域名且支持自动静默刷新|
|Anthropic|`https://api.anthropic.com`|原生 `/v1/messages` 与 `/v1/models`，使用 Anthropic 密钥|
|Gemini|`https://generativelanguage.googleapis.com`|只填模型 ID，适配器构造 `v1beta` 请求并在探测时自动过滤 `generateContent` 模型|
|Ollama|`http://127.0.0.1:11434`|运行 `ollama serve`，另一个终端执行 `ollama pull qwen2.5:7b`，通过 `/api/tags` 探测模型|

1. **思考深度（Thinking Depth）**：所有 5 类提供商及 6 类任务路由均支持 `default / off / minimal / low / medium / high` 6 档配置（弹窗内也可即时调节）。适配器自动映射到各家协议（OpenAI Responses `reasoning.effort`、OpenAI 兼容按域名适配 OpenRouter / DeepSeek / DashScope / SiliconFlow / Volcengine、Gemini 2.5 `thinkingBudget` 与 Gemini 3 `thinkingLevel`、Anthropic `budget_tokens`、Ollama `think`），遇 400/422 参数不兼容时自动单次降级重试，并脱敏透出服务端具体报错原因。
2. 根据网关要求补自定义 headers。检查温度、`top_p`、`max_tokens` 是否被模型支持（OpenAI 推理模型与 ChatGPT OAuth 会自动跳过不兼容的采样参数与输出上限）。模板可以使用 `{{text}}`、`{{context}}`、`{{targetLang}}`。结构化任务保留原有 JSON 字段约定。
3. 在 **Model Routing** 分别选择查词、选文翻译、双语、语法和问答模型，按顺序加入允许接收同一段文本的备用服务。先以非敏感段落测试，确认预算后再启用章节预翻译。
4. 仅本机使用时启用 **Local-Only Privacy Mode**，选择 Ollama 或标记 Local only 的兼容服务，使用回环或受支持的私网 IP。手机上的 localhost 指向手机自身。浏览器还需检查 CORS 和 HTTPS 混合内容限制。不要直接公开模型监听端口。
5. **Remember API Keys Locally** 控制本机持久化。关闭本地记忆时会剔除 API Key 与 OAuth Token；公开同步导出始终剔除 `oauth` 凭据。只有允许记忆且启用同步加密时才会导出 API 密钥和自定义头。不要把秘密写进模板或 URL。

## 8. CI、许可与上游维护

发布修改版前，将完整源码放在用户可以获取的位置。静态构建前设置 `NEXT_PUBLIC_SOURCE_URL` 指向对应源码标签，例如 `https://github.com/YeeChak/Readest-English/tree/v0.12.28`。Docker 构建时传入 `--build-arg NEXT_PUBLIC_SOURCE_URL="$SOURCE_URL"`。未设置时，「关于」页默认打开 Readest English 仓库。打包后修改环境变量不会改变已嵌入的链接。

[专用工作流](../.github/workflows/english-edition-ci.yml) 对 PR、main 和功能分支执行质量检查、双平台 Rust 验证与 Web 构建。手动触发或推送 `v*` 标签还会构建桌面和 Android，并上传 Actions artifacts。没有发布 Release、自动签名或部署到公网。

遵循仓库 [GNU AGPL-3.0](../LICENSE) 第 4–6、13 节。保留版权、许可与免责说明，显著注明修改及日期。分发二进制时按第 6 节提供相应源代码，包括必要的构建脚本与依赖版本。通过网络提供修改版交互服务时，在界面显著位置向所有远程用户免费提供该部署版本的相应源码获取入口。源码包应能定位确切提交和子模块，不含生产凭据。另核对词典、书籍、字体和模型的授权。

建议在独立、干净的维护分支评估上游变化。首次配置 `upstream` 时执行第一行，已有同名远端先检查地址。

```bash
git remote add upstream https://github.com/readest/readest.git
git fetch upstream --tags
git status --short
git log --oneline HEAD..upstream/main
git diff --stat HEAD...upstream/main
git submodule status
```

确认工作区干净后，在维护分支通过 `git merge --no-commit --no-ff upstream/main` 进行审阅。先核对锁文件和子模块指针，再处理词典接口、AI 模板、同步格式、应用脚本和 Tauri 配置。避免用旧版整体覆盖上游工作流。解决冲突后重新初始化固定子模块、冻结安装依赖、运行第 2 节检查，并在两台测试设备验证旧档案读取、并发编辑和加密往返。审阅通过后再按仓库流程提交和发起 PR。
