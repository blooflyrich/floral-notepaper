<!-- markdownlint-disable -->

<div align="center">

<img src="./src-tauri/icons/icon.png" width="112" alt="花笺图标">

# 花笺 · Floral Notepaper

**纯本地 · 无账号 · 无云端 · 东方宣纸美学的 Windows & Android 双端笔记与便签**

基于 Tauri 2 + React 19 + Rust + Android 原生悬浮窗构建

[立即下载 (Releases)](https://github.com/blooflyrich/floral-notepaper/releases/latest) · [完整更新日志](Docs/更新日志.md) · [构建版本记录](Docs/构建版本记录.md) · [反馈问题](https://github.com/blooflyrich/floral-notepaper/issues)

[![Release](https://img.shields.io/github/v/release/blooflyrich/floral-notepaper?color=2d5a3d&label=最新版本)](https://github.com/blooflyrich/floral-notepaper/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Android%20arm64-355c7d)](#下载安装)
[![License: MIT](https://img.shields.io/badge/License-MIT-946b1e.svg)](LICENSE)
![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8D8?logo=tauri&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-3b82f6?logo=react&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-1f2421?logo=rust&logoColor=white)

</div>

<!-- markdownlint-restore -->

---

## 为什么做花笺

大多数笔记软件要么强绑账号与云订阅，要么在桌面端与手机端割裂难用。  
本项目基于开源项目 [Achilng/floral-notepaper](https://github.com/Achilng/floral-notepaper) 深度演进，坚持 **100% 纯本地数据、零账号、零云服务、零遥测**，同时把桌面轻量便签扩展为一套覆盖 **Windows + Android** 的完整私人笔记与闪念速记工具：

- **数据完全握在自己手里**：笔记以明文 Markdown/HTML 文件与独立图片/录音附件存放在本地目录，随时可用任意工具打开或一键导出标准 ZIP 全量备份。
- **局域网点对点加密同步**：无需服务器与登录，同一 Wi-Fi 下手机与多台电脑自动发现、端到端加密同步正文、分类、印签、置顶、回收站以及图片与录音本体。
- **现代宋韵视觉与单手效率**：五套中国传统东方纸色、八色矿物雅色印签、双列图文瀑布流与真 GPU 丝滑过渡动画，兼顾「随手记」的轻快与「长期整理」的井然。

---

## 核心功能亮点

### 1. 东方古彩「印签（Tag）」系统 & 双列瀑布流卡片墙
- **双源智能印签**：
  - **极简印签条**：每篇笔记标题下方一键 `+ 添加印签`，支持历史印签自动补全、新手推荐印签（复盘 / 灵感 / 待办 / 摘录 / 工作 / 日常）以及层级印签（如 `交易/早盘`、`交易/复盘`）。
  - **正文 `#标签` 自动解析**：在正文任意处输入 `#复盘`、`#交易/早盘` 即可自动提取归档，智能跳过 Markdown 标题、代码块、URL 锚点与十六进制色值，修改正文自动同步且保留手动印签。
  - **卡片快贴弹窗**：在瀑布流或列表卡片上右键 / 长按「管理印签」，无需打开笔记即可批量整理。
- **8 色中国传统矿物雅色盘**：竹青、黛蓝、赭石、胭脂、藤黄、松石、紫檀、墨韵按根标签自动分配（同族层级标签共享色系），浅色与暗夜五套纸色均清雅分明。
- **目录树 ↔ 双列图文卡片墙**：顶栏一键切换；含图笔记顶部自动呈现大封面图，并按「置顶优先 → 最新更新时间倒序」均衡排布左右两列。
- **真 GPU FLIP 丝滑筛选动画**：瀑布流顶部内置横向印签筛选轨（支持单击快切、`多选`/`Ctrl+点击` 多标签交集与父标签命中子标签），切换筛选时保留卡片沿弹簧轨迹从旧列位平滑滑行至新列位，新入场卡片错峰轻柔浮现。

### 2. 双模写作、全能媒体与图片批注
- **Markdown + 普通笔记双模式**：
  - **Markdown 笔记**：支持 GFM 表格/任务列表勾选动画、代码高亮、KaTeX 数学公式、实时分栏滚动同步、以及桌面端 **760px 黄金阅读版心 ↔ 铺满窗口** 一键切换。
  - **普通笔记（富文本）**：图片与录音直接内联呈现，支持多步独立撤销/重做、截图直接粘贴落盘。
- **上下文浮动格式条 & `/` 斜杠快捷命令**：选中正文文字即刻浮现极简格式胶囊；键入 `/` 呼出快捷插入菜单（插图、粘贴剪贴板图片、录音、待办、提示块、表格、代码块、公式、分割线），自动避开网址、路径与日期。
- **内置图片标注编辑器 & 高清缩放灯箱**：
  - 点图先入 **1×–5× 高清缩放灯箱**（支持滚轮/双指缩放与多图切换），一键进入内置标注画布；
  - 标注画布提供选择/指针、画笔、荧光笔、箭头、矩形、椭圆、底色文字、自动递增序号 `①②③`、真实像素马赛克、90° 旋转、可视化裁剪、50 步撤销重做与一键恢复原图。
- **应用内录音**：双端直接录音并保存为独立音频附件，自动修正 WebM 时长元数据，播放进度条精准不跳尾。

### 3. 纯本地局域网 P2P 加密同步（Windows ↔ Android）
- **首次 6 位配对码 + 永久无感同步**：通过 3 分钟一次性 6 位配对码完成 **ChaCha20-Poly1305 AEAD** 双向信任建立，过滤办公室同网陌生设备；配对后自动记忆信任列表，支持「家里 PC ↔ 手机 ↔ 办公室 PC」多设备自由漫游。
- **穿透 VPN / TUN 局域网发现**：自动枚举物理局域网网卡定向子网广播 + 单播探测，即使双端开启代理 / TUN 虚拟网卡也能稳定直连发现。
- **块级三方合并 + 全量媒体补齐**：正文采用对称幂等块级合并（并发冲突自动保留干净原文副本），标题、多级分类、印签、置顶与软删除回收站随字段级 LWW 一致同步，图片与录音附件经 SHA-256 校验断点补齐。
- **静默同步呼吸微灯**：顶栏极简状态微灯实时呈现同步脉动，点击可查看已配对设备、上次结果或手动触发即时同步。

### 4. Android 原生悬浮速记 & 细腻手势体验
- **FV 风格常驻悬浮球与悬浮速记窗**：在任意 App 上层一键展开可拖拽悬浮速记卡，支持随时记录文字、**一键截屏速记**、悬浮态直接涂鸦标注图片并直存花笺（后台自动同步，不打断当前应用），拖入底部靶区可临时隐藏。
- **零黑白爆闪冷启动**：日夜双原生窗口主题 + 同步已保存东方纸色至状态栏、导航栏、WebView 与原生帧挡板，冷启平滑直达首帧。
- **原生级手势交互**：Markdown 预览支持单指跟手 GPU 滑出返回，普通笔记与编辑模式支持**双指平行左/右滑返回**，双指捏合则精确分离为**图上直开灯箱 / 正文对称阻尼字号缩放（`11–28px`）**；预览页向下滚动自动隐退工具栏，完整适配物理返回键逐层弹栈。

### 5. 东方宣纸美学、长图海报与桌面效率工具
- **5 套精选东方纸色主题**：**宣纸**（暖白竹青）、**霜白**（天青月白）、**竹露**（浅青护眼）、**暖羊皮**（夜读暖暗）、**松烟墨**（深邃暗黑），自动联动更新桌面钉屏便签与 Android 悬浮窗配色。
- **锤子风格「花笺长图」**：纯本地 `1500px` 视网膜级高清长图渲染，内置四角裁切标、思源宋体排版与底部花笺印章落款，支持实时换纸色、PC 一键复制图片直贴微信/QQ 或保存 PNG、Android 一键系统分享。
- **PC 端效率中枢**：`Ctrl+K` 全局全文快搜与指令面板（支持 `#标签` 搜索与 `>` 快捷命令）、`Ctrl+Space` 呼出快捷便签小窗、桌面磁贴钉屏、多级嵌套分类目录树（`A/B/C`）、跨端软删除回收站与一键全量 ZIP 备份导出。

---

## 界面预览

| 主窗口与双栏编辑 | 快捷便签小窗 | 桌面磁贴钉屏 |
| :---: | :---: | :---: |
| ![主窗口截图](Docs/images/主窗口截图.png) | ![小窗多开示例](Docs/images/小窗多开示例.gif) | ![桌面磁贴示例](Docs/images/AI绘画截图.png) |

---

## 下载安装

前往 [GitHub Releases 最新版本](https://github.com/blooflyrich/floral-notepaper/releases/latest) 获取对应安装包：

| 平台 | 产物文件 | 说明 |
| --- | --- | --- |
| **Windows x64（推荐）** | `floral-desktop-v1.9.0-x64-setup.exe` | NSIS 安装程序，安装时自动放行局域网同步端口（UDP `17320` / TCP `17321`）防火墙规则 |
| **Windows x64 便携版** | `floral-desktop-v1.9.0-x64-portable.exe` | 单文件绿色版，免安装双击即用（首次开启局域网同步时请在系统防火墙弹窗点「允许」） |
| **Android arm64** | `floral-mobile-v1.9.0-arm64.apk` | 适用于主流 64 位安卓手机/平板；覆盖升级请先保留旧版直接安装以继承本地数据 |

### 局域网双端配对（3 步完成）
1. 确保电脑与手机处于同一局域网 Wi-Fi，并在两端「设置 → 局域网同步」中开启同步；
2. 在任意一端点击 **「生成 6 位配对码」**，在另一端输入该配对码完成首次信任配对；
3. 配对成功后即可永久自动无感同步，无需再次输入配对码。

---

## 常用快捷键（桌面端）

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + K` | 打开全局全文快搜与命令面板（键入 `#标签` 搜印签，键入 `>` 执行指令） |
| `Ctrl + Space` | 全局呼出快捷便签小窗（可在设置中自定义） |
| `Ctrl + S` | 立即保存当前笔记 |
| `/`（编辑器行首或空格后） | 呼出斜杠快捷插入菜单（图片 / 录音 / 待办 / 表格 / 公式 / 分割线等） |
| `V / B / H / A / R / O / T / N / M` | 图片标注画布快捷切换工具（选择 / 画笔 / 荧光笔 / 箭头 / 矩形 / 椭圆 / 文字 / 序号 / 马赛克） |

---

## 技术栈与项目结构

- **前端**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Konva（图片标注） + KaTeX + Shiki + i18next
- **后端核心**：Rust（Tauri v2）本地文件存储、全文检索引擎、ChaCha20-Poly1305 局域网同步协议、纯 Rust ZIP 备份写入器
- **Android 原生层**：Kotlin 原生悬浮球与悬浮速记窗（`FloatingBubbleService`）、媒体投影单帧截屏服务（`ScreenCaptureService`）、原生帧挡板与物理返回键路由（`MainActivity`）

```text
floral-notepaper/
├── src/                        # React 前端（主窗口、瀑布流卡片墙、东方印签系统、图片编辑器、长图渲染器等）
├── src-tauri/                  # Rust 核心（笔记存储、多级分类、回收站、局域网加密同步、附件与备份）
├── scripts/                    # 版本同步、命令契约校验、Android 权限/主题与 Kotlin 补丁脚本
└── Docs/                       # 更新日志、构建版本记录与截图资源
```

---

## 从源码构建

### 环境要求
- Node.js 20+ & npm
- Rust Stable Toolchain（Windows 桌面端需 MSVC + WebView2；Android 端另需 `aarch64-linux-android` target、Android SDK/NDK 27 与 JDK 17+）

### 常用命令

```bash
# 安装前端依赖
npm install

# 启动桌面端开发模式
npm run tauri dev

# 运行全量静态检查、单测与双端命令契约校验
npx tsc --noEmit
npx vitest run
npm run lint
npm run check:commands

# 构建桌面端生产安装包
npm run build
npx tauri build
```

---

## 文档与版本历史

- 用户向完整版本演进：[Docs/更新日志.md](Docs/更新日志.md)
- 构建产物、校验与技术复盘台账：[Docs/构建版本记录.md](Docs/构建版本记录.md)

## 致谢

本项目 Fork 自 [Achilng/floral-notepaper](https://github.com/Achilng/floral-notepaper)，感谢原作者构建的优雅底色与桌面便签基础框架。

## 许可证

基于 [MIT License](LICENSE) 开源。
