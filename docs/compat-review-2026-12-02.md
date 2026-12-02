# 2026-12-02 Issue、PR 与宿主兼容核查

本轮结论：PR #44 已于 2026-12-02 22:59:18（北京时间）通过合并提交合入远端 `main`，保留原作者 `Veryyoung957` 的提交。合并提交为 `974550ca85a1c888313e1648f5173ae734157c67`，合并前锁定核查的 head `115f25c4934dd465bb38cfcdc7fd8fd1bb4d6879`。`0.5.2` 发布提交在此基础上收录宿主兼容性更新、补充回归与双语版本记录。用户于 2026-12-03 授权复查通过后提交、推送并打 `v0.5.2` 标签；npm 发布由标签工作流执行，最终状态以 Actions 和 npm registry 为准。

## 核查基线

| 项目 | 基线 |
| --- | --- |
| 插件仓库 | `Tkingxiao/dsh-any-background`，本地 `D:\Code\dsh-plugin\dsh-any-background` |
| 插件起点 | `c7729ec8dc3dd6d37796a3bfd4c52ea4156dfbeb`，版本 `0.5.1` |
| 宿主源码 | `D:\Code\deepseek-harness`，`841f76d3c51966375ebed9b25512ebce4ac02079` |
| 对应宿主 tag | `dsh-v0.2.3-alpha.3` |
| 最新 GitHub 预发布 | `dsh-v0.2.3-alpha.3`，2026-11-28 12:36:49 UTC；由 releases API 核实。默认 `gh release view` 不返回此预发布，不能据其 “release not found” 判定没有版本 |
| Issue 总览 | 40 个实际 issue：#43 开放，其余 39 个关闭；PR 单独计数 |
| PR 总览 | 首次审核时 4 个：#44 开放；#37、#31、#25 关闭且均未合并；本轮验证后 #44 已合并 |
| 本地工具 | Node 24.15.0、pnpm 10.32.1、Chrome 158.0.8127.88 |

状态与讨论通过 `gh issue list/view`、`gh pr list/view` 和 GitHub API 读取，宿主行为以对应 tag 源码为准。关闭表示讨论状态，不代表本轮已重新复现并证明修复。

## PR 评估

### #44：已合并，另在本地补齐回归与记录

