# Suji 开发复盘与工程约束笔记（DEV_NOTES）

> 本文档持续追加沉淀项目重构与排障过程中的核心决策思路、踩坑根因及硬性工程约束，供后续开发与新会话快速对齐，避免重复踩坑。

---

## 2026-12-03 · v4.0.0 Android 纯原生重构复盘（为什么放弃在初版修补，改为「保底重做 UI + 分块分段」）

### 一、背景与决策核心思路

在首次尝试将移动端由 Tauri WebView 重写为纯原生 Jetpack Compose（分支 `feat/v4-native-android`）时，虽然功能清单几乎全部写了一遍，但真机对照 `v3.2.2` 出现大量**UI 错位排列、手势/动效掉质与边缘细节遗漏**。

经逐层代码审计，我们没有选择「继续在 3,700 行巨石文件上修修补补」，也没有「从零全部推倒重来」，而是采用 **「保底重做 UI + 分块分段真机验收」** 策略：

1. **精准剥离并复用已验证的底层资产（约占全工程 35%–40% 工作量）**：
   - 从 `main (v3.2.2)` 新建干净分支 `feat/v4-native-modular`，仅 cherry-pick 纯 Rust 核心工作区抽离与 JNI 桥接（`suji-core` + `suji-android` 51 个接口，桌面端 `src-tauri` 仅改 73 行且 `cargo check` / 153 项 Rust 单测全绿）；
   - 直接复用与 `v3.2.2` 逐行一致的 6 个既有原生服务（`FloatingBubbleService` 等）、`SujiBridge`/`SujiRepository`/`QuickNoteIngestor` 及核心解析器与单测。
2. **先建防错位原子层，再分 Stage 逐块重写 UI**：
   - 将状态拆为按领域隔离的 StateHolder（`AppSessionViewModel` / `HomeFilterStateHolder` / `SyncStateHolder`），用 `StateFlow.combine` 真正缓存派生列表；
   - 在 Stage 1 先固化精确几何 Token（`SujiTokens`）、双层 Haze 液态玻璃（`SujiGlassSurface`）、防错位原子组件库（`SujiPrimitives`）与零抖动零重组侧滑容器（`SujiSwipeBackContainer`），经真机预览 APK 过眼后再逐段推进 Stage 2（首页）→ Stage 3（编辑器）→ Stage 4（媒体/设置/收尾）。
3. **三语国际化一次做真**：
   - 编写 `scripts/sync-android-locales.py`，以 `zh-CN` 为锚点自动把 `src/locales/{zh-CN,zh-HK,en-US}/translation.json` 转为 Android `values*/strings_i18n.xml`（376×3 词条，跨语序翻转仍保持 `%1$s`/`%2$s` 参数位对齐），配合 `ProvideSujiLocale` + `AppCompatDelegate.setApplicationLocales` 实现 120fps 零闪屏瞬切。
4. **跨会话无缝接力与最终收尾机制**：
   - 所有 Stage 顺次提交在**同一条连续分支** `feat/v4-native-modular` 上，不产生多分支手工合并成本；
   - 在工作区根目录维护轻量交接文档 `v4重构交接手册.md`（记录分支、最新 commit、文件清册、铁律与下一段交接词），每完成一个 Stage 就新开会话保持上下文清爽，全部过关后单开一个「总装发布会话」统一清理沙盒、双端验测、更新日志并合入 `main`。

---

### 二、踩过的坑（实锤根因与修复对照）

#### 1. 流程与上下文坑

- **大爆炸重写 + 全仓大补丁导致巨石膨胀与「清单幻觉」**：
  - _现象_：`feat/v4-native-android` 在 18 分钟内一次灌入 12,383 行，随后又做了两轮 +7,602 / +12,146 行全仓补丁，导致 `EditorScreen.kt` 膨胀至 **3,719 行**（单函数 1,774 行）、`HomeScreen.kt` **2,507 行**、`SettingsScreen.kt` **1,849 行**、`SujiViewModel.kt` **1,466 行**。
  - _根因_：巨量单文件本身就会撑爆后续修改上下文，AI 只记得功能名词（关键词全有），却丢失 `v3.2.2` 数十个版本积累的交互与像素细节，补丁叠补丁极易修 A 坏 B。
