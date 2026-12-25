# AGENTS.md — dsh-any-background 检查与测试手册

本文件的每一条规则都来自本仓库**真实发生过的回归**，逐条带出处（commit 或 issue 号）。
它只收录可执行的检查，不保留与排错无关的历史叙述。

- 修 bug：先在 §2 找到对应缺陷类别，按它的"检查路径"逐项过。
- 加功能：先看 §3 的"改动 → 必查"表，再动手。
- 不确定怎么验：§4 说明四条测试路径各自能证明什么、**不能**证明什么。
- 改完必须回来补条目（§6）。

**排错总纲**（v0.4.0 – v0.4.2 三次修复的共同形态）：出错的几乎从不是"写错的那一行"本身，
而是该行所依赖、却写在别处的不变量——

- v0.4.2：`isolation:isolate` 只对"垫层关在列里"负责，但它同时改写了宿主就地浮层的绘制槽位
  （§2-F、§2-T）。
- v0.4.1：`rotationDue` 对 `reload` 档恒为真，是"每次 read 换一张"的实现细节；复用到 tick 调用点
  后该前提失效（§2-H）。
- v0.4.0：写失败后的缓存、浅拷贝里的嵌套数组、按文件名认领的 MIME——各自的"真相"都在别的
  所有权里（§2-K、§2-U）。

修复时先问：**这行代码假定了谁为真？**把假定变成显式判定或断言（`rotationAdvancesLive()`、
`structuredClone`、魔数嗅探、提层后的阶梯核对），并把该假定归档进 §2 的对应类别。

---

## 0. 这个仓库怎么运转

| 事实 | 位置 | 后果 |
|---|---|---|
| 两半结构：Node 宿主半 + 浏览器客户端半 | `src/index.ts` → `lib/index.js`；`src/client/**` → `lib/client.js` | 同一份配置形状存在两处，任一侧不认识键就会静默丢（§2-A） |
| **构建产物入库** | `lib/` 是提交内容，`tsdown` 生成（`tsdown.config.ts` 两套 config） | 改了 `src/` 不重新 bundle 就提交 = 发出去的是旧代码（用户装到的就是它） |
| 客户端产物是 CJS 包壳 | banner：`window.__ModuleLoader__.load({id, factory})` | 宿主运行时按 id 取模块；`react` / `@deepseek-ai/dsh-*` 是 external，不能自己引 |
| **发布物白名单很短** | `package.json` 的 `files`：`lib/index.js`、`lib/client.js`、`lib/client.js.map`、`cordis.patch.yml` | 新增任何运行时文件必须同时进 `files` 与 `exports`；曾因 `types` 指向未生成的 `lib/types` 而出错（`e58e9a4`） |
| 装载入口靠 bundle patch | `dsh.bundle.patch = ./cordis.patch.yml`（根目录的 `cordis.yml` 是给 `dsh web --patch ./cordis.yml` 用的开发插层，**不在** `files` 里） | 改了 patch 层却没进 `files` = 装出来的插件没有插层 |
| 配置落盘在真实磁盘 | `<DSH_HOME>/.dsh-any-background-data/theme-config.json` | **在 generation restore 之外**：回滚主题不会还原插件设置，删目录 = 整体重置 |
| 版本事实按 release 隔离 | `src/host-compat/channel.ts`、`src/client/host-compat/versions/<目录>/` | 样式/逻辑代码里出现版本号比较 = 架构违规（§2-D） |
| 静态样式表只有一张，顺序即语义 | `src/client/host-compat/styles.ts: buildStaticStyles()` | 挪动拼接顺序会改变胜负（§2-E） |
| 动态写盘的另一半 | `style[data-plugin="…-tokens" / "-header" / "-exempt" / "-third-party" / "-wco" / "-parts" / "-table-fix"]` | 现场调试先看这几张表（§4.3），比读代码快 |
| DOM 观察只有一个 observer、两棵树 | `src/client/dom-watch.ts`（bus：`body` 走 childList+subtree+`aria-expanded`，`head` 只走 childList） | 新的 DOM 观察订阅 bus 并选对 target，不要自建 observer（parts / header-tag / env 三个原来各自一个）；`head` 那棵树只为开机自检看第三方样式表落地，按 record.target 路由且无人监听时不分配；最后一个退订自动断开。设置图标用 `settings.section.icon`，不要改宿主导航 DOM |
| 轮换到期/选图数学双端共享 | `src/shared/rotation.ts`（tsdown 内联进两个 bundle） | 改日/周/随机语义只改这一处；在任一半侧重写 = 两端推进失去一致性 |

---

## 1. 提交前必跑（顺序执行，全部要绿）

```bash
npx tsc -p tsconfig.json --noEmit   # 类型：版本目录、adapter 字段、配置形状都靠它兜底
npm run bundle                      # 必须跑：lib/ 是发布物
npm test                            # bundle + 客户端纯状态（按图构图 / 时间格式）+ 真起宿主半侧跑「写盘 → 重读 → Profile」往返
```

视觉/CSS 类改动**再加一步真机冒烟**（§4.3）：mock 无法证明"拖动滑块后目标表面真的变化"——
本仓库已有两次在 mock 全绿后被用户告知实际无效（v0.3.9 的 rAF 饿死、0 语义反向）。

最后四条人工核对：

1. `git diff --stat` 里 `lib/client.js` / `lib/index.js` 与 `src/` 同批出现。
2. 版本号：`package.json` 的 `version` 已升；`README.md` / `README.zh.md` changelog 新增段落
   （**只保留最近两个版本**，第三老的整段删掉）。
3. 双语同步：`src/client/i18n.ts` 中英两套 key 数量一致 —— 宿主 locale 的回退是 `?? key`
   （`packages/client/locale/src/client/index.ts:470`），漏 key 会把 `settings.anyBg.xxx` 直接
   渲染到界面上；两份 README 要点一致；界面文案变了要顺带核对 `example_img/` 是否还相符。
4. `git status` 里没有 `tmp-*`、壁纸、`theme-config.json` 等本机产物。

---

## 2. 缺陷类型清单

### A. 配置形状两半不一致 —— 出现频率最高

**症状**：滑块能动、看起来保存成功，重启后回到默认值；控制台有 `ignoring unknown config field "…"`。

**根因模式**：`writeConfig()` 先过 `normalizeConfig()` 白名单再落盘，白名单没有的键**写不进去**；
浏览器半侧 `adoptConfig()` 的列表里却有，读回时用客户端默认值回填。

**检查路径**（新增/改名任何配置键，五处全要走）：
`src/index.ts` 的 `ThemeConfig` → `DEFAULT_CONFIG` → `normalizeConfig`（含 `blurs` / `strokes`
子白名单、`STROKE_GROUPS`）→ `ProfileAppearance` + `normalizeProfileAppearance`（如果要进 Profile）
→ `src/client/types.ts` + `src/client/state.ts` 的 `DEFAULT_CONFIG` / `adoptConfig` / `r*()` 读函数。

**实例**：v0.2.8 `produced`、v0.3.8 `blurs.headerBar` / `headerBarOpacity` / `strokes.headerBar`
（issue #28、#29②）、v0.3.9 `captionInk`、v0.5.1 `bgStates`（嵌套记录，键是壁纸内容哈希，见 §2-U）。
**防线**：`scripts/smoke.mjs` —— 每加一个键加一条断言（默认值 + 写入落盘 + 重读一致 + 非法值塌回
默认 + 无 drift 警告）。

**v0.5.3 / issue #45**：`taskHighlight` 是外观值，要同时进入配置、Profile、预设和导出/导入；
两端共用 `shared/task-highlight.ts` 的六位 HEX / 有限强度归一化，旧配置保留完成色与强度、
补 `noticeColor:null`。本轮需求明确为完成未读和待处理通知：只认领 `session:` 行或搜索结果
前导 slot 的原生 `StateDot[data-state=done|warning|error]`；选中、运行、已读、归档及项目行
不能因此高亮。只查任意后代状态点会误命中 hover 卡片或行操作；搜索行在不同 tag 可为
button 或 div，fixture 必须从该 tag 的 `Rows.tsx` 读取真实标签及直接子级结构。
本轮用户视觉复核指出：将强调色混入不透明底板会呈现实心橙块，即使字段叫 opacity 也没有
透明效果。后续复核指出缩放强度到 `strength * 0.36` 又过淡：强度应直接等于真实 alpha，
默认 32%，配合低饱和色、2px 状态条、按主题合成底色选黑白文字及明暗方向文字阴影。
强度 0 撤下整表并清十个自定义属性，卸载同样。更换壁纸的烟测必须实际点击「从背景提取
主题色」，检查保存的提取结果并使用自动明暗，不能沿用一套旧色或强制暗色后宣称已适配壁纸。
`compat-browser-check.mjs` 用每个 tag 的真实 Rows CSS 检查状态切换、嵌套非目标、零值、几何
及半透明 alpha；对比度需按已知底色先合成，不能把 rgba 的 RGB 部分当作最终底色。
主题表面上的 ≥4.5 不代表任意壁纸上的保证。完整宿主通过原生 owner 发布测试事件，检查
已读和处理通知后的撤销；用户壁纸截图另做开 / 关高亮像素采样，核对实际透明合成。
合成事件的验证不等于真实模型请求；抽屉另查 `transform:none` 与 fixed 浮层。