原始 PR：[修复行内代码跨行磨砂遮挡](https://github.com/Tkingxiao/dsh-any-background/pull/44)。核查 head 为 `115f25c4934dd465bb38cfcdc7fd8fd1bb4d6879`，base 为本地起点；4 个文件、28 行新增、13 行删除。

实际修改：

1. `src/client/wallpaper.ts` 的 `PRODUCED_RULE` 不再对 `:not(pre)>code` 施加 `backdrop-filter`，并删除不再需要的 compact 变体豁免。
2. 保留行内代码背景的 `color-mix` 透明度调制，以及 `STROKE_RULE` 的产出物描边分组。
3. 新增两个 bundle 字符串正则断言，并重建 `lib/client.js` 与 sourcemap。

解决的问题是：第三方内容把行内代码设为 `display:inline` 并允许跨行时，原先的全局磨砂会遮挡代码旁边的正文。原有 compact 豁免只能覆盖宿主的特定容器，不能覆盖所有第三方内容。

**预期效果与取舍**：跨行代码附近的正文恢复可读；普通单行 `inline-flex` 代码胶囊也失去独立磨砂，继续保留可调透明底色。不能假定每个代码胶囊下面都有一张已磨砂的对话卡片，因而这项视觉变化应明确写进变更记录。块级代码、终端等产出物仍保留独立磨砂。

整合前独立验证使用 PR head 的真实 `wallpaper.ts` 文件，内容 blob 为 `2186ccd7ef1aa1ae03518d8d6954d9f4f968fb79`。当时测试构建临时替换该模块，其余模块来自工作树。随后将同一修复应用到产品源码，并修正注释，避免假定每个行内代码下面已有磨砂卡片；最终回归直接验证当前产品源码。

| 测量项 | 修改前 | PR 后 |
| --- | --- | --- |
| 跨两行的 inline code | `blur(30px)` | `none` |
| 单行 inline-flex code | `blur(30px)` | `none` |
| compact 容器内的 code | `none` | `none` |
| 块级 pre | `blur(30px)` | `blur(30px)` |
| 行内底色 alpha，滑块为 40% | 102 / 255 | 102 / 255 |
| 产出物描边设为 1px | `1px` | `1px` |
| 尾随正文范围内的深色像素数 | 162 | 273 |

截图中，修改前尾随正文开头的 “Readable” 被遮掉，修改后恢复。像素统计只针对固定测试页面，用于证明该用例中的恢复，不是性能指标或所有内容的覆盖率。

整合内容：保留这项小范围修复，补入可复现的浏览器行为回归和双语 changelog。原 PR 的两条正则断言已加入常规 smoke，作为发布 bundle 的快速检查；它们不够独立证明布局、透明度、描边与块级磨砂行为，也容易受选择器顺序影响。`scripts/compat-browser-check.mjs` 默认检查当前代码，另可传入修复前源码重现上述 A/B。原 PR 在首次审核时没有自动检查状态，作者自述的测试通过与本轮独立验证应区分记录。

### 已关闭的三个 PR

| PR | 修改方向 | 当前代码与参考价值 | 建议 |
| --- | --- | --- | --- |
| [#37](https://github.com/Tkingxiao/dsh-any-background/pull/37) | 不透明视图卡片不再挂磨砂，减少视频背景闪烁 | 当前 `applyViewCards()` 已有 `!plain && opacity >= 1 ? 0 : spec.blur()`；解决思路已体现在 0.4.5 后的代码中，原 PR 本身未合并 | 高参考价值，保留为闪烁回归场景，不重复应用 |
| [#31](https://github.com/Tkingxiao/dsh-any-background/pull/31) | 标题栏墨色始终跟随界面文字方向 | 当前 `captionInk` 已支持 auto / theme / white / black；原样套用会改变现有用户选择 | 参考颜色方向问题，不直接移植 |
| [#25](https://github.com/Tkingxiao/dsh-any-background/pull/25) | Windows 标题条逐列复制材质、锚定几何与圆角补齐 | 修改较大，约 742 行；当前标题条实现已有独立的测量、条件写入与清理逻辑 | 可参考材质归属；不要整段 cherry-pick，需原生桌面验证 |

## Issue 可行性与优先级

### #43：可行，建议作为下一项独立功能

[主题色自动切换与按壁纸记忆](https://github.com/Tkingxiao/dsh-any-background/issues/43) 是目前唯一开放 issue。用户希望切图时能固定主题色，并记住每张图手动设置的颜色。

源码原因明确：`src/client/index.tsx` 中 `applyRotationIndex()` 每次激活图片后调用 `adoptWallpaperColor()`，后者提色并覆盖 `cfg.color`；URL 日更也走提色路径。`applyThemeColor()` 对已有颜色本身是保留的，因此仅修改它不能解决轮换主动覆盖的问题。

现有 `wallpaperKey` 是按内容计算的 16 位 SHA-256 十六进制摘要，`bgStates` 已利用它保存构图。可复用同一个键机制保存颜色，但颜色记录应独立建模，避免把构图和颜色的所有权混在一起。

建议语义：

- 提供“切换壁纸时更新主题色”开关，默认保持旧行为。
- 更新开启时，优先恢复该图片的手动颜色，没有记录再提色；关闭时保留当前主题色。
- 明确手动颜色、自动提色和主题档案的优先级，并在异步提色落地前核对当前图片仍相同。
- 配置需同时经过宿主归一化、客户端归一化、保存、导入导出；逐一覆盖轮换、手动选择、上传、URL 刷新、启动时服务端自动推进和主题导入。
- 图片、视频快照和算法背景的颜色所有权需分别定义；不能给所有背景模式强行套同一张图片记录。

复杂度中等，技术可行性高。本轮做评估，不将其夹带进宿主版本适配。

### 关闭 issue 的处理意见

| 议题 | 可行性 / 参考性与本轮处理 |
| --- | --- |
| #42 按图构图与保存时间 | 0.5.1 已实现构图记忆与秒级时间；颜色记忆部分继续由 #43 跟踪。现有状态测试验证 A→B→A、主题导入解绑与时间格式 |
| #41 填充模式编辑位置 | 有独立产品价值，但需要定义 fit / fill 的裁剪与平移边界、预览和保存语义；关闭状态不能当作该能力已实现。本轮未修改编辑器 |
| #39 拖滑块时隐藏设置 | 可行，优先级低于 #43；现有侧栏入口与背景编辑器提供直接观察路径。若实现临时隐藏，须可靠恢复焦点与可见性 |
| #40 上下留白与兼容提示 | 原报告缺少本轮可复现的宿主和布局信息；作为真实宿主 / 桌面回归项保留，不能仅因版本放行就宣称留白已修复 |
| #33、#35 数值输入 / 高亮 / 指定轮换图片 / URL 日更 | 当前已有相关控制与路径；可作为交互回归清单，非本轮宿主差异 |
| #34、#38 第三方表面与会话管理器 | 对第三方表面的归属、识别和可撤销保护规则有参考价值；不按名称盲加全局定位或固定层级 |
| #1、#17、#28、#29 持久化与上传 | 继续核对真实插件宿主半侧的临时目录读写、配置往返和上传内容键；不回退到按端口隔离的 localStorage 持久化 |
| #2、#7、#10、#19、#20、#22 RPC / 注入 / 模块表 / 门禁 | 保留独立 RPC 命名空间、注入边界、根模块兼容入口与不封顶的宿主范围；本轮同步五处版本声明及新增路由测试 |
| #4、#5、#14、#16、#21 背景模式 / 视频 / 区域控制 / 描边 | 当前功能的历史需求来源；不要在版本适配里重新实现一套分组或定位逻辑 |
| #6、#9、#18 主题可读性 / 状态色 / 流光文字 | 新宿主改令牌时的重要回归清单；区分文字与底色，并保留特殊文字豁免 |
| #8、#11、#13、#15、#23、#24、#26、#27、#30、#32、#36 表格、窄屏、标题条、弹窗与层叠 | 高参考价值的历史回归；本轮重新验证列定位、抽屉层叠与模糊清理，其他完整交互及原生桌面场景未逐个重跑 |
| #3、#12 目录收录与反馈 | 不涉及兼容代码；本轮不对外提交目录申请或消息 |

## 宿主版本适配

当前精确登记 20 个已发布构建，复用三份 patch line 适配器：

| 适配器 | 构建 |
| --- | --- |
| `v0-2-1` | `0.2.1-alpha.1` 至 `alpha.5`，`rc.1` 至 `rc.5`，共 10 个 |
| `v0-2-2` | `0.2.2-alpha.2`、`alpha.3`，`rc.1` 至 `rc.5`，共 7 个；没有发布过 alpha.1 |
| `v0-2-3` | `0.2.3-alpha.1` 至 `alpha.3`，共 3 个 |

本轮补齐遗漏的 `0.2.2-alpha.3` 与 `0.2.3-alpha.3`，让它们从同线回退变成 `exact`。原有样式事实仍成立，因此无需为同一答案另建目录或修改版本专用 CSS；独立的产品 CSS 修复来自 PR #44。

### 关键源码结论

| 宿主变化 / 契约 | 源码位置与适配判断 |
| --- | --- |
| alpha.3 抽屉遮罩插到侧栏前面 | `ui-layout/src/client/AppFrame.tsx`；插件按 rightbar 的前两个兄弟找侧栏与中心，遮罩在更前面，不会错认三列 |
| 抽屉侧栏层级 | `AppFrame.module.css` 的 `.frame[data-sidebar-drawer] .sidebarCol` 为 z-71，遮罩 z-70。宿主选择器优先级 `(0,3,0)` 高于插件侧栏 lift `(0,1,0)` 和 dialog reset `(0,2,0)`，无需覆写层级。早先仅按数字怀疑会降到 1 的判断已排除 |
| primitive 源文件搬入 `src/client/` | `ui-primitives/src/client/MenuSurface.module.css` 是旧文件的原样迁移；菜单仍由 z-minus-one 的 material 画底色与磨砂，surface 保持 isolate |
| root / client 模块入口 | `modules/src/client/system.ts` 的 `resolveModuleId()` 优先精确命中，再处理 `/client`；`store/src/index.ts` 保留 client 导出。插件现有根 store require 无需盲目替换 |
| 可选样式隔离 | `ui-renderer/src/client/styles/document-styles.ts` 仍创建 `style[data-plugin][data-path]`；只有 `record.isolation.style` 开启时才 scope。本插件未开启隔离，第三方扫描与全局主题仍适用 |
| 设置槽调整 | `ui-settings/src/client/contract/slots.ts` 新增 general group 结构，但插件注册的是仍然存在的 `settings.section` |
| 主题 / header / dockkit | 当前调用的主题服务方法、header slot keys 和 dockkit DOM 标记保留；适配器继续返回相同表面事实 |
| macOS 全屏侧栏新增填充层 | AppFrame 的 `--dsh-sidebar-fullscreen-fill` 读取已有 `--dsw-specific-sidebar-fill`，后者已由侧栏透明度拥有，无需再加一条固定填充 |
| React 主版本 | `apps/web/package.json` 和 `packages/client/web/package.json` 声明 `^19.3.1`；插件 peer 原先只接受 18，本轮改为 `^18.2.0 || ^19.0.0`，保留锁定的 18.3.1，不整体刷新依赖 |
| 宿主准入 | `boot/app-boot/src/plugin-compatibility.ts`：存在 `engines.dsh` 时只看它，并使用 `includePrerelease:true`；六条 host peer、兼容记录与锁文件仍需同步，避免发布流程漂移 |

版本事实补充写入 `src/host-compat/channel.ts` 与两个适配器注释。同步更新 `engines.dsh`、六条宿主 peer、`dsh.compatibility.dsh`、`dshReleases`、锁文件 importer，保留尾部 `>=0.2.1-alpha.1`。

## 验证与边界

已完成：

1. `npx tsc -p tsconfig.json --noEmit`：通过。
2. `npm run bundle`：通过，已重建跟踪的 `lib/index.js`、`lib/client.js`、`lib/client.js.map`。
3. `npm test`：通过；20 个版本精确路由、未知版本回退、声明清单一致性、配置落盘往返、档案、轮换池、内容键与上传围栏通过。
4. `pnpm install --lockfile-only --frozen-lockfile --offline --ignore-scripts`：通过，没有整体重解依赖。
5. 可选浏览器检查：20 个 tag、49 个布局用例通过。每个 tag 覆盖 1280×800 与 390×844 的普通三列；具备抽屉的 9 个 tag 另测窄屏抽屉。
6. PR #44 整合后的当前源码与保留的旧源码 A/B 通过：跨行 / 单行 / compact / 块级磨砂、40% 背景 alpha、1px 描边及截图回归均符合预期，尾随正文深色像素仍为 162 → 273。
7. 完整 `0.2.2-rc.5` web 宿主：临时 `DSH_HOME`、独立 profile 链接本地插件，真实模块加载、设置页与 RPC 写盘通过。实际侧栏磨砂从 30px 调到 44px；产出物控件调到 45px / 40%，代码块探针为 `blur(45px)`，跨行代码探针为 `none`、alpha 为 102 / 255；模糊设 0 后代码块为 `none`，再恢复 30px 成功。浏览器无脚本错误。代码内容是注入真实页面的受控样例，并非第三方渲染器的完整集成测试。

浏览器检查运行命令：

```powershell
node scripts/compat-browser-check.mjs D:\Code\deepseek-harness <输出目录> [before-wallpaper.ts]
```

输出目录中的 `results.json` 保留测量值，`pr44-after.png` 为当前代码截图；传入旧源码时另生成 `pr44-before.png`。整合前的证据目录：

```text
C:\Users\12997\.codex\visualizations\2026\12\02\01a236e1-31be-7df0-aec9-ce9e9bca8b37\dsh-compat-review
```

整合后的检查证据在相邻 `dsh-pr44-integration` 目录：`results.json`、`pr44-before.png` / `pr44-after.png` 为独立页面回归；`host-results.json`、`host-controls.png` 与 `host-smoke.mjs` 记录真实 rc.5 宿主控件检查。

这些测试的边界：`npm test` 启动真实的插件宿主半侧和 HTTP 服务，但宿主上下文是替身；49 个浏览器布局用例是按实际 CSS 构造的页面。完整宿主仅实测已安装的 `0.2.2-rc.5` web 版，没有启动完整 `0.2.3-alpha.3` 宿主，没有执行后者的真实模块加载 / RPC，也没有执行 React 19 运行时启动、Windows 原生标题栏或 macOS 原生振动材质测试。宿主 checkout 的已安装依赖和旧 lib 也不能直接当作 alpha.3 构建产物使用。

本轮宿主仓库只读，测试使用临时目录与独立 Chrome，未修改用户真实主题配置。

## 2026-12-03 发布前复查

未发现阻塞 `0.5.2` 发布的问题，发布前再次完成以下核验：

- 按顺序执行 `npx tsc -p tsconfig.json --noEmit`、`npm run bundle`、`npm test`，全部通过；三个跟踪的 `lib` 产物已重建。
- `pnpm install --lockfile-only --frozen-lockfile --offline --ignore-scripts` 通过；`npm pack --dry-run --json` 确认版本为 `0.5.2`，仅收录三个 `lib` 文件、patch、manifest、两份 README 和 LICENSE，共 8 个文件。
- 20 个 tag / 49 个浏览器布局用例与 PR #44 修复前后对照重新通过，正文像素恢复仍为 162 → 273，透明度、描边、块级磨砂保持预期。
- 独立 `0.2.2-rc.5` web 宿主再次通过设置控件、RPC 写盘、跨行代码探针、块级模糊及归零恢复检查，无浏览器脚本错误。复测脚本曾因把恢复值写死为 30px 而超时；隔离档案的实际初值为 45px。修正外部证据脚本，先建立固定起点，再按实际初值断言并等待恢复落盘后，重跑通过；此问题无需修改产品代码。
- 发布前远端 `main` 仍为 PR #44 的合并提交，`v0.5.2` 不存在，npm `latest` 为 `0.5.1`。标签推送将独立触发 GitHub Release 与 Publish to npm 两个工作流。
- 宿主源码工作树保持干净；测试输出、日志与隔离配置均在插件仓库外。新增浏览器证据位于上述证据根目录下的 `dsh-release-052-review`，真实宿主证据更新在 `dsh-pr44-integration`。

本节不扩大前述测试边界：完整 `0.2.3-alpha.3`、React 19 运行时和原生桌面渲染仍未实测。