- **后端能力已写好但 UI 漏接**：
  - _现象_：`SujiRepository.cleanUnusedImages()`、`nativeSyncSetDebounce`、`HomeScreen` 对 `backgroundImagePath` 的渲染代码都已存在，但设置页压根没接入口；`readingWidth`、`应用内更新检测` 等漏掉。

#### 2. Compose UI 排布与视觉错位坑

- **Compose `Row` 与 CSS Flexbox 收缩优先级相反，导致窄屏挤压/竖排折行**：
  - _现象_：编辑页顶栏把 7 个控件直接平铺在一个 `Row` 里，左侧未加 `weight(1f)`，右侧胶囊文本未设 `maxLines = 1, softWrap = false`，窄屏或系统放大字体时右侧按钮被挤成两行竖字或裁切出屏。
  - _修复_：收口到 `SujiTopBar`，强制左区 `Modifier.weight(1f)` 优雅截断、右区固定宽度零压缩，所有胶囊/标签强制 `maxLines = 1, softWrap = false`。
- **裸用 Material 3 默认 `Switch` 与 `IconButton` 破坏对齐**：
  - _现象_：M3 `Switch` 粗厚（52×32dp）且带 48dp 隐形触控外撑，直接撑乱设置行高与右侧基线；`IconButton` 的最小触控区干扰顶栏与分类树 1B 三键垂直对齐。
  - _修复_：统一替换为 `SujiCompactSwitch`（38×22dp）与基于 `Box` 的精确槽位 `SujiIconSlot`（顶栏 `34×34dp`、分类 1B 三键 `26×26dp`）。
- **`SujiGlassSurface` 硬编码 `22.dp` 圆角且叠画双层边框**：
  - _现象_：`drawRoundRect` 写死 `CornerRadius(22.dp)` 后又叠加 `.border(..., shape)`，导致底部圆形语音键和小胶囊出现错位双重圆角边缘。
  - _修复_：通过 `shape.createOutline(size, layoutDirection, this)` 绘制唯一一层严格贴合任意 `shape` 的渐变光学棱线。
- **跨页顶栏几何基准不统一 & Logo 涟漪撑大导致 10dp 横跳**：
  - _现象_：主页顶栏 48dp、设置页 44dp、编辑页无固定高度且缺底线；Logo 长按条件插入 `34.dp Canvas` 导致旁边「素记」文字瞬间右移 10dp 再回弹。
  - _修复_：`SujiTokens` 统一全应用顶栏 `44.dp` + `0.6.dp` 底线；Logo 固定 `24.dp` 尺寸，涟漪改用 `drawBehind` 绘制不占布局空间。
- **`BasicTextField` 占位符与输入文本上下基线错位**：
  - _现象_：`decorationBox` 未用 `Box(contentAlignment = Alignment.CenterStart)` 且占位字号与输入 `textStyle` 不一致。
  - _修复_：收口到 `SujiSingleLineInput`，统一字号、行高与 `Alignment.CenterStart`。

#### 3. 性能、手势与输入法暗伤坑

- **Haze 液态玻璃父子自引用 + 背景纹理漏出采样源**：
  - _现象_：`HomeScreen` 外层 `Column` 挂 `.hazeSource(hazeState)`，内部卡片 `WaterfallNoteCard` 又调 `hazeEffect(hazeState)` 形成循环引用，而 `PaperTextureOverlay` 反而落在 `hazeSource` 外面。
  - _修复_：采用**双层兄弟 Haze 架构**——`PaperBackgroundLayer` 独立挂载 `bgHazeState` 专供卡片玻璃采样；内容区整体挂载 `dockHazeState` 专供底部 Dock 与悬浮菜单采样。
- **侧滑返回坐标反馈抖动 + 120Hz 全树重组**：
  - _现象_：`sujiSwipeBack` 把 `.graphicsLayer { translationX }` 写在 `.pointerInput` 之前，拖动位移污染了局部触摸坐标；同时 `MainActivity` 暗幕在组合阶段直接读取 `swipeProgress`，导致侧滑每一帧触发整个页面树 120Hz 重组；且横滑锁定时未收起浮层。
  - _修复_：`SujiSwipeBackContainer` 将 `pointerInput` 置于外层绝对静止 `Box`，内层仅做 GPU `graphicsLayer` 位移；底层缩放与暗幕只在 `graphicsLayer`/`drawBehind` 阶段读取 `MutableFloatState` 实现 **0 次重组**；横滑锁定第 1 帧回调 `onSwipeLock()` 立即收起浮层。