### B. RPC 通道与端点

**症状**：装了插件后宿主全部 slash 命令 404；或设置无法持久化。

**规则**：只用自己作用域的通道 —— `handle('/dsh-any-background')`，**绝不**碰共享 `/api`
（`13fe424` 事故）；持久化路由要在插件自己的 webServer 作用域注册 prefix 路由并保留 Host/Origin
鉴权（`d30370e`）。

v0.5.3 核对 0.2.3-alpha.4 完整宿主时发现 `connection.requestRejection` 已移除：RPC 与上传
必须声明 `auth:'required'`，交给现代 WebServer 的 Host/Origin 与认证检查；媒体显式
`auth:'anonymous'`，保留普通 img/video/font 加载。仅旧服务存在该方法时继续调用旧围栏，
不可无条件调用，也不可通过开放写入来规避。`npm test` 两种服务替身各跑一次；真宿主再验
无凭证写入 401、带有效 cookie 的外域 Origin 403、正常 RPC/上传与媒体加载。

**测试注意**：端点格式是 `dshAnyBackground/<method>`，**URL 尾段和 envelope 的 `method` 两处都要**，
写成裸方法名会得到 `unknown endpoint`（曾实际触发）。

### C. 宿主版本门禁

**症状**：新宿主一发布，插件整包不加载，界面无任何提示（issue #19、#20）。

**检查路径**：`engines.dsh`、六条 `@deepseek-ai/dsh-*` `peerDependencies`、`dsh.compatibility.dsh`、
`dsh.compatibility.dshReleases` 四处一起改，**再加第五处 `pnpm-lock.yaml`**——它把每条 peer 范围
原样存成 importer 的 `specifier`，而 publish 作业跑的是 `pnpm install --frozen-lockfile`：范围加了、
锁没重算，CI 就会**先建好 GitHub release、再让 npm 发布静默失败**（`b25114a`、v0.5.1 各踩一次，
第二次就是本次审核抓到的）。改完由 `npm test` 机检（`scripts/smoke.mjs` 第 8 步：每处都要点名每个
已核对构建、都留着不设上界的尾巴，并逐条比对锁里的 `specifier` 与 `package.json` 相等）。宿主**只对前缀是 `@deepseek-ai/dsh` / `dsh-*` 的 peer**
做门禁（`packages/boot/app-boot/src/plugin-compatibility.ts`，`semver.satisfies(…, {includePrerelease:true})`）
—— `@deepseek-ai/cordis`、`react`、`dsh-better-sidebar` 不参与，不要计入。

**但真正决定加载的只有 `engines.dsh`**：`app-boot` 的 `unmetRequirements`
在 `engines.dsh` 存在时只看它自己、**整份 peer 列表被跳过**。本插件带着 `engines.dsh`，
所以 peer 写漏不会拦住加载（仍要四处一致：市场页与 `dshReleases` 读的是它们），
排查"装了却不加载"先看这一条。（0.2.2-alpha.2 产物核实。）

`dsh.compatibility.dshReleases` 在宿主产物里**没有任何消费者**（0.2.2-alpha.2 全量 grep 0 命中）：
它是给人看的记录，不是门禁输入，值沿用 `compatible`，"怎么验证的"写进 README 兼容性表和适配器注释里。

**门禁规则**：当前范围包含 `0.2.2-alpha.2` 至 `0.3.0`，拒绝 `0.3.1-0` 起的所有版本。范围用短分支区间，每个预发布线显式起算，避免 npm 对未命名 prerelease tuple 的默认拒绝；不要把区间写回超长枚举或隐式 `<=0.3.0`。范围要同时通过 npm 默认规则、`includePrerelease:true` 的宿主与 dshmarket，普通 `dsh-home-paths` 依赖也会被市场检查，必须同范围。只有明确调整策略才改边界，并同步更新版本登记、适配内容、README、记录和 lock specifier。
装/更新插件后必须重启宿主（门禁在**组装 profile 时**跑，不在更新时跑）—— 这条要写进 issue 回复。

### D. 版本事实隔离

- 宿主契约、版本差异和适配验证流程以 [`docs/host-adaptation.md`](docs/host-adaptation.md) 为维护入口；不要另开按日期滚动的兼容 review。
- 新宿主 = 新增 `src/client/host-compat/versions/<目录>/` + `registry.ts` 一行 + `channel.ts` 的
  `KnownChannel`/`channelOf`；目录记录实际检查的 tag 与源码 SHA。本次最低支持为 `0.2.2-alpha.2`，
  早于 `0.2.2` 的宿主适配器、精确版本登记与结构回退均已移除。
- 每条受支持 patch line 独立记录；跨 line 不借用未在目标 tag 上核对的旧结论。同一 line 的每个已核实构建
  单独登记，版本检测只在 node 侧分类，CSS / UI 消费 capability，不直接比较版本号。
- 消费方只问问题（`hostAdapter().menus.frostDecl`、`surface.headerSlotKeys`），不比对字符串。
- 客户端**探测不到**宿主版本：版本由 Node 半解析（`ctx.profileContext.installAnchor`）随 `read`
  RPC 载荷下发，`release.ts: adoptHostInfo` 采纳 —— 所以 RPC 失败时跑的是 `unknown` 适配层，
  第一张静态表是 DOM 仲裁版，此为设计行为。
- 同线新构建：`line` 沿用已核对的线适配器；范围内未识别的新线使用 `unknown`，不要从 home 名或自定义清单推断版本。
  猜错至多影响一个滑块；门禁失败则整个插件不加载。
- **删旧目录要连根删**：`SUPPORTED_RELEASES` 行、渠道键、失去引用者的常量（`LEGACY_MENU_SURFACE`、
  `prereleaseOf` 都是这么清掉的）。

### E. CSS 层叠与自定义属性陷阱（出现频率与代价最高的类别）

| 陷阱 | 规则 | 实例 |
|---|---|---|
| 元素自身声明恒胜继承 | 给宿主令牌写 `var(--x, none)` 不是"不加值"，是**删掉宿主的默认值** | v0.3.7 的菜单霜门控 → v0.3.9 撤销：**滑块 0 = 关**，默认值 30px 保证全新安装不丢宿主观感 |
| 0 的语义必须全局一致且双向检查 | 每个滑块都要问"0 = 关 还是 0 = 跟随宿主"，并检查 0 与"未设置"两种取值各画出什么 | v0.3.9：0 被解释成"保留宿主磨砂"后，滑块下端成了最糊的一端，用户报"模糊度无用" |
| 自引用回退是循环 | `--a: var(--a, …)` 计算成 guaranteed-invalid → 所有 `background:var(--a)` **全透明** | `applyExemptDefaults` 因此改成"解析出真实字面量再写"，解析不到就**一条声明都不发** |
| `var()` 指向未设置的属性 | 同上，宁可不发声明 | `applyHeaderPopovers` / `applyExemptDefaults` 的 bail 分支 |
| 同令牌 + 同选择器 + 同优先级 | 胜负退化成样式表插入顺序 | 宿主 `base.css` 从某版起也在 `body` 合成 `--dsw-font-family` → 字体规则加 `!important` |
| `:where()` 不花优先级 | 门控要零成本时用 `:where(.cls)`，否则会压过本该赢的对手 | 菜单霜门控用过（已撤销，见上两条） |
| 宿主令牌声明在 `body`，不在 `:root` | 自定义属性只向下继承：在 `:root` 上读 `--dsw-specific-*` 恒为空 | v0.3.9：`readHostOpacityTokens()` 读错元素 → 无主题色时**所有**透明度滑块是死的 |
| 读自己写过的值 = 回声 | 采样宿主令牌时要把插件自己的 `body{}` 表关掉，且按宿主代次缓存 | 同上 |
| CSS Module 哈希类名 | 用形状 `[class*="_localName"]`（产物是 `<hash>_<local>`），禁止写死哈希；宿主改名就自然失效（= 保持宿主原样） | `[class*="_sidebarCol"]`、`[class*="_ioCard"]`、`[class*="_panel"]` |
| 规范问题以规范为准 | `isolation:isolate` 造层叠上下文但**不**造 backdrop root；`clip-path`/`opacity<1`/`mask` 才造 | v0.3.9 判"行霜吞掉子层模糊"时以 MDN 列表为准 |

### F. `backdrop-filter` 三宗罪

