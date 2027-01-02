# 宿主适配指南

本文是 `dsh-any-background` 宿主适配的长期维护参考，记录当前版本范围、插件依赖的宿主契约、调用链、跨版本差异、适配方式和验证边界。它取代按日期追加的兼容核查流水；后续只更新本指南及对应版本 adapter，不再新建日期式 `compat-review` 文档。

## 当前基准

当前最低准入版本为 `0.2.2-alpha.2`。manifest 登记的精确构建如下：

| 宿主版本线 | 精确登记构建 | Adapter | 核查概况 |
|---|---|---|---|
| `0.2.2` | `0.2.2-alpha.2`、`0.2.2-alpha.3`、`0.2.2-rc.1` 至 `0.2.2-rc.5` | `v0-2-2` | 版本线源码核查；`rc.1`、`rc.5` 有隔离 web 宿主运行记录 |
| `0.2.3` | `0.2.3-alpha.1` 至 `0.2.3-alpha.4` | `v0-2-3` | 源码与浏览器 CSS 核查；`alpha.4` 有隔离完整 web 宿主运行记录 |
| `0.3.0` | `0.3.0-alpha.1`、`0.3.0-rc.1`、`0.3.0-rc.2` | `v0-3-0` | 固定源码核查与浏览器 fixture；RC2 有隔离安装版和源码版 Web 实测 |
| `0.4.0` | `0.4.0-alpha.1` | `v0-4-0` | 固定源码与浏览器 fixture；隔离完整 Web 宿主实测 |
| `0.4.1` | `0.4.1-alpha.2` | `v0-4-1` | 固定源码与浏览器 fixture；隔离完整 Web 宿主实测 |

支持 `0.2.2-alpha.2` 至 `0.3.0` 正式版、`0.4.0-alpha.1` 至 `0.4.0` 正式版，以及 `0.4.1-alpha.1` 至 `0.4.1` 正式版。各版本线的后续 alpha、RC 与其他同线构建由 `line` 路由共用该线 adapter；这不表示每个构建都单独跑过完整宿主测试。`0.3.1` 线与 `0.4.2` 起的版本由宿主和市场的范围检查拦截。范围内未识别的版本线使用 `unknown` adapter。

## 入口与调用链

Node 侧入口为 `src/index.ts`，浏览器侧入口为 `src/client/index.tsx`。`package.json` 导出构建产物 `lib/index.js` 与 `lib/client.js`，由 `cordis.patch.yml` 接入 profile。客户端依赖宿主提供的 module loader、React 与 DSH client packages，不在插件 bundle 内另打 React。

Node 侧从运行 profile 的 `ctx.get('profileContext')?.installAnchor` 读取 DSH 清单，也支持 launcher 布局。锚点必须指向名为 `@deepseek-ai/dsh` 的包；自定义组合的版本或 home 目录名不能证明宿主版本。版本缺失或不可解析时返回 `unknown`。`read` RPC 返回宿主版本；浏览器客户端调用 `adoptHostInfo()`，重新计算 channel，并在 verdict 变化时重建静态样式表。

```text
profile install anchor
  -> src/host-compat/detect.ts
  -> src/host-compat/channel.ts
  -> read RPC response.host
  -> src/client/rpc.ts: adoptHostInfo()
  -> src/client/host-compat/release.ts
  -> versions/registry.ts -> release adapter
  -> capabilities.ts / styles.ts / UI consumers
```

版本探测是异步的，因此第一张客户端样式表使用 `unknown` adapter；`read` 返回后再替换。下游只询问能力，例如菜单磨砂由哪层承载、侧栏引导页归谁、哪些 header slots 存在、面板模糊目标是什么。版本字符串比较留在 classifier 与版本目录中。

## 服务与端点

插件在 effect scope 中注入 `connection` 和 `webServer`。所有 HTTP 路由注册在插件自己的 WebServer 命名空间，不使用共享 `/api` transport。