- **普通笔记块编辑器丢弃 IME `composition`**：
  - _现象_：`PlainBlockEditorPane` 每次重组重建 `TextFieldValue(annotated, safeSelection)` 丢弃 `composition`，破坏中文拼音输入法候选与组字；且缺失回车拆块、行首退格合并以及 `<ol>`/`<a>` HTML 跨端保真。
- **假多语言空壳 + 无缓存计算属性 + 封面图绕过缓存**：
  - _现象_：切繁中/英文只弹 Toast，全项目 `stringResource` 数为 0；`SujiUiState.visibleNotes / allTags` 为无缓存 `get()` 属性，Toast 变化就全库重排；瀑布流封面在 `LaunchedEffect` 手写 `BitmapFactory.decodeFile` 反复读盘解码。
  - _修复_：脚本自动生成真实三语资源；过滤排序改 `StateFlow.combine` + `stateIn` 缓存；封面图全面走 Coil3 内存缓存。

---

### 三、后续必须遵守的工程约束规则

#### A. 协作与迭代节奏规则

1. **严禁大爆炸全量重写**：大模块迁移必须先走 `/plan` 明确分期边界，拆成可独立编译、可真机验收的 Stage（单次会话只聚焦 1 个 Stage）。
2. **真机逐段门禁**：每个 Stage 必须产出真机 APK 并通过视觉/手感验收，再开下一新会话推进，并用根目录交接手册同步最新 commit 与验收结论。
3. **代码体量红线**：正式 UI 单文件 **≤ 450 行**、单个 `@Composable` **≤ 150 行**；禁止 40+ 参数从 `MainActivity` 层层透传。

#### B. Compose UI 对齐与渲染规则

4. **原子原语先行**：顶栏、图标槽、胶囊、开关、分段条、单行输入框、玻璃容器、分组卡片一律使用 `ui/design/` 统一组件，禁止业务页散写裸 M3 `Switch` / `IconButton` 或手搓局部样式。
5. **横向 `Row` 防挤压铁律**：所有横向容器必须显式划分「可收缩区（`weight(1f)` + `maxLines = 1, overflow = Ellipsis`）」与「不可压缩区（`maxLines = 1, softWrap = false` + 固定 `dp` 槽位）」。
6. **双层 Haze 与单层轮廓描边铁律**：严禁在 `hazeSource` 子树内对同一个 `HazeState` 调用 `hazeEffect`；任何自定义玻璃描边必须基于 `shape.createOutline(...)`，严禁硬编码固定圆角。
7. **高频手势零重组铁律**：手势监听（`pointerInput`）必须挂在不受自身动画平移影响的静止父容器；拖动手势进度只能写入状态并在 `graphicsLayer` / `drawBehind` 阶段读取，严禁在 Composition 阶段消费高频帧值。
8. **动效不改布局尺寸**：涟漪、呼吸光环、选中高亮等微动效优先使用 `drawBehind` / `graphicsLayer`，严禁在动画起止时改变容器宽高导致文字或邻近控件跳动。

#### C. 数据、输入法与回归验证规则

9. **中文 IME 保护铁律**：任何封装 `BasicTextField` 的富文本/代码/块编辑器都必须完整保存并传递 `TextFieldValue`（含 `composition`），绝不可在重组时用 `(text, selection)` 重新构造丢弃 `composition`。
10. **派生数据必须缓存、图片必须走缓存**：列表搜索/标签/分类聚合必须由 `StateFlow.combine` 缓存计算，避免无关 UI 状态变化触发全库遍历；本地缩略图/封面图一律走 Coil3 内存缓存并锁定宽高比防跳动。
11. **真实多语言契约**：严禁写“仅存偏好/弹 Toast”的空壳语言切换；新增或修改文案统一同步到 `src/locales/*/translation.json` 并运行 `scripts/sync-android-locales.py` 重新生成 Android XML。
12. **全链路回归门禁**：每次提交前必须验证：
    - 触碰 Rust 时跑通 `cargo test -p suji-core` 与桌面端 `cargo check`；
    - 触碰 Android 逻辑或资源时跑通 `scripts/build-android-native.ps1 -Mode test` 与 `-Mode release`（确认零 Kotlin 警告、`lintVitalRelease` 与 R8 通过）。