`backdrop-filter` / `filter` 非 `none` 同时造成：**层叠上下文** + **fixed 后代的包含块** +
**backdrop root**。`isolation:isolate` 只造成层叠上下文。

**规则**：磨砂永远走 `::before` 垫层 + `isolation:isolate`，绝不直接压在宿主部件上。
**实例**：
- v0.3.5 把霜压在会话标题行 → 行内挂出的 `z-index:100` 菜单被关进行内、压到对话之下（issue #26）。
  修法是给行补 `z-index:10`（高于 `.seat` 9 / 回底 8 / 页脚 7 / `.tabs` 1，远低于 portal 100 /
  模态 1000 / 统计面板 1100），**不是**用 `:has()` 撤霜。
- v0.3.9 行霜改垫层后，就地浮层才重新采得到壁纸。
- 模态打开时撤隔离（`:has([role="dialog"])`）是**故意的取舍**：对话框不可见属于功能失效，
  暂时失去磨砂只影响观感。
- v0.4.2 反向命中：`isolation:isolate` 只造成层叠上下文，但这足以**囚禁宿主自己的就地 fixed
  浮层**。宿主 Tooltip 气泡是就地渲染的 `span[role=tooltip]{position:fixed;z-index:100}`
  （`dsh-web-frontend` 的 Tooltip.module.css；`portal` prop 默认 false，工作区「添加工作区」调用点
  没传 portal → 气泡留在侧栏列子树里），磨砂侧栏列的 isolation 把它的 z-index 关在本地，后绘的
  中心列磨砂整层盖住悬出侧栏的段（issue #32）。修法与 #26 同族：把**磨砂侧栏列**整体提到
  `z-index:1`（`dab-part-blur-side`，随侧栏模糊值加/摘，网格轨道几何不重叠 → 只影响悬出浮层），
  不动浮层。安全边界逐个核对（阶梯全表见 §2-T）：宿主 `.overlayLayer{z-index:20}`
  （0.3.0-alpha.1 源码核实）必须仍压在其上；`:has([role="dialog"])` 豁免必须**同时**
  归位 `z-index:auto` 与 `isolation:auto`——钉着 z-index 的列仍是层叠上下文，对话框会困在列里被
  overlay 压住。验证走 §4.2 mock（类落位 / computed z-index / dialog 豁免往返）+ §4.3 真机 A/B
  （旧包复现悬出段发糊、新包清晰，两次截图对照）。
- v0.5.2（PR #44）：第三方内容的 `:not(pre)>code` 可能以 `display:inline` 跨行；直接挂
  磨砂会覆盖相邻正文。所有行内代码退出产出物磨砂组，保留底色 alpha 与描边，不能假定其下
  总有已磨砂卡片。检查跨行 / 单行 inline-flex / compact 均无独立磨砂、40% alpha 与 1px
  描边仍生效、块级 pre 仍磨砂；可选旧源码对比还要确认尾随正文像素恢复（§4.2）。

### G. 认领 / 误认领（谁的表面归谁）

- **单一持有者**：切换会话、行变空（宿主标 `headerBlank`）时旧类必须摘掉（v0.3.6）。
- **形状判别**：设置面板用 `[class*="_panel"]` + `aria-labelledby` 与 antd 弹窗区分（v0.3.2 误认领
  第三方 Modal → 它继承了设置面板的底色/模糊/描边）。
- **排除项要写两遍**：dockkit 标签菜单既是 `[role="menu"]` 也是 `MenuSurface`，
  `:not([data-dockkit-tab-menu])` 在两条分支上都要有。
- **portal vs 就地**（v0.3.9）：`session-log-export` 的 `…` 菜单**不带 `portal`**，就地挂在
  `[data-slot="conversation.session.header.utilities"]` 里 → 认领条件必须是"body 直接子级 **或**
  头部锚点后代"，只认 body 就会漏。
- **启发式有代价就写清楚**：`:has([class*="_danger"])` 近似"会话行菜单"，也会命中 `TaskMenu` 的
  危险行；这是已知取舍，不应作为缺陷修改。
- **保持原样的豁免**：宿主刻意不透明的东西（安装对话框的 `fieldset[data-install-registry]`）要并入
  `applyExemptDefaults` 的钉组（含子树，因为自定义属性只向下传）。

### H. 计时与"窗口是否在绘制"

**症状**：控件在测试环境里没反应，在用户机器上偶发没反应。

**规则**：DOM 驱动的一致性检查**不要挂在 `requestAnimationFrame` 上** —— 页面不绘制（隐藏标签页、
被遮挡/最小化的桌面窗口、后台 Electron 表面）时排下去的帧根本不跑。`MutationObserver` 回调本就按批
在微任务时点投递，用微任务合批同样省，且不依赖合成器（v0.3.9 的 `header-tag.ts: schedule()`）。
teardown 之后要有 `active` 闸门，防止已排队的回调把标记再写回去。
**把任何逻辑接进周期性 tick 前，先问它对"恒为真"的输入会怎样**：v0.4.0 把 `maybeRotate()` 挂进
30 秒的 `scheduleTick`（注释还写着"数学门控，没到期是空操作"），但 `rotationDue` 对 `reload`
档位**无条件返回 true**——那是"每次 read 换一张"的实现方式，接进 tick 就成了壁纸每 30 秒自动切换
（v0.4.1 修：`shared/rotation.ts: rotationAdvancesLive()` 划定只有时间档位参与活推进，`reload`
只在 read / 手动按钮 / boot 回退里推进）。tick 的其他触发源（系统明暗变化、开启昼夜定时）同理会被
放大，修这类问题要连调用图一起看，不止 `setInterval` 一处。

### I. 一个表面只涂一次 alpha

宿主令牌是不透明色，叠几层看不出来；插件把它变半透明后，每多一层就多一次 alpha。

**检查方法**：对每个被滑块接管的令牌，`grep` 宿主里所有 `background:var(该令牌)` 的消费者，
数目标区域里有几层。
**实例**：`--dsw-specific-sidebar-fill` 在侧栏区域被 `.sidebarCol`、`SidebarRoot .root`、
`WorkspaceBrowser .fade` 各涂一次，而上方标题条带只涂一次 → "顶部和下面分层"（v0.3.8
`SIDEBAR_ONE_LAYER_RULE`：把令牌在列的后代上置 `transparent`，让最外层列做唯一绘制者 —— 这也是
宿主自己在 macOS 上的选择）。同类：`FRAME_CLEAR_RULE` 清帧底色、`PRODUCED_RULE` 清不透明包层。

### J. 明暗判定与取色

- 方向判定不要用真值短路（v0.2.5：`scheme='light'` 是真值，导致强制亮暗都走深色分支）。
- 亮度度量统一 Rec.709（壁纸判定与自动取色同一把尺子）。
- 有主题色时字体与表面方向由**主题色明度**驱动；无主题色时才由壁纸亮度驱动 —— 两者要分开，
  不得将壁纸判定用作主题方向。
- 强制方向与主题色明度冲突时，明度镜像映射进目标区间再建令牌，色相/饱和度不变（v0.2.5）。
- **条带/铬用墨的冲突要交给用户**：宿主标签色跟随主题，而条带是"主题色 × 侧栏透明度 × 壁纸"，
  低透明度下可能反向。v0.3.8 用 composite 推导修好"白按钮看不见"，v0.3.9 就收到 issue #30
  "暗主题下应用/编辑变黑"—— 同一场景两种诉求，所以做成「标题条带文字」四态选项，不再猜测赢家。

### K. 二进制、限额与文件路径

- 上限集中在 `src/index.ts`：壁纸上传 100 MB、视频 2 GB、字体 100 MB、URL 拉取壁纸 25 MB /
  视频 2 GB、Profile 20 个、轮换池 30 项、缩略图 64 KB。**改上限要连 UI 文案一起改**。
- 拒绝时必须把"原因 + 限额"一起回给 UI（只回"失败"会让超大壁纸看起来像静默无操作）。
- MIME 要落盘并用于 `@font-face` 的 `format()`；视频走原生 HTTP + Range 流式；帧快照只用于预览。
- 配置写入是原子（temp + rename）；这些文件**不在 generation restore 范围内**。

### L. 桌面壳交互（Windows）

- `-webkit-app-region` **按绘制序收集**：插件生成的层上标 `drag` 会覆盖原生标题栏菜单自己挖的
  `no-drag` 洞 → 左上控件点不动但窗口还能拖（issue #29①）。生成段一律 **paint-only**
  （`pointer-events:none`，完全不声明 app-region）。
- 宿主蒙版故意从标题栏下方开始（`--dsh-frame-chrome-top`），条带是插件自绘 → 模态时自己变暗（#29④）。
- 原生最小化/最大化/关闭块**没有页面侧 IPC**：唯一杠杆是 preload 的探针 `<span>`，它读
  `--dsw-specific-sidebar-fill` 与 `--dsw-alias-label-primary` → 探针喂 `transparent` 以阻止
  Windows 自绘背景；**滑块动时要重写规则文本**，探针才重新量得到。