| 路由 | 用途 | WebServer auth |
|---|---|---|
| `/dsh-any-background` | JSON RPC channel，具体 endpoint 附加在路径后 | `required` |
| `/dsh-any-background/video`、`/wallpaper`、`/rotation/file`、`/font` | 同源媒体与轮换文件读取 | `anonymous`，供浏览器媒体元素直接加载 |
| `/dsh-any-background/profile-asset` | 命名配置的内容寻址背景资产读取，供主题导出 | `anonymous`，只接受已登记的安全文件名 |
| `/dsh-any-background/video/upload`、`/wallpaper/upload`、`/font/upload` | 原始字节上传 | `required` |

RPC 请求路径例如 `/dsh-any-background/dshAnyBackground/read`；JSON envelope 的 `method` 必须与 URL 尾段相同。RPC 只承载 JSON 与配置，大型媒体数据走独立上传路由。

### 鉴权接口迁移

DSH `0.2.3-alpha.4` 不再提供 `connection.requestRejection`。因此 RPC 和上传路由声明 `auth: 'required'`，由 WebServer 执行 Host/Origin 与认证 peer 检查；媒体路由保持 `auth: 'anonymous'`，使普通 `<img>`、`<video>` 和字体请求可用。

兼容围栏仅在旧 `requestRejection` 方法存在时调用它。若 WebServer 尚未提供 admitted peer，可使用 `connection.admit`；若 peer 已传入 handler，则不重复认证。DSH `0.3.0` 中 `admit` 属于 Connection API，不是 `webServer.admit()`。即使保留旧服务 fallback，也不能移除现代路由的 auth 声明。

DSH `0.4.0` 中 `auth: 'required'` 只表示请求已准入，不等同于 owner 权限。插件自己的 RPC 与上传 handler 在 Peer 带 `principal` 时额外要求 `principal.kind === 'owner'`；已认证的其它 principal 返回 403。旧宿主没有该字段时保持原行为，由旧 `requestRejection` 或已准入 Peer 语义决定。

本仓 smoke 覆盖三种服务形状：WebServer 已传 admitted peer、旧 `requestRejection`、直接 `connection.admit`。完整宿主还应分别核对无凭证写入应为 401、有效凭证但外域 Origin 写入应为 403、正常 RPC/上传，以及匿名媒体读取。

## 客户端模块、服务与 slots

宿主 module resolver 先匹配精确 module ID，再处理 `/client` alias。`store` package 从根导出提供 client store handle；其它被消费的 client packages 提供各自公开的 client entry。不要用猜测的路径替代公开导出，也不要把宿主注入的 React 和 DSH services 打进插件 bundle。

插件当前使用：

- Theme service：`getTheme`、`setTheme`、`register`、`overrideTokens`。
- Settings list slot：`settings.section`。
- 官方右侧栏 tab slot `sidebar.right.pane.tab` 与存在时的 tab registry。
- Session header 的 `data-slot` anchors：`conversation.session.header`、`.actions`、`.utilities`、`.corner`、`.lineage`。
- Renderer style tags 的 `data-plugin` 标记；较新的 document-style pipeline 另有 `data-path`。

设置页和原生侧栏 guide 页是不同 surface。Adapter 决定宿主是否已有 guide page，以避免重复注册；若宿主没有该 surface，插件页仍能提供入口。slot 注册是可选的，并随注入 scope 清理。

## DOM、CSS 与布局契约

| 契约 | Adapter 含义 |
|---|---|
| `AppFrame` 保持 sidebar / center / rightbar 顺序，`[data-rightbar-col]` 是右栏锚点 | 列定位使用公开标记和相对结构，不依赖构建生成的 class hash |
| `[data-shell-bottom]`、drawer mask 与 dockkit markers | 官方面板 wrapper 是 `[data-sidebar-right-panel]`；dockkit 子项使用 `[data-dockkit-host="dock"]` 或 `[data-dockkit-empty]` |
| 层级 | 已核对的 web CSS 包含 handle `z-index:11`、leading seat `15`、overlay `20`；drawer `71` 高于 mask `70`，插件侧栏提层仍低于 overlay |
| `MenuSurface` root 与 material child | root 带 `[data-menu-material]`；独立、隔离且 `z-index:-1` 的 material child 承载 fill 与 backdrop filter。Adapter 提供 fill token 和 frost 所属 token；不要把 filter 放到 root |
| Theme tokens | 菜单 fill/group、侧栏 fill/washes、背景层、input/menu tokens，以及声明在 `body` 的 font family，均以宿主源码为准，不从颜色字面量推断 |
| Session/search rows | 原生前导 `StateDot[data-state=done|warning|error]` 与 row/search markers 是语义锚点。搜索结果标签随版本可能不同，组件也可能从 `Rows.tsx` 拆到独立文件；fixture 应按目标 tag 查找真实组件，排除 hover card 内的嵌套状态点 |
| CSS Modules | 只有在源码证据充分时才使用 local-name suffix 形状；构建 hash 不稳定。优先语义化 `data-*`、`data-slot` 与 material markers |