---

## 2026-12-04 · Stage 2 真机视觉、交互与焦点生命周期精修复盘（commits `5bdea58` / `6fb7e3d` / `22c279a`）

### 一、核心解决思路

Stage 2 主干功能落地后，通过真机逐屏走查暴露出 12 处「逻辑上没错、但真机手感/视觉显糙」的细节问题。本轮精修围绕四条主线一次性系统收口，而不是逐点打补丁：

1. **排版与视觉光学对齐体系化**：
   - 解锁 `HarmonyOS_Sans_SC.ttf` 可变字体的 `400/500/600/700` 真实四字重，恢复标题、正文、元信息的清晰字重层级；
   - 在原子层（`SujiPill`、`SujiSingleLineInput`）与业务卡片层（`sujiTightTextStyle`）全面禁用 Android 遗留 `includeFontPadding` 并启用 `LineHeightStyle(Alignment.Center, Trim.Both)`，从根上消除 CJK 文字在小胶囊内下沉、卡片行距失衡与清单卡片偏厚的问题；
   - 区分「内容卡片玻璃（全画布无缝棱镜漫射）」与「控制舱/菜单玻璃（`enablePrism = false` 纯净雾面玻璃）」，统一圆角、留白与有图/无图等高比例。
2. **数据行为贴合直觉（零闪现草稿 + 按序封面）**：
   - 把新建笔记从「先写空文件进库再打开」改为纯内存草稿路由（`SujiRoute.Editor(noteId = "")`），彻底消灭空笔记闪烁与同步引擎误回填标题；
   - 将瀑布流/清单封面的判定从「全文有图即显示」收紧为「首图位于正文头部顺序内（跳过重复首行标题后前 30 个非空白字符以内）」，并在 IO 线程预热缓存保证首帧零读盘。
3. **常驻首页的输入法与焦点全链路闭环**：
   - 因导航壳常驻 `HomeScreen` 以换取零抖动滑返，底栏搜索框一旦获焦便不会随键盘收起或子页切换自动失焦。改为六重联防（Manifest `stateAlwaysHidden|adjustResize` + 监测 `WindowInsets.ime` 关闭自动清焦 + 列表滚动清焦 + 搜索外区域非消费式触摸清焦 + 路由切入/切回清焦 + 同级浮窗互斥收起），同时让底栏随 `navigationBars.union(ime)` 帧同步上浮、视口加 `.imePadding()` 避免键盘遮挡。
4. **呼吸感与完整退场的分层动效编舞**：
   - 2A 长按浮卡改为「缓存非空节点 + `updateTransition` 三层独立动画」：全屏高斯模糊独立渐融（0.5dp ↔ 22dp，不整体缩放，左右留足 44dp 虚化退场区）、预览卡轻弹性弹簧浮起并伴随微幅悬浮呼吸感、菜单错峰 45ms 自下缘柔和绽开；
   - 瀑布流与目录树保持 `Lazy` 容器常驻，以 `Modifier.animateItem` 弹簧重排替代硬切换。

---

### 二、踩过的坑（现象 → 根因 → 修复对照）

#### 1. 视觉排版与光学对齐坑

- **可变字体单字重塌陷导致全站缺粗细层次**：
  - _现象_：标题设为 `FontWeight.Bold`，真机看起来却与正文一样细弱。
  - _根因_：`HarmonyOS_Sans_SC.ttf` 是可变字体（含 `fvar` 表），但 `SujiTheme.kt` 仅注册了一个 `Font(R.font.harmonyos_sans_sc)` 默认 400 字重，导致 `Medium/SemiBold/Bold` 全回退到 400。
  - _修复_：显式通过 `FontVariation.Settings(FontVariation.weight(400/500/600/700))` 注册四档字重。