- 分段依据是宿主发在帧元素上的 `--dsh-windows-sidebar-width`（Windows only），折叠时宽度 0 自动整条交还。

### M. 平台 / 宿主形态差异

`data-windows-titlebar`（桌面壳）、`data-platform='darwin'`（宿主自己清 `.root` 底色、藏 `.fade`
渐变）、移动端 `dsh-web-mobile` / DSHA（窄视口、`MOBILE_HEADER_RULE`、编辑器触摸手势）、
以及"官方右侧栏 vs dsh-better-sidebar"两种面板归属。依赖某形态的功能必须**结构探测**，不要假设。

**v0.5.4 / issue #46**：桌面壳可在外观事件后注入 `#root{background:…!important}`，
它在 `AppFrame` 外层，会盖住 body 下 z-(-1) 的壁纸。只清 frame 或重发主题令牌无效。
`ensureWpContainer()` 给实际壁纸层加 `data-dsh-any-background-wallpaper`，静态表用
`body:has(> [data-dsh-any-background-wallpaper]) > #root` 清背景，优先级压过晚注入的壳规则；
不新增 observer，不修改宿主内联值。图片、视频与生成背景共用该层，空槽 / 移除 / teardown
删除层后规则自然失效。`compat-browser-check.mjs` 调用 `wallpaper-root-check.mjs`，在
1280/390px 检查早/晚壳样式、图片/视频/三种生成背景的实际像素、空视频、移除、重复卸载、
重新启用和撤表恢复。浏览器复现壳 CSS 不等于原生 dsh-tauri 窗口实测，报告须区分。

v0.5.3 的完整 alpha.4 窄屏检查发现：单列 `1fr` 的自动最小宽度会被导航内容撑开，
子页即便 `min-width:0` 也仍会越过容器。单列使用 `minmax(0,1fr)`，让导航在自己的滚动区
内收缩；`compat-browser-check.mjs` 在 320/390/620/1280px 核对页面和输入框均在容器内。
仅查控件 `scrollWidth === clientWidth` 不够，还要查相对宿主内容区的左右边界。

### N. 宿主皮肤注册与主题守护

- 只有 `registerCustom()` 真注册成功才 `setTheme(CUSTOM_ID)`；注册失败要回退到宿主皮肤，
  否则宿主在 apply 时崩（`e58e9a4`）。HMR 会重复注册 —— 先 dispose 再注册，中间态注册表里没有
  `CUSTOM_ID`，`theme/change` 回调要按"注册表存在"设闸。
- 宿主重置主题会**静默**丢掉插件偏好 → `watchThemeResets()` 重新激活；皮肤偏好是内存态，
  宿主 adoption 后也要重发。
- 深色标记用插件专用值 `body[data-ds-dark-theme="dsh-any-background"]`，不要复用宿主的属性值
  （`e58e9a4`：选择器与设置值不一致 → 深色渐变根本不生效）。
- 令牌要写成样式表规则而不是 `body.style`：宿主启动时会清 body 内联样式。

### O. 生命周期与卸载残留（新增写入就必须新增清理）

**症状**：卸载/停用插件后界面残留半个样式，或反复开关后越用越慢。

**规则**：任何写入 DOM 的东西（类、属性、内联样式、`<style>`、插入的垫层、observer、interval、
`ctx.on(...)` 订阅）都必须有对应 teardown，且 teardown 要**幂等**：
`teardownWp()` / `stopWatchingParts()` / `mountStaticStyles()` 返回的 unsubscribe /
`ctx.effect(() => …)` 注册的清理。守卫式内联写的 `position` 用 `data-dab-pos-patched` 标记，
**只有写入者能清**；`markerSeen` 这类缓存在 teardown 时必须清空（旧证据不代表当前 DOM）。

### P. 启动时序与首屏

- boot 时持久化状态还没加载完，**不要**用 `rColor()` 的默认值发令牌（会闪一下默认色）；
  透明度可以无条件发，颜色必须等有条件（见 `applyWp` 注释）。
- 到期轮换要在 `read` 里由服务端直接推进，首屏就是新壁纸，不做二次刷新（v0.2.5）。
- 静态表在版本判定落地前是 `unknown` 版（DOM 仲裁），落地后整表替换 —— 两套不得同时存在于页面。
- 页面直接读 `cfg` 的地方要订阅 `metaRev`，否则预设/导入/Profile 改完界面还显示旧值（配置同步回归）。

### Q. 插件互不越界

不抢共享通道（§B）、不写别人的 slot、不假设别的插件的 DOM 或加载顺序；`dsh-better-sidebar` 是
可选 peer，功能要探测它在不在（`startBetterSidebarWatch`）。宿主对不兼容插件是"跳过并警告"，
宁可放弃功能，也不可将宿主带崩 —— 不兼容插件应按宿主行为跳过并警告；本插件则遵守 §C 的明确最低支持线与不封顶未来范围，不得从历史低版本记录推导当前门禁。
**反向的越界同样要查**：本插件改的是令牌而不是 `background`，所以"不越界"不止是"不写别人的节点"，
还包括"别人的表面吃了我们接管的令牌时会不会塌"——那一类记在 §2-V。
**插件自己抛出去的东西会带走宿主**：五页都包在 `components/ErrorBoundary.tsx` 里
（`ThemeSection.tsx` 用 `<ErrorBoundary t={t}>` 包住），新增页面/入口必须留在它内部；
宿主扩展点（`sidebarRightTabs` / `slots.contribute`）的返回值要判空，注册不上就静默不注册，
不要 throw。层级上本插件从不写第三方节点的 z-index，与其他插件的层级冲突只可能经由
类形状认领发生（§2-G）；插件自有 UI（toast 10001 / 遮罩 999999）必须压过宿主全部模态。

### R. 性能

拖滑块的路径只改 CSS 变量，不重建规则文本（`OPACITY_VARS` / `--dsh-any-*` 的设计初衷）；
observer 回调必须合批 + 早退（`needsPartsPass` + 值签名 + 目标身份三重门）；大壁纸上避免每帧
`getComputedStyle`；采样宿主令牌要按代次缓存（§E 回声条）。

### S. 文档与发布

README 双语；changelog 只留最近两版；`dshReleases` 记录"怎么验证的"（逐 tag diff / 上手实测）；
release 标题与提交主题一致；issue 回复要带根因 + 验证数字 + "重启宿主"提醒。

### T. 层级阶梯与提层（插件写入 × 宿主自升层级 × 其他插件）

宿主侧的 z-index 阶梯（0.3.0-alpha.1 源码核实；桌面壳行为另行验证）：

| 层 | z | 位置 |
|---|---|---|
| dockkit 拖拽 scrim / hint | 10 | dockkit 面板内 |
| 会话标题行（插件提层，§2-F issue #26） | 10 | 中心列内 |
| 列拖拽把手 `.handle` | 11 | frame 直属 |
| `leadingSeat`（shell.leading 槽，平台相关挂载） | 15 | frame 直属 |
| `.overlayLayer[data-shell-overlay]`（shell.overlay 槽） | 20 | frame 直属 |
| dockkit 标签菜单 | 70 | |
| 菜单列表 / HoverCard / 就地 Tooltip（子菜单 101） | 100 | portal 或就地 |
| 模态 root / backdrop | 1000 | |
| toast、portal 模式 Tooltip | 1100 | body |
| 插件自有设置 UI（toast 10001 / 遮罩 999999） | — | 自有节点，必须压过宿主全部模态 |

本插件对 z 的全部写入只有五处，安全论证各自成立：

1. 壁纸层 `wpEl` 与 `body[data-ds-dark-theme]::before` 渐变：z -1，body 层最底。
2. 各磨砂垫层：z -1，由宿主的 `isolation:isolate` 关在所属表面内（§2-F）。
3. `HEADER_BAR_RULE` 行提层 z-10（§2-F，issue #26）。
4. `dab-part-blur-side` 磨砂侧栏列提层 z-1（§2-F，issue #32）——**提层上限是 1**：必须留在
   handle 11 / leadingSeat 15 / overlay 20 之下，body 级 portal 全部在其上。网格轨道几何不重叠，
   提层只改悬出列边缘的浮层归属。
5. unknown 适配层的右栏 promotion 为空；不猜测新版本线的层级。

**检查路径**（新增任何 z-index 或提层）：
① 对照上表，新值必须落在"需要压过的最高层"与"必须让位的最低层"之间；
② 带提层的元素若含 `:has([role="dialog"])` 豁免，z-index 与 isolation 必须**同进同退**
（§2-F v0.4.2）；
③ 盘点被提层列内的**就地（非 portal）浮层**（§2-G）：提层使整列 subtree 移到相邻列之上，
相邻列的就地浮层反向被压，两侧都要过一遍；
④ 不写第三方节点的 z-index；与其他插件的层级冲突只可能经由类形状认领发生（§2-G）。

