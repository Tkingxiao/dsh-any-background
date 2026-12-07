# 2026-12-08 issue #45 与 DSH 0.2.3-alpha.4 适配

## 范围与来源

本轮读取 GitHub 未关闭 issue、PR 和最新发布信息，并核对 `D:\Code\deepseek-harness`。唯一未关闭 issue 为 [#45](https://github.com/Tkingxiao/dsh-any-background/issues/45)：应用主题后，当前任务不明显，要求能单独调整高亮颜色。没有未合并 PR。

2026-12-08 核验时，GitHub 最新 DSH release 为 2026-12-05 发布的 `dsh-v0.2.3-alpha.4`；npm `alpha` 同为 `0.2.3-alpha.4`，`latest` / `next` 仍为 `0.2.2-rc.5`。本地宿主 HEAD 为该 alpha.4 tag，提交 `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`。本轮没有修改宿主源码。

## Issue #45 与后续高亮要求

`ui-workspace/src/client/rows/Rows.module.css` 中，当前会话和搜索结果的 selected 与普通 hover 共用 `--dsw-alias-interactive-bg-hover`。插件配色会把它生成低 alpha 值，因此在半透明侧栏与壁纸之上容易分不清。只改变主题色无法独立加强这个状态。

用户进一步明确范围为「已完成任务或者特殊通知任务」。最终采用宿主原生状态：`done` 是完成未读（含手动标未读），`warning` 是待审批 / 计划待审 / 待回答，`error` 是执行错误。完成历史但已读、普通选中、运行中、归档及所属项目不额外高亮。宿主确认已读或处理通知后，状态点变化直接撤销提醒。

新增 `taskHighlight: { color, noticeColor, opacity }`，在「设置 → 主题 → 色彩」分别调节完成色、通知色和共用强度。完成默认柔和绿、通知低饱和金色、错误玫瑰红；通知自定义色同时作用于待处理和错误。自定义值只接受 HEX，三位扩展为六位。旧配置保留颜色与强度、补 `noticeColor:null`。配置、外观档案、六个预设和导出/导入共用归一化。

用户视觉复核后，去掉实心琥珀橙底板：现在是低饱和半透明染色、2px 状态条和随明暗变化的文字阴影。第二次复核指出底色过淡及没有逐图取色，最终强度直接等于真实底色 alpha（默认 32%，截图 45%），不再乘额外系数。文字按主题表面与该 alpha 的合成底色选择黑白；0 恢复宿主绘制。颜色变化与透明变化分开验证，不再用强调色混入不透明底板冒充透明度。

选择器只匹配 `session:` 行直接前导 slot 的 `StateDot[data-state=done|warning|error]`，以及搜索结果 heading 的同一直接结构，避免 hover 卡片 / 行操作的嵌套状态点误触发。搜索结果的真实标签随 tag 可为 button 或 div，fixture 从对应 `Rows.tsx` 读取。实现不新增 observer，不改变布局和层级；拖动只更新变量，提交保存并同步设置入口。强度 0 和卸载撤销样式表与十个自定义属性。

## 新版宿主核对

| 表面 | alpha.3 → alpha.4 结果 |
| --- | --- |
| AppFrame 三列 | rightbar anchor 和三列类名保留；新增 sidebar occupancy 只影响空侧栏宽度，不影响列发现 |
| 移动抽屉 | 打开态从 `translateX(0)` 改为 `transform:none`，避免固定浮层被列的 overflow 裁剪；插件磨砂只挂垫层，保留宿主修复，z-71 / mask z-70 不变 |
| 任务与搜索行 | `data-row-key`、直接前导 slot 及 `StateDot` 状态语义保留；alpha.4 搜索结果为 div。21 个已登记 tag 的真实 Rows 源码与 CSS 均用于测试 |
| 模块系统 | 新增 provided module 实现，根模块和 `/client` 的原有解析仍可用；本插件保留宿主注入的 React 和 store，不打包自己的 React |
| Host HTTP 鉴权 | 完整宿主检查发现 `connection.requestRejection` 已移除。RPC 和三条上传声明 `auth:'required'`，由 WebServer 执行 Host/Origin 与认证检查；媒体声明 `auth:'anonymous'` 保留无自定义请求头的图片/视频/字体加载。旧宿主仍调用其 `requestRejection`，不碰共享 `/api` |
| 主题 / 设置 / header / 菜单 | 本插件使用的方法、`settings.section`、header slots、MenuSurface material 及 dockkit 标记保留 |
| 宿主 Session 拆分 | 插件的独立文件存储与 RPC 不依赖旧 Session API，无需迁移主题数据 |
| 版本准入 | 五处版本声明与锁文件同步，新增 alpha.4 精确匹配，保留不封顶的未来版本范围 |

## 自动验证

- `npx tsc -p tsconfig.json --noEmit`、`npm run bundle`、`npm test`：通过，发布用 `lib/` 已重建。测试覆盖默认值、写盘/重读、Profile、自定义 HEX 规范化、非法值、旧档案、深拷贝及双语 key 一致性。
- `npm test` 分别使用无 `requestRejection` 的现代服务替身和带该方法的旧服务替身运行完整持久化测试；检查全部路由的认证策略，并核对旧鉴权拒绝 RPC 与三种上传。
- `pnpm install --lockfile-only --frozen-lockfile --offline --ignore-scripts`：通过，未刷新无关依赖。
- `node scripts/compat-browser-check.mjs D:\Code\deepseek-harness <证据目录>\status-extracted-browser`：21 个 tag、52 个布局、1040 组状态高亮样本通过。包含亮/暗、默认/白/黑/橙/蓝、32%/100% 强度；alpha 与滑块百分比一致、非目标、几何、原生状态切换、强度 0 与卸载清理均通过。按已知主题底色合成后的文字最低对比度约 4.636:1；此值不代表任意壁纸的文字对比度保证。alpha.4 移动抽屉固定浮层越界、PR #44 和 320/390/620/1280px 四种设置宽度均通过。
- `npm pack --dry-run --json`：版本为 `0.5.3`，仍只包含 8 个预期发布文件，测试脚本、截图与本机配置不进入 npm 包。

## 完整宿主验证

独立安装 npm `@deepseek-ai/dsh@0.2.3-alpha.4`，使用 Node `24.22.3` 与宿主内置 React `19.3.1`，通过临时 `DSH_HOME`、独立 profile 和本地插件链接启动真实 `dsh web`。没有使用用户账号或凭据。按用户要求只读复制其壁纸、配色与透明度到测试目录；最终每张壁纸均实际点击「从背景提取主题色」，等待成功提示及颜色落盘，明暗设为自动，强度 45% 直接对应底色 alpha 45%。真实配置和图片未修改。每轮用新隔离目录，等待初始化并正常关闭登录弹窗，避免遮挡截图。

- 插件模块加载与 `read` 正常，宿主版本识别为 `0.2.3-alpha.4`。
- 临时私有测试 bundle 通过宿主 Session owner 追加完成 / 错误事件，并通过 `uiSession.registerPendingInteraction()` 发布审批、提问和计划待审；六条真实任务行覆盖五种提醒及普通已读任务。未伪造 DOM 状态点，也未发起真实模型请求。
- 四张用户图片上均验证了五种高亮、普通任务不变、完成 / 通知 / 错误可区分；完成确认已读和审批通知释放后高亮自动消失。
- 对每张图片的五条提醒行做高亮开 / 关截图像素采样，核对 `tint * alpha + wallpaper * (1-alpha)`，每行取三处背景像素，全部通过。60 个点的 RGB 单通道最大误差为 2，证明实际壁纸透过底色，测得 alpha 均为 0.45。
- 实际操作两个色块与强度输入，完成色 `#2370ef`、通知色 `#ff8800`、75% 已落盘；强度 0 撤销高亮表，恢复 45% 并分别重置颜色后，刷新仍返回 `{ color:null, noticeColor:null, opacity:0.45 }`。
- `1440×960` 四张完整壁纸与侧栏细节、桌面设置及 `390×844` 窄屏设置页均已截图并检查。先前完整宿主窄屏复查发现导航最小宽度把 `1fr` 网格列撑出容器，已改为 `minmax(0,1fr)`，页面与控件边界回归通过。
- 无凭据访问 RPC 和图片/视频/字体三条上传均为 401；有效 cookie 配外域 Origin 为 403。
- 带正常浏览器凭据上传 PNG 成功，返回 16 位内容键；不附自定义鉴权头读取媒体正常。
- 页面脚本错误与插件持久化警告均为 0；测试启动的浏览器与宿主进程已关闭。

本次壁纸为 `C:\Users\12997\.dsh\.dsh-any-background-data\wallpaper.jpg`，以及 `D:\Download\图片` 中的 `1796041416810.jpeg`、`0A1CA765C23A01F42B2F6CA7C4E51DC9.jpg`、`38c0b04de031ae9c10f8573475e0f976.png`，覆盖暗色、复杂背景与亮色插画。该文件夹仅抽样三张，不是全量图片测试。

逐图点击取色按钮后保存的 HSL / 自动明暗如下（数值四舍五入）：

| 图片 | H / S / L | 自动明暗 |
| --- | --- | --- |
| 原壁纸 | 218.4° / 71.8% / 20.0% | 暗色、浅字 |
| `1796041416810.jpeg` | 226.7° / 36.8% / 20.0% | 暗色、浅字 |
| `0A1CA765C23A01F42B2F6CA7C4E51DC9.jpg` | 7.2° / 15.0% / 62.4% | 亮色、深字 |
| `38c0b04de031ae9c10f8573475e0f976.png` | 261.0° / 28.8% / 60.0% | 亮色、深字 |

证据与隔离环境位于 `C:\Users\12997\.codex\visualizations\2026\12\07\01a2516a-b661-7b33-ae95-da23b515adeb\dsh-any-background-053`。`status-extracted-browser/results.json` 是最终状态 / 透明样式的跨版本 fixture 数据；`status-smoke.mjs` / `status-results.json` 是最终完整宿主脚本及结果，每张图片的 `extraction` 字段记录实际点击、保存的 HSL、自动明暗和取色页截图。最终截图位于 `C:\Users\12997\Pictures\Screenshots\dsh-status-extracted-*-2026-12-07T18-31-46.png`（文件时间使用 UTC，当地为 12 月 8 日）。先前 `browser`、`status-browser`、`status-soft-browser`、`host-results.json` 只保留为旧方案和鉴权验证证据，不用于证明最终视觉。

完整宿主运行使用原生状态 owner 的合成测试事件，验证了状态到渲染和设置持久化，不等于真实模型生成或远端审批往返。Windows/macOS 原生桌面壳未在本轮实测，旧 alpha.1–alpha.3 仍仅有源码与 fixture 核对。透明主题的实际文字对比度受壁纸和侧栏透明度影响，阴影不能宣称为任意壁纸的 WCAG 保证。

本次交付版本为 `0.5.3`，以 `v0.5.3` 标签触发仓库既有的 Release 和 Publish to npm 工作流。安装或更新插件后需重启 DSH 加载新 bundle，日常设置修改实时生效并自动保存。