- **Android 默认 `includeFontPadding = true` 破坏微胶囊居中与卡片垂直韵律**：
  - _现象_：新建菜单的「默认」19dp 胶囊文字明显下沉贴底；瀑布流标题/摘要/标签/日期之间空隙一大一小如狗啃；清单卡片每行上下叠加隐形字高冗余，整卡虚高至 ~90dp（长宽比例笨重）。
  - _修复_：在 `SujiPill`、`SujiSingleLineInput` 及 `sujiTightTextStyle` 全面启用 `PlatformTextStyle(includeFontPadding = false)` + `LineHeightStyle(Alignment.Center, Trim.Both)`；小高度胶囊（`≤ 22.dp`）自动收紧至 `10.sp` / `7.dp` 水平内边距；清单卡片重构为 **~56–58dp 紧凑双行条带**（首行 Bold 标题 + 状态微标 + 右贴等宽日期；次行单行摘要 + 右贴印签/分类；缩略图缩至 `40×40dp` 与无图卡片完全等高）。
- **局部 `drawRect` 截断大半径径向渐变造成底栏色带割裂**：
  - _现象_：底栏「搜索 / 分类 / 语音」胶囊中间出现一条明显横向明暗分界线，像上下两块拼在一起。
  - _根因_：`SujiGlassSurface` 在 `0..36%` 和 `62..100%` 高度的局部矩形内绘制大半径径向渐变，导致渐变在 `36%`/`62%` 处被硬裁切；同时底栏控制舱不应叠加卡片用棱镜偏色，且未筛选状态的「分类」按钮多了嵌套边框。
  - _修复_：棱镜渐变为全画布无缝绘制；新增 `enablePrism: Boolean = true`，底栏/麦克风/浮窗/2A 菜单统一 `enablePrism = false` 走纯净雾面玻璃；未选中分类按钮去除多余内嵌描边。
- **宣纸卡片套用 `hazeEffect` 抹平细纹 + 透明卡片用 `Modifier.shadow` 出现「回字形」挖空内框 + `BlurMaskFilter` 导致 120Hz 掉帧**：
  - _现象_：1）卡片开 `hazeEffect(8~20dp)` 后背景宣纸 6dp 横纹消失显得像实心卡；2）改用多路 `BlurMaskFilter` + `clipOutPath` 后 120Hz 滚动轻微掉帧；3）改用 Android 原生 `Modifier.shadow(elevation = 9.dp)` 配合高透明玻璃卡后，卡片呈「回字形」（外圈透明暗影、中间出现一块偏白内矩形）。
  - _根因_：1）`6.dp` 周期细纹经大半径高斯模糊对比度归零；2）Android Skia/HWUI 假定所有 `Modifier.shadow` 投影体都是**不透明实体**，主动把阴影正中央挖空省填充率，透过透明玻璃卡就直接暴露出「外暗环 + 内白框」的回字形假象；3）每帧 `BlurMaskFilter` / `clipOutPath` 与未缓存 `Brush` 击穿 8.3ms 帧预算。
  - _修复_：宣纸卡片切为 `blurRadius = 0.dp` 纯透晶体层（中段白度 ≤ `10%`，宣纸纹路从左到右均匀直出）、补齐 **360° 亮白菲涅尔外棱边（含底边反光）**；彻底移除透明卡片的 `Modifier.shadow`，改为 `drawWithCache` 预缓存 **6 圈严格位于卡片轮廓之外（内边界 `≥ 0`）的渐变圆角描边柔影**（0 内部像素、0 `BlurMaskFilter`、0 `clipOutPath`、0 逐帧分配）。