### U. 状态所有权与持久化真相（v0.4.0 批次，六种故障模式）

**症状**：设置在会话内正确、重启后回跳；列表项复活；文件名与内容对不上；超大上传静默无操作。

| 故障模式 | 检查路径 |
|---|---|
| 浅拷贝别名：失败路径返回的 shallow copy 被调用方原地增删，污染模块级默认 | 返回嵌套结构一律 `structuredClone`；拿到引用即可能成为写入者 |
| 缓存与磁盘分叉：写失败后按 mtime 的内存缓存仍声称已是最新 | 缓存有效性的唯一真相是磁盘；写前丢缓存，重试成功后再建立 |
| 名称 ≠ 内容：按文件名收养的杂散文件错标 MIME（woff2 被当 ttf 服务） | 类型判定的唯一真相是字节（魔数嗅探），结论落盘 |
| 输入未验：裸字节上传跳过内容校验 | 与 URL 下载、字体上传共用同一条魔数围栏，拒绝时回传原因 + 限额（§2-K） |
| 竞态碰撞：同一毫秒生成的文件名互相覆盖 | 并发生成的名字加随机后缀 |
| 内存态未回写：手动激活只推进内存游标，刷新回跳 | 凡"推进状态"的调用点都走服务端 read-modify-write 落盘 |
| 状态与对象不绑定：一个槽位被下一张图/会话覆盖，切回原对象不还原 | 状态键必须取自对象**内容或稳定 ID**，不能取会被复用的路径 / URL / 文件名 |

实例全部出自 `50cdb5a`（v0.4.0）。防线：`scripts/smoke.mjs` 的落盘往返断言 +
每种模式各一条负路径用例。

**实例（v0.5.1，issue #42）**：背景编辑器只存一份 `bgState`，而轮换把每张池图都拷进同一个
`wallpaper.jpg`、对外也只有一个 serve URL —— 换图必然覆盖上一张的构图，切回不还原。修法是把状态
键改成**壁纸字节的 SHA-256 前缀**（`src/index.ts: activeWallpaperKey()`，按 mtime+size 缓存），
`read` / 上传 / URL / 轮换四条返回都带 `wallpaperKey`；客户端 `cfg.bgStates[key]` 存每张图的构图，
`adoptBgStateFor(key)` 在换图时恢复。四条必须一起看的边界：① 升级迁移只能用**未轮换**的那次
boot 把旧单槽收养给当前图（`serverRotated` 为真时旧槽属于上一张图，seed 会张冠李戴）；
② 键是内容不是位置，A→B→A 必须命中同一键；③ 状态是展示状态，**不进 `ProfileAppearance`**
（那只是颜色/表面参数），v0.5.6 起由独立的 `ProfileEntry.background` 保存；它仍须走完 §2-A
的宿主半与客户端两处白名单和 `smoke.mjs` 断言；
④ **还有第五条换图路径**：`importTheme` 换的是整个配置 + 壁纸字节，却没有任何返回带着新图的键
（`persistWallpaper` 是 fire-and-forget）。它调 `adoptConfig()` 换掉 `bgStates` 之后，内存里绑着的
仍是**导入前那张图**的键，此时编辑器提交会把新图的构图记到旧图名下——旧图切回来就是错的构图。
修法：`adoptConfig()` 一并置 `activeBgKey = null`（只解绑、**不**重置 `cfg.bgState`，否则导入带进来的
构图被丢掉），下一次宿主 `read` / 换图再重新绑定。审计这类改动时把 `setWpImageUrl` /
`adoptConfig` 的调用点全数数一遍，"四条返回都带键"不等于"所有换图路径都知道键"
（`state-check.mjs` 的 `a config swap unbinds the stale key` 就是这条）。

**实例（v0.5.6，issue #49）**：命名 Profile 过去只保存 `ProfileAppearance`，切换配置不会切换壁纸。
图片/视频字节不能塞进 `theme-config.json` 或每次配置写盘重复携带；修法是按内容 SHA-256 复制到
`profile-assets/`，Profile 只存安全文件名、类型、构图和生成背景参数。检查路径：保存时从活动槽捕获并
保留内容名；切换时由宿主把资产复制回活动槽；删除/覆盖后按仍被 Profile 引用的文件名清理；主题导出
嵌入唯一资产并随 v4 导入恢复；旧 Profile 没有 `background` 时仍只恢复外观，不得突然清掉当前壁纸。
`scripts/smoke.mjs` 覆盖捕获、清空/恢复、清理、导入恢复、元数据往返和路径穿越负例。

### V. 跨插件令牌所有权 —— 别的插件的表面也吃我们接管的令牌

**症状**：装某个第三方插件后，它的一块表面整体透明化、文字与底下滚动内容叠在一起；本插件的滑块表里没有任何一条规则指向它。

**根因模式**：我们不改 `background`，改的是**令牌**（`body{--dsw-alias-bg-base:var(--dsh-any-op-bg)!important}` 等，§2-A / §2-I）。凡是从这些宿主令牌取色的表面——**不管它属于宿主还是属于另一个插件**——都会跟着滑块变透明。第三方插件按"这个令牌恒不透明"的假设画的底板，在我们的默认值（`opacities.bg = 0`，全新安装什么都不画）下就什么都不画了。

**实例（v0.4.2）**：dsh-better-display 的吸顶总结栏。它的四条车道（`Reader.module.css:13 / :17 / :558`）全部 `background:var(--dsw-alias-bg-base)`，还特意把 `backdrop-filter` 关掉（`:538`、`:546`）——因为它原本靠不透明底板遮住滚过去的正文。`--dsw-alias-bg-base` 正是「主界面」透明度接管的那个令牌 → 底板消失 → 总结栏文字与正文重叠。

**实例（同一族，走的是另一条路）**：dsh-memu 的新会话询问弹窗拿 `background:var(--dsw-alias-bg-base, #fff)` 当底板（`dsh-memu/lib/client.js` 的 `S.modal`）——同一个令牌、同一个默认 0，于是整个弹窗什么都不画。这次**没有**加 `THIRD_PARTY_PINS` 行，而是补进**语义类豁免臂**：`applyExemptDefaults` 早就为宿主的确认弹窗钉住 layer/menu 令牌（`wallpaper.ts:1367-1369`），却**漏了地面令牌**——结果对话框的卡片不透明、它脚下的页面地面却照样跟着「主界面」滑块消失。现在 dialog 那条臂单独带 `--dsw-alias-bg-base` 字面量（`:1401-1402`），行菜单与 install registry 两条臂不带，卡片滑块照旧管得到卡片。

**检查路径**（新增/改动任何被接管的令牌，或接入任何会画表面的第三方插件）：