宿主 module resolver 按精确 ID 优先于 `/client` alias。`store` package 的 client store handle 从根导出；其它 client packages 各自公开 client entry。不要用猜测路径替换这些导出契约。

### 版本线差异

- **`0.2.2`**：共享 MenuSurface 由 material layer 承载 fill 和 frost。Plugin-manager 页面新增 `--dsw-alias-bg-base` consumer，仍由「主背景」滑块控制，不添加版本专属 pin。旧 sidebar-navigation hover token 失去宿主 consumer，因此插件继续生成该 token 不代表界面仍有对应 hover。`rc.2` / `rc.3` 加入 Darwin 专属 sidebar wash tokens，并经既有 sidebar fill 纳入侧栏透明度；host glass tokens 仍由宿主持有。菜单颜色或 font token 的字面量格式变化本身不是 adapter 输入。
- **`0.2.2-alpha.3`**：drawer mask 插在 sidebar/center/rightbar 列之前；rightbar-relative 列定位仍成立。drawer selector 的 z-71 与 specificity 高于插件 lift/reset，且高于 z-70 mask，无需增加版本专属 drawer override。
- **`0.2.3`**：client 源码位置及 `DocumentStyles` pipeline 变化，但插件使用的公开 module IDs、root/`/client` resolution、settings/theme services 和 `data-plugin` ownership marker 保留。该插件没有启用宿主可选 CSS scoping。`alpha.3` macOS fullscreen fill 派生自既有 sidebar fill，已由侧栏透明度覆盖。
- **`0.2.3-alpha.4`**：空侧栏可折叠，drawer 打开时使用 `transform:none`，固定浮层可越过 overflow 边界；插件保留该行为，只过滤宿主 underlay。Session rows 与 search headings 提供直接原生状态标记，搜索结果标签可能因版本不同而变化。
- **`0.3.0`**：在 alpha.1、rc.1、rc.2 的固定源码 commit 核对了 AppFrame 顺序、rightbar anchor、层级、MenuSurface material、theme tokens、header/settings/sidebar slots、公开 module exports 和 `data-plugin` / `data-path` styles。RC2 新增可选 `settings.section.icon`，按 section id 匹配并拥有默认图标回退；最低版本 `0.2.2-alpha.2` 没有该插槽。默认主题的 `--dsw-alias-brand-text` 可与 `--dsw-alias-brand-primary` 同色，插件按钮使用 `--dsw-alias-label-primary-inverted`，浏览器支持时按实际底色取对比色。WebServer 将 admitted peer 传给 handler；`Connection.admit` 是 Connection API，不是 WebServer 方法。
- **`0.4.0`**：在 `0.4.0-alpha.1` 固定 commit 核对了模块 ID、store/service 导出、settings/sidebar/header slots、AppFrame 层级、MenuSurface material、主题 token 和 WebServer admission，均保留 0.3 契约。插件管理页改为 `[data-plugin-panel] [data-plugin-scroll-list] > [data-mine-group]` 工作区结构，旧 `data-plugin-scope` / `data-plugin-loading` 列表不再存在；`v0-4-0` 使用新规则。admitted Peer 的 owner principal 检查见上文。
- **`0.4.1`**：在 `0.4.1-alpha.2`（`361c7c02`）固定 commit 核对公开模块 exports、theme/settings/sidebar/header slots、AppFrame 顺序与 rightbar anchor、层级、MenuSurface material、主题 token、插件管理页结构和 owner-only admission，均保留 0.4.0 契约。搜索结果行拆到 `SearchResultItem.tsx`，但 `.searchResultRow`、heading、leading slot 与原生 `StateDot` 结构和插件选择器不变；`v0-4-1` 因而复用 0.4.0 的能力结论。该宿主根 manifest 要求 Node `^24.22.3 || >=26.13.1`，完整 Web 验证须使用满足要求的运行时。