- **`LazyRow` 误用 `weight` 吞字 + 胶囊混用 `alignByBaseline()` 导致数字偏低一高一低**：
  - _现象_：顶部标签筛选轨一度因 `weight` 只剩 `• 22`；改用 `alignByBaseline()` 后，较矮的数字（`9.5sp`）被强行拉齐中文底边基线，视觉重心比中文和圆点明显偏低（一高一低）。
  - _根因_：1）`LazyRow` 传入 `Constraints.Infinity`，`Modifier.weight` 会被压成 `0px`；2）在单行微胶囊内，较矮的数字应与中文、圆点共享**水平中轴几何中心**（如 `v3.2.2` CSS `align-items: center; line-height: 1` 上下对称缩进 1px），而不是压到底部基线；3）此前还混用了系统默认字体与 `Monospace`、且数字误承大行高。
  - _修复_：禁 `weight` 改 `Modifier.widthIn(max = ...)`；移除 `alignByBaseline()`，全标签轨统一 `26.dp` 高度与 `LocalSujiFontFamily`（数字配 `fontFeatureSettings = "tnum"`），文本 `11.sp/11.sp` 与数字 `10.sp/10.sp` 严格 `lineHeight = fontSize` + `includeFontPadding = false` + `LineHeightStyle(Center, Trim.Both)`，与 `4.5.dp` 圆点直接在同一 `Row(verticalAlignment = Alignment.CenterVertically)` 中心轴对齐。

#### 2. 数据直觉与封面判定坑

- **点击新建即刻写空文件进库，引发空笔记闪现与标题误回填**：
  - _现象_：点 `+` 后如果没写字马上退出，首页会先闪出「无标题笔记」再消失；停留一会儿则会被自动填成「未命名笔记」变成垃圾空笔记。
  - _根因_：`createNewNote` 点击瞬间就落盘创建空记录并推送到列表，触发局域网同步防空兜底逻辑 `fallback_title` 回填「未命名笔记」。
  - _修复_：引入纯内存未落盘草稿路由 `SujiRoute.Editor(noteId = "", draftKind, draftCategory, draftInVault)`，只有真正产生标题/正文内容时才落盘生成真实笔记。
- **瀑布流忽略图片在正文中的真实顺序，尾部插图也被顶上封面**：
  - _现象_：图片明明写在笔记最末尾，瀑布流卡片却强行在顶部展示预览图。
  - _根因_：只检查了 `note.coverImage != null`，未校验图片在正文中的出现位置。
  - _修复_：在 `CoverMetaCache` 增加 `isLeadingCoverInContent()`，跳过重复首行标题后统计首图前的非空白字符数（`≤ 30` 字符视为首部封面），并在发布 `_allNotes` 前于 IO 线程批量预热缓存。

#### 3. 输入法、焦点生命周期与弹窗互斥坑

- **点过一次搜索后光标常驻，每次回到主页自动弹出输入法**：
  - _现象_：搜索过一次后即使按返回收起键盘、点开笔记或切页回来，搜索框光标依然闪烁，一回到主页系统就自动弹出软键盘。
  - _根因_：1）Android 关闭软键盘并不会自动清除 Compose `BasicTextField` 焦点；2）`SujiAppShell` 为保零抖动滑返让 `HomeScreen` 长期常驻不卸载；3）`AndroidManifest.xml` 仅设 `adjustResize` 缺少 `stateAlwaysHidden`。
  - _修复_：清单改为 `stateAlwaysHidden|adjustResize`；`BottomDockSearchCapsule` 监听 `WindowInsets.ime` 从可见变为不可见时立刻 `clearFocus(force = true)`；`HomeScreen` 在列表滚动时、搜索框聚焦态点击 `HomeMainCanvas` 任意区域时（`PointerEventPass.Initial` 不消费事件，首击卡片/标签仍直接生效）以及路由/暗匣切换时全链路清焦收键；`SujiAppShell` 在 `session.route` 切换时同步清焦收键。
- **底栏被输入法遮挡 & 展开新建菜单后点搜索不自动收回**：
  - _现象_：点搜索弹键盘后整个底栏被压在键盘后面；若先展开 `+ | ⌃` 新建菜单再点搜索，菜单会悬在键盘上方不收起。
  - _根因_：底栏仅用了 `navigationBarsPadding()` 未并入 `WindowInsets.ime`；新建菜单的透明关闭遮罩位于底栏 `Column` 下方，点搜索胶囊直接命中了输入框而绕过遮罩。
  - _修复_：底栏改为 `.windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime))`、内容视口加 `.imePadding()`；为搜索胶囊左侧区域（含放大镜图标）挂统一点击聚焦与交互拦截，获焦或点击清空时主动关闭 `createMenuOpen` 与 `syncPopoverOpen`。

#### 4. 动效退场与流式过渡坑