1. **谁在读这个令牌**：`grep` 宿主安装产物 **和 `~/.dsh/profiles/<档>/node_modules/` 里各第三方插件的产物表**（第三方插件的 CSS 以它 `lib/client.js` 里的内联字符串为准，与 `src/` 逐条对照；哈希前缀每次构建都变，`EiJPLW_` 与 `fSkBFq_` 是同一逻辑表的两个构建）。只 grep 宿主 = 漏掉这一整类。
2. **它有没有自己的对策**：dsh-better-display 有 `data-reader-glass`「皮肤模式」（`store.ts:52` 默认关）——它自己把底板撤成 `transparent` 并把水洗挪到按钮上（`:585-598`、`:602-609`）。**已带对策的表面不要再替它决定**，用 `:not(它的对策标记)` 整条排除。
3. **钉值怎么钉**：在**绘制元素上就地重发那个令牌**，不要改 `background`——元素自身的声明恒胜 `body` 上那条 `!important` 的**继承**值，所以不需要 `!important`（§2-E「同令牌 + 同选择器 + 同优先级」那条在这里不适用，因为对手是继承不是声明）；令牌也保证不会退化成 `var()` 指向未写属性（§2-E 自引用回退那条）。但**不要为了省事把 `box-shadow` 缝隙底板一起留着**：不透明时同色补漆看不出来，20% 之下每一处两块底板交叠就变成 0.2+0.2 的深色带——v0.4.2 第一版就是这么留下三条缝的。
4. **多条吸顶带要合成一块，不要各画各的**：找那个"今天什么都不画、盒子正好覆盖整叠带"的元素当唯一绘制者（这里是 `.turnStickyLanes`：`:27` 无 background，`:556` 已把两个孩子压成 `position:static; z-index:auto`），其余表面一律 `background:transparent;box-shadow:none`。要吃掉上方那条带：`padding-top: X; margin-top: -X`，并把 `top` 同步减去 X —— 内容一格不动，只有绘制范围长出去了（实测：开关前后 column 高度与首段 `top` 完全一致）。**能不能合并由 z 阶梯决定**：工具栏道 z-7 在包裹层 z-6 之上，所以它的文字仍画在我们的板子上面，可以吞；实时折叠行 z-5 在之下，吞它就等于把它的文字盖掉（试过、量过、撤了）——所以那种状态留两块相邻的板。
5. **颜色仍要跟主题，只有密度钉死**：字面量取自 `paletteTokens() ?? readHostOpacityTokens()`（与 `applyExemptDefaults` 同一入口、同一个 funnel 调用），解析不到就**一条都不发**。
6. **磨砂能不能压在它身上**：照 §2-F 三宗罪逐个数——它有没有就地（非 portal）浮层、有没有 `position:fixed` 后代、展开体是不是它的后代。dsh-better-display 的展开体是车道的**兄弟**（`Reader.tsx:663` vs `:648`），diff 面板是 in-flow `static` 行（`DiffPanel.tsx:109`），定位后代全是自包含对（`.think`/`.thinkText`、`.numberRoll*`），图片预览走 `<dialog>` 顶层 → 可以压。它自己的产物表里就有 `backdrop-filter:blur(12px)` 挂在这些 sticky 车道上，Chromium 认这条。
   **磨砂要糊得住东西，得有一整块够高的盒子**（v0.4.2 实测，同一页同一滚动位，量水平边缘能量）：逐条各画各的 40px 小盒时代，钉上滑块后 edge 3.04→**4.52**（不降反升——20% 底板把对比抬高了，模糊全落在边缘衰减区，等于没糊）；合并成 120px 一块后 edge 3.61→**0.70**，与"同样 20% 底板 + blur(30px) 的 fixed 对照"（**0.73**）吻合，而"同样 20% 底板、不磨砂"的对照是 **3.58** ≈ 无遮挡 3.81。结论两条：**底板单独什么遮不住，磨砂才是承重的**；而**磨砂要生效，盒子必须合并**——所以 §2-V 第 4 条不是审美，是功能。判据用边缘能量而不是看截图，是因为截图会被"测完开关序列后停在 OFF 再截"这类自摆乌龙骗过去（真发生过）。
7. **识别只用结构标记，并证明它不撞宿主**：新选择器里的每个属性名都要在宿主安装产物里 grep 一遍（`grep -rl --include=*.js` 跑遍 `versions/<v>/node_modules/.pnpm` 的 97 个 `lib/client.js`），0 命中才允许写进规则；同时优先用**对方自己也在用的**标记（它内部 `closest('[data-dsh-better-display]')`，所以那名字是它自己的契约）。改名即失效 = 保持对方原样，这是特性不是缺陷（§2-E CSS Module 那条）。
8. **整钉一张表，开关一撤到底**：合并后的几何（`padding-top` / 负 `margin-top` / `top`）、磨砂、底板字面量**全部写进 `style[data-plugin="…-third-party"]` 这一张动态表**，不进 `buildStaticStyles()`。原因：`「保护第三方表面」`关掉时必须能整张撤下——静态表里留一半、动态表撤一半，会留下"几何还在、颜色没了"的半截状态。静态表是本插件与**宿主**的契约，第三方兼容不属于它（`styles.ts` 里那条注释就是这条）。
9. **检测自动、保护登记**：`src/client/third-party.ts` 开机扫 `head` 里所有 `style[data-plugin="<包名>"]`（第三方插件挂自己表的通用约定），把读了 `OWNED_TOKENS` 的点名进日志——已登记的一行说明，未登记的 `console.warn` 并邀请把该行发过来。**不要**把未登记的表面自动钉值：猜别人哪块该亮就是 §2-G 那条有代价的启发式。加一个插件 = `THIRD_PARTY_PINS` 一行 + 它的 CSS。
10. **兼容开关不进外观快照**：`protectThirdParty` 是行为开关（同 `fontEnabled`），**故意不写进 `ProfileAppearance` / `currentAppearance` / `applyAppearance`**——换一套外观不该顺手改变另一个插件的画法。它仍要走完 §2-A 的宿主半三处 + 客户端两处 + `smoke.mjs` 断言（含"非布尔值塌回默认"，别把 `"false"` 字符串当成真）。
11. **钉值本身零运行时**：那张表由 `applyWp` / 开关两处直接写，**没有**为它设的 observer、不向对方 DOM 写任何节点/类/属性、也不需要读 `getComputedStyle`（密度来自我们自己的调色板入口）。因此 §2-O 的 teardown 只有一件事：`teardownWp()` 撤表。开机自检**才**是那个观察者——它订阅 `head` 的 childList（§R：只在新出现的 `style[data-plugin]` 且非自家表时重扫，实测 6 次无关 head 变更 0 重扫、1 次迟到插件表 1 点名），退订函数交给 `ctx.effect` 回收。两者别搞混：*检测有观察者，保护没有*。
12. **能按语义钉的就不要按名字钉**：主题插件不可能枚举未来的第三方，所以 `[role="dialog"][aria-modal="true"]`（`wallpaper.ts:1382`）这类**宿主自己定义的语义**优先——语义臂是本插件与**宿主**的契约，可以留在 exempt 表里（第 8 条"开关一撤到底"的理由管不到它：它从来不受 `protectThirdParty` 约束）；按包名点名的兼容才走 `THIRD_PARTY_PINS` + `-third-party` 表。**每条臂各有自己的令牌清单**，动一个被接管的令牌就要逐条臂问一遍"这条的清单里有没有它"——`bg-base` 正是从 dialog 臂的 layer 清单（`:1367-1369`）旁边漏过去的：对话框的卡片钉住了，它脚下的地面却继续跟着滑块消失。
   **两个配套事实**：① dialog 臂的识别条件是 `:not([aria-labelledby])`（它靠这一点与 `SETTINGS_PANEL_SEL`（`:335`）区分确认弹窗和设置面板），所以第三方弹窗必须用 `aria-label` 而不是 `aria-labelledby`，写了就掉出豁免；② 第 1 条的扫描只认 `style[data-plugin]`，而 dsh-memu 的表挂的是 `data-dsh-memu="ui"`——**扫不到 ≠ 不存在**，语义臂就是这类"没打约定标记"的插件唯一的兜底。

13. **登记 ≠ 钉住；反馈闭环必须长在 UI 里**（issue #34 / v0.4.4）。一条「未登记」日志只是
    自检在工作，不是 bug——但生产构建不开 DevTools、渲染控制台也不落盘，"请把开机日志这一行
    发给我"等于要不到的反馈。三件事要一起做：
    ① 诊断行由 `third-party.ts: diagnosticLine()` 生成，带 `host.version` / `channel` /
    `protectThirdParty`；设置卡片逐行列出包名、状态、令牌，并给「复制」按钮 + 剪贴板不可用时
    可手选的文本框。日志模板里请用户"贴到 issue"的措辞也要同步改成指这个按钮。
    ② 加一个插件 = `THIRD_PARTY_PINS` 一行 + 它的 CSS，**但 `mode:'reviewed'` 是合法的第三种
    答案**：`dsh-better-sidebar` 的 `.pane` 整块面板正是「主界面」滑块要调的东西，钉死它等于
    把滑块从用户手里拿走（第 2 条"已带对策的表面不要再替它决定"的另一形态）。卡片与开机日志
    必须说"已核对、故意不钉"，**不能**渲染成 `已钉住`，也不该再向用户要同一份报告。
    ③ 小而自足的浮层 / 按钮（dshmarket `[data-dsh-market-root] [class*="_opPanel"]`、
    dsh-update-checker `.dsh-update-btn,.dsh-plugin-btn`）只需**一条令牌重声明**，不需要第 4 条
    的合并几何、也不需要第 6 条的磨砂：没有吸顶带、没有底下滚过的正文。四个选择器名在
    `0.2.2-rc.1` 的 98 个 `lib/client.js` 里 0 命中（第 7 条）。所有臂仍写在同一张
    `style[data-plugin="dsh-any-background-third-party"]` 里，`applyThirdPartyPins()` 是唯一
    写入者；开关关闭、boot 未取到颜色时整表撤下（第 8 条 / §2-E）。
    **本次未做**像素级模糊 / 遮挡 A/B：真机只验到加载、RPC、自检日志与令牌落位，报告里必须
    写明这一层没测，别把它说成观感验证。

**同线内也可能"值变了、答案没变"**（0.2.2-rc.1 真机核对）：菜单底板
`#f8f9fa94`/`#43454a73` → `#fcfdfeb3`/`#303136a3`、`--dsw-font-family` 收成单条 var、
`--dsh-dockkit-float-top` 不再发出，但适配层只读**令牌名**与**结构标记**，三条都是注释里的
证据字面量、不是规则输入。把这样的构建升 `exact` 之前必须逐个产物核"规则输入掉没掉零"，
并把变动的证据写进该目录的注释——只写"同线所以一样"就是让旧目录替它没读过的 tag 作证（§2-D）。