任务状态高亮按宿主原生 row state 工作，不根据 selection 或任意后代节点猜测。目标是未读完成项和待处理/错误通知；确认已读或处理通知后撤销。共享 selector 使用 session row 的直接前导 slot，以及 search heading 对应的直接结构。完整产品语义见[产品决策摘要](product-decisions.md)。

PR #44 的行内代码回归是跨版本 CSS fixture：行内代码不独立施加 backdrop blur，避免跨行正文被遮挡；可调半透明底色与 outline 保留，块级代码仍有 blur。这是插件行为回归，不是特定宿主版本分支。

## Adapter 设计与新增版本流程

当前 release table 在 `src/host-compat/channel.ts`，Node 侧检测在 `src/host-compat/detect.ts`，客户端 adapter 在 `src/client/host-compat/versions/`。

每条已核对 patch line 有独立 adapter 目录与 registry 项。Adapter 保存客户端实际消费的事实：菜单 fill/frost、面板 blur targets、plugin-manager page rule、sidebar guide ownership 和 session-header slots。`unknown` 不声明版本专属几何，仅使用共享规则和可识别的公开 marker；这是保守 fallback，不代表未来宿主改版仍兼容。

新增宿主版本线时：

1. 固定宿主 tag 与 commit，沿插件使用的 package source 和公开 exports 核对真实调用点。
2. 核查 module resolution、services、slots、route/admission、CSS tokens、DOM markers、布局顺序、stacking contexts，以及 adapter 使用的每个 selector literal。
3. 只有该版本线有源码依据的事实才能写入精确登记与 adapter；CSS/UI consumers 继续通过 capability 取值。
4. 同步 `SUPPORTED_RELEASES`、`engines.dsh`、`dsh.compatibility.dsh`、`dsh.compatibility.dshReleases`、六条 DSH client peer ranges、`dsh-home-paths` 依赖范围与 lockfile specifiers。范围使用短的分支区间，不枚举每个构建；精确构建只留在证据清单。
5. 将可长期复用的契约差异和验证边界更新到本指南。不要把命令输出、机器路径或一次性截图当成兼容承诺。

## 准入与升级规则

宿主提供 `engines.dsh` 时，该字段是实际 loader gate；准入比较包含 prerelease。Exact build 清单需与 classifier 和 manifest 同步；六条 DSH client peer ranges 与 lockfile specifiers 也要同步，但它们不能替代 `engines.dsh` gate。`dsh.compatibility.dshReleases` 是逐构建兼容记录，不能替代源码验证。

当前范围为 `>=0.2.2-alpha.2 <0.4.2-0` 不能表达其中对 0.3.1 线的拒绝，因此实际声明为 `>=0.2.2-alpha.2 <0.2.3-0 || >=0.2.3-0 <0.3.0-0 || >=0.3.0-0 <0.3.1-0 || >=0.4.0-alpha.1 <0.4.1-0 || >=0.4.1-alpha.1 <0.4.2-0`。它包含 0.3.0、0.4.0 与 0.4.1 的受支持预发布和正式版，拒绝 0.3.1 线、0.4.0-alpha.1 之前的 0.4 构建、早于 `0.4.1-alpha.1` 的 0.4.1 构建和 0.4.2 起版本。短声明也避免 dshmarket 丢弃超过 256 字符的范围后误读依赖版本（#47）。`dsh-home-paths` 是普通依赖，市场会独立检查它，因此与加载范围同步。安装或更新插件后要重启 DSH，因为兼容检查在 profile 组装时执行，新的客户端 bundle 也需重新加载。

## 验证流程与边界

修改 adapter 或客户端行为后运行：

```powershell
npm run typecheck
npm run bundle
npm test
pnpm install --lockfile-only --frozen-lockfile --offline --ignore-scripts
npm pack --dry-run --json
```