- **2A 长按浮卡铺太满且退场动画被提前截断**：
  - _现象_：旧版浮卡横向空间过窄难点击空白退场，且关闭时瞬间消失毫无过渡。
  - _根因_：`AnimatedVisibility` 内部写了 `val current = note ?: return@AnimatedVisibility`，`note` 置 `null` 第 0 帧即提前返回，退场动画根本没机会播放。
  - _修复_：用 `cachedNote` 缓存最后一个非空笔记，待 `updateTransition` 完成退场（`!currentState && !targetState`）后再清空；外层左右留白放宽至 `44.dp` 配全屏渐融模糊，卡片 252dp + 阶梯菜单 224dp 分层弹簧与呼吸悬浮。
- **搜索结果空态切换硬切闪烁**：
  - _现象_：`if (notes.isEmpty()) Empty else LazyGrid` 在输入关键词增减结果时反复销毁重建列表，体验生硬。
  - _修复_：保持 `LazyVerticalStaggeredGrid` / `LazyColumn` 常驻，卡片/行项挂载 `Modifier.animateItem` 弹簧重排，空态作为同级 `AnimatedVisibility` 浮层柔和缩放显隐。
- **暗匣单层包裹 `SujiSwipeBackContainer` 导致左/右滑落锁时底层一片空白**：
  - _现象_：在暗匣视图中左滑或右滑落锁退出时，滑开露出的一侧只有纯白宣纸底色，看不到普通主页内容。
  - _根因_：原先只在唯一的 `HomeScreen` 内部用 `if (inVault) SujiSwipeBackContainer { homeContent() }` 包裹并直接切换数据源，暗匣层滑走时下方没有任何已挂载的普通主页。
  - _修复_：在 `HomeFilterStateHolder` 新增独立缓存流 `publicDerived` 始终持有普通主页笔记；在 `SujiAppShell` 中让普通主页常驻底层，暗匣视图作为独立 `VaultHomeOverlay` 叠在其上方接入 `SujiSwipeBackContainer` 与零重组景深暗幕，滑返落锁全程实时露出普通主页（且落锁立即卸载暗匣层，不留隐私残影）。

---

### 三、新增硬性工程约束规则（续编，Stage 3~4 及后续开发必守）

13. **可变字体与光学居中铁律**：
    - 凡引入可变字体（`.ttf` 含 `fvar`），必须在 `FontFamily` 中通过 `FontVariation.weight(...)` 显式注册 `400/500/600/700`；
    - 凡高度紧凑的胶囊（`SujiPill`）、微标签、列表元信息行、单行输入框及菜单项，必须显式设置 `PlatformTextStyle(includeFontPadding = false)` 与 `LineHeightStyle(Alignment.Center, Trim.Both)`，严禁依赖 Android 默认字高留白；
    - 横向列表卡片严禁让日期等单个元信息独占第三行拉厚卡片，有图与无图卡片应保持统一紧凑高度（~56–60dp）。
14. **液态玻璃分型、光学透纸与 120fps 零卡顿铁律**：
    - 严禁在局部高度 `drawRect` 中绘制大半径径向渐变造成色带硬切；
    - 宣纸底纹上的滚动列表/瀑布流卡片（`enablePrism = true, blurRadius = 0.dp`）严禁对每张卡片开启大半径 `hazeEffect`（高半径高斯模糊不仅会把 6dp 周期宣纸细纹 100% 抹平显得像实心卡片，还会触发每帧 10+ 次 GPU 离屏模糊导致 120Hz 滑动掉帧），应直接走高通透晶体叠加层让宣纸纹路自然透出；仅底部交互舱、浮窗、2A 浮卡/菜单及编辑页浮层开启 `dockHaze` 实时背景模糊（且浮层类 `enablePrism = false`）；
    - 卡片玻璃所有 `Brush` 与 `Outline` 必须放入 **`Modifier.drawWithCache`** 缓存，杜绝每帧绘制分配；基底（`156°` 通透渐变、中段白度 ≤ `10%`）与双色底部折射池绘制在 `drawContent()` 之前，上/左厚玻璃内倒角与 **360° 亮白菲涅尔外棱边（含底边反光）** 绘制在 `drawContent()` 之后；
    - **透明/半透明玻璃表面绝对禁止使用 `Modifier.shadow`（Skia/HWUI 假定投影体不透明，会挖空中间投影导致卡片内部出现「回字形」双框），也严禁在滚动列表中堆叠 `BlurMaskFilter` + `clipOutPath`（引发 120Hz 掉帧）**；透明玻璃卡片统一使用 `drawWithCache` 预缓存的**纯卡外多圈渐变圆角描边柔影**（内边界严格 `≥ 0`，卡片内部 0 像素触碰，满帧 120fps）。