### W. 设置壳与公开插槽（v0.5.5 / RC2）

宿主的 `settings.section.icon` 按 section id 提供图标。不要在导航中按文字查找并替换 DOM；
旧做法会漏掉图标，并随翻译或壳结构失效。最低支持的 `0.2.2-alpha.2` 没有该插槽，保留宿主
默认图标即可。共享样式按打开的表面计数，最后一块卸载时清理；同一主题页内切页不得重复挂载。
默认主题的 `brand-text` 可能与 `brand-primary` 相同，前景色用实际底色的对比色，不能假设名字
代表相反颜色。窄屏用容器查询让五项导航换行且全部可点，不能隐藏标签或横向裁切；双语都要量。
`prefers-reduced-motion` 下保留延迟仍会切页空白，应同时清延迟与过渡。回归走设置宽度 fixture
（四个宽度、双语、明暗填充对比度）与真实宿主开关往返；模拟加载不等于完整宿主测试。

---

## 3. 改动 → 必查映射

| 你改了这个 | 必须同时检查 |
|---|---|
| 任何配置键（增/改名/改默认） | §2-A 五处 + `scripts/smoke.mjs` 断言 + `utils/presets.ts` 是否要带 + i18n 标签 + `ProfileAppearance`（要不要进 Profile） |
| 一条 CSS 规则（`wallpaper.ts` 常量） | `styles.ts` 里的**位置**（谁该赢）、优先级、`0` 与"未设置"两种取值各画出什么（§E 第 2 行） |
| 认领 / 标记逻辑 | 单一持有者摘除、空态排除、portal 与就地两种形状、误认领邻居（dockkit / antd / 输入位）、teardown 能摘干净（§O） |
| 磨砂（任何 `backdrop-filter`） | 是否压在宿主部件上（三宗罪）、模态撤隔离、`0` 的语义、宿主同名令牌是否被覆盖；磨砂列若带提层（`dab-part-blur-side`），overlay(z-20)/模态豁免（z-index 与 isolation 同进同退）/portal 层的次序要逐个核对（§2-F v0.4.2）；行内代码还要覆盖跨行正文、单行胶囊与 compact，保留 alpha / 描边及块级磨砂（PR #44） |
| 版本事实（新宿主） | §C 五处（含 `pnpm-lock.yaml` 的 importer `specifier`，漏了它 release 会发得出但 npm 发不出去）+ §D 三处（跨线另开目录见 §D）+ `dshReleases` + README 兼容性段 + `npm test` 第 8 步的门禁机检；用 dshmarket 解析器核对短范围与 `dsh-home-paths` 依赖 |
| 被接管令牌的语义（`--dsw-alias-bg-base` / `-layer-*` / `--dsw-specific-*`），或新接入一个会画表面的第三方插件 | §2-V 十二条：grep 遍宿主**与已装第三方插件的产物表**找消费者、对方自带对策（glass）就排除、钉值钉在令牌上而不是 `background`、多条吸顶带合成一块（合并与否由 z 阶梯决定）、颜色跟主题只有密度钉死、磨砂能否压在它身上按 §2-F 逐个数、选择器每个名字都要 0 命中宿主才算数；**外加第 12 条**：三条豁免臂（dialog / 行菜单 / registry）各自的令牌清单逐个核，能按语义钉的不要按名字钉 |
| 滑块 / 选择器 UI | `onInput` 与 `onChange` 两条路径都落值；`metaRev` 订阅；禁用态与越界值；双语标签 |
| 任务状态高亮（issue #45 后续需求） | 配置 / Profile / 预设共享归一化；预览只写 CSS 变量，提交才同步 metaRev 与保存；原生前导状态点切换无需 observer；已读 / 处理通知后撤销；核对搜索行真实标签；强度 0 与卸载清十个变量；真实 alpha / 合成像素、用户壁纸与移动抽屉浮层回归 |
| 取色 / 明暗 | 强制方向 × 主题色明度 × 壁纸 verdict 的 2×2×3 组合；无主题色分支；皮肤注册（§N） |
| 轮换档位 / 池语义 | 数学只改 `src/shared/rotation.ts`（§0）；给轮换接**新调用点**时逐个数一遍推进者——服务端 `read`、客户端 tick / boot 回退 / 启用开关 / 手动按钮——`reload` 档 `rotationDue` 恒为 true，多接一个就多一处"每次都切"（§2-H v0.4.1） |
| 上传 / URL 拉取 | 上限与错误回传、MIME 落盘、`revokeObjectURL`、失败不留半个槽位 |
| 新增 z-index / 提层 | §2-T 阶梯核对：提层上限、dialog 豁免同进同退、被提层列的就地浮层盘点、body 级 portal 次序 |
| 状态"推进"类改动（游标、缓存、收养） | §2-U 所有权核对：真相在磁盘还是内存、深拷贝、魔数而非文件名、写失败路径 |
| 给"某张图 / 某个会话 / 某个工位"存展示状态 | 键取内容哈希或稳定 ID（§2-U v0.5.1）；**逐个数一遍换图路径**，每条都要拿到键，拿不到就解绑而不是沿用（`importTheme` 是漏网的那条，§2-U ④）；boot 的自动推进（`serverRotated`）不能用旧槽 seed；不进 `ProfileAppearance` |
| 任何**按 DOM 标记遍历其它插件**的逻辑（如 `third-party.ts` 的扫描） | 必须在**真宿主页面**量过：宿主自己给每张表打 `data-plugin`（实测 157/172 张是 `@deepseek-ai/`），先判命名空间再截断、再聚合；mock 只会给你一张表，永远测不出来 |
| 新增运行时文件 | `package.json` 的 `files` + `exports`（§0） |
| `lib/` | 一定要 `npm run bundle`，产物和源码同批提交 |
| 壁纸层或宿主根背景 | §2-M issue #46：早/晚注入的 `#root!important`、图片/视频/生成背景像素、空槽与卸载恢复都要检查；清理规则由实际壁纸层存在与否控制 |
| 命名 Profile 的背景 | §2-U issue #49：资产按内容寻址且不写进 config；捕获→切换→删除清理→导出/导入全链路；旧 Profile 无背景字段时保持当前壁纸；图片、视频、生成背景三类都要过 |
| `THIRD_PARTY_PINS` 新增一行 / 改 `mode` | §2-V 十三条：先 grep 宿主与第三方产物找令牌消费者、选择器名 0 命中；`reviewed` 行不得渲染成「已钉住」；所有臂仍写进同一张 `-third-party` 表，开关一撤到底；诊断行复制入口要在设置卡片上可用 |
| `LiveSlider` 或任何滑块 UI | 数字框与 range 用 imperative 双向同步（不进 React 渲染路径）；空值不提交、越界收敛、`onBlur` 回填；新增 timer 要有 teardown（§2-O） |
| 设置卡片 hover 高亮（issue #33 ②） | 目标节点只能来自本插件规则里已有的 `data-*` 标记 / 运行时标签，或 `partHighlightElements()` 返回的**同一批**三列节点，不许猜哈希类名；只画 `fixed` + `pointer-events:none` 的描边层，不写宿主节点、不碰第三方 z-index（§2-G / §2-T）；`showHighlight` 返回 0 要在卡片上说"当前页面没有该区域"，别画猜测的框（有些表面要打开对话才出现）；位置更新用捕获阶段 `scroll` + `resize`，不挂 rAF（§2-H）；离开设置页必须 `hideHighlight()`（§2-O）。**配色复用 `rScheme()`（强制方向 > 主题色明度 > 壁纸亮度判定）并取反色**：`--dsw-alias-brand-primary` 取自壁纸，换主题色就和背景同色；固定强调色（琥珀）遇到同色壁纸照样撞，且用户嫌难看。所以暗界面铺白色半透明板、亮界面铺黑色半透明板，标签同步反色，全程纯中性黑白。`showHighlight(..., tone)` 的 tone 由 `InterfacePage` 每次悬停传 `rScheme()`，纯 DOM 模块不引业务依赖。**2.4s `ease-in-out` 无限缓慢呼吸**（只动填充伪元素的 opacity 22% ↔ 100%，不是一次性闪现），虚线和标签保持静止；`prefers-reduced-motion` 退化为静态；再加近白 `border` + 近黑 `outline` 两条虚线（outline 画在 border box 外，不与 `::before` 那样因包含块是 padding box 而重叠）。动画只是装饰：不用 fill-mode，页面不绘制时静态填充仍在（§2-H）。**嵌套目标只保留最外层**，否则多个半透明板叠加成不透明一坨。验法：§4.2 打成 IIFE，在 file:// 页里量 left/top/width、去重、未连接节点、双层 hide、`[parent,child]` 只出 1 个 box；分别传 `tone=dark/light` 量 `getComputedStyle(box,'::before').backgroundColor` 应为白 / 黑、标签反色、`animationName` / `iterationCount=infinite`，并算 Rec.709 亮度差（暗底白板 `0.243`、亮底黑板 `0.240`；方向选错只有 `0.015` / `0`；琥珀壁纸白 / 黑板 `0.067` / `0.178`）。**CSS 写在 backtick 模板字符串里：注释中不要出现反引号**，否则会截断字符串（`TS1005`） |