`npm test` 会先 bundle，再检查精确版本路由与 unknown fallback、state behavior、持久化/profile round trip、上传策略，以及 admitted-peer、legacy-fence、direct-admission 三种 service mode。测试运行构建后的 Node half 和真实本地 HTTP server，但注入的宿主 context 是 test double，并使用临时数据目录；它不是完整 DSH 进程。`npm pack --dry-run --json` 检查实际发布白名单。

源码和浏览器核查需先将 `$HOST_ROOT` 设为待核对 tag 的 `deepseek-harness` checkout：

```powershell
$HOST_ROOT = "<host-source-root>"
$OUT = Join-Path $env:TEMP "dsh-any-background-compat"
node scripts/host-source-check.mjs $HOST_ROOT
node scripts/compat-browser-check.mjs $HOST_ROOT $OUT
```

仓库内 `host-source-check.mjs` 固定核对 `0.3.0` 的 alpha.1（`741a7ae1`）、rc.1（`bb6cdc38`）、rc.2（`3c8592f5`）、`0.4.0-alpha.1`（`e018ed8b`）与 `0.4.1-alpha.2`（`361c7c02`）；可传额外 ref 核对标签后的同版本检出。浏览器检查按 `SUPPORTED_RELEASES` 读取真实宿主 CSS 与插件函数，目前覆盖 16 个登记 tag、layout cases、四种设置宽度、双语导航、按钮对比度、MenuSurface paint、wallpaper-root lifecycle 和 inline-code regression。它是浏览器 fixture，不是完整宿主启动。

### 已有验证结论

- DSH `0.2.2-rc.1` 与 `0.2.2-rc.5` 有隔离 web-host 检查，验证了准入与 RPC/config 或 upload 行为；未做完整像素级 blur 审核。
- DSH `0.2.3-alpha.1` 至 `alpha.3` 做过源码核查；`alpha.3` 另有基于目标宿主 CSS 的浏览器检查。这些不构成完整宿主运行证明。
- DSH `0.2.3-alpha.4` 有隔离 web-host 运行，覆盖宿主 React 19 runtime、设置交互、持久化/刷新、上传/媒体和 401/403。任务状态渲染使用 native-owner 合成事件，不证明真实模型生成或远端审批往返。
- DSH `0.3.0-rc.2` 的安装版和标签后源码检出都实际装载了同一发布 tarball。隔离 Web 验证了设置交互、主背景模糊开关、图片上传、取色、刷新恢复、移除壁纸、401/403 和关闭后的样式清理。两套 `headless`/`web` 配置均通过组合解析，schema 保持宿主的原有部分导出诊断，没有新增诊断。首次启动的登录提示与预览提示是宿主流程。
- DSH `0.4.0-alpha.1` 完成固定源码契约核对、浏览器 fixture 和插件 smoke 中的 owner/非 owner 写路由断言。隔离完整 Web 宿主在满足宿主引擎范围的 Node `24.24.0` 下成功启动并装载本地发布包，页面 boot graph 含插件，`read` 返回 `version=0.4.0-alpha.1` / `channel=0.4.0`，无凭证写 RPC 返回 401；图片上传、Profile 背景捕获、清空与恢复均经真实 RPC/路由通过。尚未逐滑块做视觉审核。
- DSH `0.4.1-alpha.2` 使用固定源码重新构建 host、client 与 Web 壳，并在 Node `24.24.0` 下以隔离 profile 装载本仓 `0.5.7` tarball。真实 `dsh web` 无头浏览器链路验证了 boot graph 与插件入口、`read` 返回 `channel=0.4.1`、主题服务色板生效、设置页五类入口、图片上传、匿名媒体与 Profile 资产读取、401 无凭证写入、403 外域 Origin、命名配置保存与背景资产恢复，以及刷新后的颜色/壁纸/配置持久化；页面无异常。该次宿主构建缺少可选的 CUA Windows 原生 helper，宿主打印的 `cua-windows` 未激活警告与本插件链路无关；未逐滑块做视觉审核。

目前没有证据证明 Windows/macOS 原生桌面合成或 OS compositor 行为。Browser 截图和 web smoke 不能当作 desktop 验证。用户壁纸的对比度随图片变化，fixture 中的对比度数字不是普适可读性保证。