15. **草稿纯内存延迟落盘与封面按序预热铁律**：
    - 任何「新建笔记」入口必须进入纯内存草稿态（`noteId = ""`），仅在用户产生实质输入时首次落盘，严禁点击即写空文件污染列表或触发同步标题回填；
    - 预览封面必须基于正文真实出现顺序判定，且相关文件扫描必须在 IO 线程预热进缓存，严禁在 UI 组合阶段同步读盘。
16. **常驻页面焦点与输入法全链路回收铁律**：
    - 主 Activity 固定 `android:windowSoftInputMode="stateAlwaysHidden|adjustResize"`；
    - 常驻底座页内的输入框必须同时具备五项回收机制：**IME 关闭自动清焦**、**列表开始滚动自动清焦**、**点击输入框外区域非消费式清焦**、**点击同级功能键清焦**、**路由切换/返回主页自动清焦收键**；
    - 位于底部的输入交互舱必须使用 `WindowInsets.navigationBars.union(WindowInsets.ime)` 随键盘帧同步上浮，上方滚动内容区必须配合 `.imePadding()`。
17. **同级浮窗与遮罩互斥铁律**：
    - 凡处于关闭遮罩层之上的交互控件（如底栏搜索框、顶栏按钮），在点击或获焦时必须主动关闭所有已展开的同级弹出菜单与浮窗，不能假设底层透明遮罩一定能拦截点击。
18. **可空状态动效缓存与列表常驻重排铁律**：
    - 由可空数据驱动的弹窗/浮层必须缓存非空快照直至退出动画完全结束，严禁在退出帧因 `data ?: return` 截断退场；
    - 实时搜索与多维筛选视图禁止用 `if (isEmpty)` 销毁/重建 `Lazy` 列表，必须保持列表常驻并接入 `Modifier.animateItem` 弹簧重排，空态以叠层 `AnimatedVisibility` 过渡呈现。
19. **Compose 无限宽容器与胶囊图文光学居中铁律**：
    - 在 `LazyRow` / `horizontalScroll` 等水平无限宽（`Constraints.Infinity`）容器内，严禁对子项或其内部文本使用 `Modifier.weight(...)`（含 `fill = false`），否则宽度会坍缩为 `0px` 导致文字消失；必须使用 `Modifier.widthIn(max = ...)` 控宽；
    - 单行胶囊内同时存在圆点 `•`、中文文本与较小字号数字时，**严禁对不同字号文本/数字使用 `Modifier.alignByBaseline()`**（会把矮数字压到底边导致肉眼明显一高一低，且在固定高 `Row` 下还会顶偏上沿）；正确做法是统一 `LocalSujiFontFamily`（数字配 `fontFeatureSettings = "tnum"`）、严格设置 `lineHeight = fontSize` + `PlatformTextStyle(includeFontPadding = false)` + `LineHeightStyle(Alignment.Center, Trim.Both)`，直接置于同一 `Row(verticalAlignment = Alignment.CenterVertically)` 实现三者中心轴对称居中。
20. **滑返页面「底层常驻 + 顶层滑返」双层叠放铁律**：
    - 凡接入 `SujiSwipeBackContainer` 的视图（包括暗匣、回收站、设置、关于、分类浏览、编辑器等），**必须作为独立顶层叠放在已挂载的底层页面之上**，且底层页面须持有独立数据源（如 `publicDerived`），绝不可把唯一的根页面直接原地切数据源再套 `SujiSwipeBackContainer`（否则侧滑必露空白底色）；
    - 含隐私内容的顶层滑返层（如暗匣）退出动画须采用 `ExitTransition.None`（滑返手势已完整将其滑出屏外后再调用落锁），避免按钮落锁或切后台落锁时短暂残留私密数据。