---

## 4. 四条测试路径：能证明什么

0. **宿主源码核对** —— 固定 tag 与 commit SHA，沿插件使用的服务 / 导出 / CSS 读到调用点，
   然后只对本插件声称的事实做集合差：`--dsw-*`/`--dsh-*` 令牌、`[class*="_…"]` 类名局部段、
   `data-slot` 键、`z-index` 数值、`backdrop-filter`/`isolation`、`data-*` 标记。
   顺带把本插件使用的**每个选择器字面量**在每个被引用的 tag 源码里检查。
   当前自动浏览器 fixture 遍历 `SUPPORTED_RELEASES` 中的 15 个受支持 tag，不访问已淘汰版本。
   *不能*证明：完整宿主启动、视觉观感或原生桌面行为 —— 那仍然需要独立运行验证。

1. **`npm test`（真实插件宿主半侧 + 模拟宿主上下文）** —— 能证明"配置真的落盘、真的读回、Profile 真的带"。
   它用一个临时 `DSH_HOME` 起真实 `lib/index.js` + 真 HTTP，不触碰本机 `~/.dsh`；
   `ctx` 是测试替身，不是完整 DSH 进程，不能把这项测试称为真实宿主启动 / 门禁集成测试。
   `compat-check.mjs` 另从真实 `channel.ts` 检查已登记版本的 exact 路由、未知版本回退，以及声明清单一致性。
   *不能*证明任何视觉 / CSS。

2. **浏览器 mock（file:// 页 + 真实生成样式表）** —— 把 `buildStaticStyles()` 和宿主安装产物里的
   CSS 原文装进同一页，用 `getComputedStyle` 量 computed 值。做法：写一个临时 entry 引
   `styles.ts` / `header-tag.ts` / `wallpaper.ts`，`npx rolldown <entry> -o out.js -f iife -p browser`
   打成 IIFE 再在 mock 里调用 —— 测的是**真代码**，而非复制副本。
   能证明：层叠胜负、令牌是否落到 `.material`、类名形状是否匹配、认领后属性是否写上。
   **不能**证明：像素遮挡、模糊的观感、任何需要绘制的东西。
   已知环境限制：内置浏览器视口 0×0 且 `visibilityState=hidden` → 截图 / `elementFromPoint` 不可用，
   **rAF 不触发**（要么先把 rAF 换成 `setTimeout`，要么像 v0.3.9 那样让代码不依赖绘制）。
   无内置浏览器时，headless Chrome 的 `--dump-dom` 可替代：把结果写进 DOM 再读取，可覆盖
   本路径的全部用途（v0.4.2 审计即以此完成）。
   新增的可选 `node scripts/compat-browser-check.mjs <宿主源码目录> <输出目录> [before-wallpaper.ts]`
   读取注册表中的各 tag 布局 CSS，用独立 Chrome 和插件真实函数检查列定位、抽屉层叠、模糊清理。
   宿主 checkout 的 `apps/web` 需已装 Playwright / lightningcss。默认验证当前代码的 PR #44 行为回归；
   可选修复前源码只用于临时 bundle 对比，不会覆盖工作树。截图与数值写入指定目录，固定用例的
   像素对比能验证其正文遮挡恢复，不能推广为完整宿主 / 原生桌面测试。
   **mock 覆盖不到的两类**（v0.4.2 都是先过了 mock、后在真宿主上才抓到的）：
   ① **页面上同类节点有多少**——mock 只挂一张宿主样式的表，真实 `<head>` 里是
   **172 张 `style[data-plugin]`，其中 157 张属于 `@deepseek-ai/`**：任何"按标记遍历第三方"
   的逻辑，成本与误报只有在真页面才量得出来。② **名字截断 / 归一化的顺序**——
   `'@deepseek-ai/x'.split('/')[0]` 得到 `@deepseek-ai`，之后再拿 `startsWith('@deepseek-ai/')`
   去判宿主就永远不成立；判定必须在截断**之前**做。

3. **真机 `dsh web`** —— 唯一能证明"用户拖这个滑块，那块表面真的变了"。
   ```powershell
   # 将 HOST_ROOT 指向 launcher 安装根目录，并为隔离 profile 配置临时 DSH_HOME 和本地插件链接
   $HOST_ROOT = "<launcher-root>"
   Set-Location $HOST_ROOT
   # 使用该隔离 profile 配置的启动命令；不要启动日常 profile
   <isolated-profile-launch-command> --no-open --port <free-port> *> web.log
   # web.log 里那行 "dsh web: http://127.0.0.1:<port>/?token=…" 才是可访问地址（裸访问是 401）
   ```
   纪律：① 优先用临时 `DSH_HOME` 与独立 profile 链接本地插件（PR #44 在 `0.2.2-rc.5` 上已走通），
   完全隔离真实主题配置；若使用用户目录，测前备份 `~/.dsh/.dsh-any-background-data/theme-config.json`，
   测后逐字节还原并核对（**拖滑块就是改用户配置**）；② 只终止**自己**启动的端口进程；③ 服务端 9ms 有响应而 CDP 全超时 =
   浏览器标签页卡死，不要误判为插件死循环（与已提交版本做 A/B 可以区分，v0.3.9 即以此排除）；
   ④ 要看改的是哪张表，读 `style[data-plugin=…]` 系列（§0 末行）。
   页面内交互（悬停出 tooltip、拖滑块）可用独立 headless Chrome + CDP（`Input.dispatchMouseEvent`）
   驱动，v0.4.2 的真机 A/B 即以此完成。

4. **桌面版** —— Windows 专属行为（条带、原生按钮区、`--dsh-frame-chrome-top`、app-region）
   只有桌面壳能验。**无法自动化时必须在报告里明说"这条我没跑过"**，不要拿 web 的结果代替。

**事实来源优先级**（写适配 / 查结构时）：宿主源码对应 tag > 安装产物里的 CSS 原文
（`versions/<v>/node_modules/.pnpm/@deepseek-ai+dsh-client-ui-*/…/lib/client.js` 内联字符串，
哈希类名以这里为准）> 规范文档（MDN）> 推断。子代理 / 工具给出的"宿主有这个东西"必须自己 grep
一遍再动手 —— 本仓库曾出现宿主 API 与文档路径被工具凭空生成的案例。

---

## 5. 红线（每一条都对应一次已发生的返工）

1. 不在样式 / 逻辑代码里比较版本号；只问 adapter。
2. 保持 `0.2.2-alpha.2` 至 `0.3.0` 的明确边界；预发布线显式起算，修改边界须同步宿主、npm、市场、文档与 lock。
3. 不把 `backdrop-filter` 直接压在宿主部件上。
4. 不发指向未设置变量的声明（宁可不发）。
5. 不为了"看起来对"引入会改变部件状态的门控（`:has()` 撤霜那类）。
6. 不替宿主的盒子决定 `position`；要垫层就按 `setBlur` 的守卫式内联写法。
7. 不碰共享 `/api` 通道；不拿 `localStorage` 当唯一持久化。
8. 不提交未重建的 `lib/`；不漏 `npm test` 的新键断言。
9. 不猜宿主结构；引号里必须是读过的 `文件:行`。
10. 报告里不把"没测"说成"测过"。

### 5.5 git / 发布纪律

- 只提交本次改动相关文件，**不用** `git add -A`；提交前 `git status` 复核没有 `tmp-*`、壁纸、
  `theme-config.json`、日志。
- 已推送的提交不 amend、不强推；要改就新提交。
- 版本三连：`package.json` version + changelog（两份 README）+ 提交主题里的版本号必须一致；
  发 release 时标题与提交主题对齐（历史 tag 不全，不得假设每个版本都有 tag）。
- 推送 / 发 release / 关 issue 属于对外动作，未获明确指示不做。

---

## 6. 维护本文件

每修完一个**新类型**的 bug，必须回来做三件事，否则同类问题一定会再犯：

1. 在 §2 增/补对应类别：症状、根因模式、检查路径、带出处（commit 或 issue 号）的实例。
2. 能自动化的补一条断言：配置类进 `scripts/smoke.mjs`，CSS / 层叠类进 §4.2 的 mock 流程。
3. 若新增了"改 X 必查 Y"的关系，补进 §3 表。
