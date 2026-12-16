# TeXSketch · 手写 LaTeX 笔记

浏览器本地的多页手写 LaTeX 笔记：在 A4 等纸张上贴截图、放可实时预览的 LaTeX 文本框和数轴、用画笔 / 高亮笔 / 直线 / 矩形框 / 箭头圈画标注，内容自动保存在本机浏览器，可导出笔记文件、导出 PNG、打印或另存为 PDF。构建产物是单个 HTML 文件，可离线双击打开。

## 功能

- **多页纸张**：A4 / A5 / B5 / Letter / A3，支持纵向 / 横向与四种底纹（纯白、点阵、方格、暖纸）；添加 / 删除页面，换纸时自动把内容收进页面范围。
- **LaTeX 文本框**：点击页面即可放置，支持正文与 `$...$` / `$$...$$`、`\(...\)` / `\[...\]` 混排；可切换 **手写**（Excalifont + Xiaolai + rough.js 手绘线条）与 **标准 TeX**（MathJax 原始排版 + 衬线正文）两种风格，可调字号、行距、抖动、粗糙度、墨水颜色、随机笔触。公式语法出错时只在该文本框显示错误占位，不影响其他内容。
- **数轴**：可配置最小值、最大值、步长、标签间隔、小数位、箭头样式、字号与粗糙度。
- **截图贴图**：系统截图后直接 `Ctrl/⌘ + V` 粘贴，或拖入图片、通过工具栏「插入图片」选择文件；支持 PNG / JPEG / WebP / GIF，单张上限 25 MB；可拖动、四角等比缩放。
- **自由标注**：画笔、高亮笔（正片叠底荧光笔）、直线、矩形框、箭头；选中后可改颜色与粗细。
- **编辑操作**：选择工具点击 / 拖动 / 缩放 / 方向键微调（`Shift` 为 10px）、删除、撤销 / 重做（最多 100 步）；矩形框只命中边线，方便点击框内的内容。
- **本地保存与文件**：自动保存到浏览器 IndexedDB，刷新后仍在；可导出 / 导入 `.json` 笔记文件；导出当前页 3x PNG、复制 PNG 到剪贴板、打印 / 另存为 PDF。
- **离线单文件**：`dist/index.html` 内联字体、MathJax 与全部脚本，双击即可离线使用。

## 快速开始

需要 Node.js ≥ 20。

```bash
npm install
npm run dev      # 打开终端里显示的本地地址（默认 http://127.0.0.1:5173）
```

构建单文件离线版：

```bash
npm run build
```

产物在 `dist/index.html`（约 18 MB，已内联字体与 MathJax），无需联网。

### 打开方式

1. **推荐：双击 `TeXSketch.cmd`**（需要本机有 Node.js）。它会启动只监听 `127.0.0.1` 的本地静态服务并打开浏览器；端口被占用时自动换下一个端口。关闭命令行窗口即可停止服务。
2. **直接双击 `dist/index.html`**：离线单文件版，不依赖本地服务。构建产物使用经典脚本（非 ES Module）并附带 UTF-8 BOM，建议用最新版 Chrome / Edge 打开。
3. 项目根目录的 `index.html` 是 Vite 开发入口，不要直接双击；若在 `file://` 下误开，会自动跳转到 `dist/index.html`（需先执行过一次构建）。

## 操作与快捷键

| 操作 | 方式 |
| --- | --- |
| 文本框 | `T`，或点击工具栏「文本框」，再点击页面放置 |
| 数轴 | `N`，或点击「数轴」，再点击页面放置 |
| 画笔 / 高亮笔 | `P` / `H` |
| 直线 / 矩形框 / 箭头 | `L` / `R` / `A` |
| 选择工具 | `V` |
| 粘贴截图 | `Ctrl/⌘ + V`（焦点不在输入框时） |
| 删除所选 | `Delete` / `Backspace` |
| 微调位置 | 方向键 1px，`Shift + 方向键` 10px |
| 撤销 / 重做 | `Ctrl/⌘ + Z` / `Ctrl/⌘ + Shift + Z` 或 `Ctrl + Y` |
| 退出工具 / 取消选择 | `Esc`（文本框内 `Esc` 或 `Ctrl/⌘ + Enter` 结束编辑） |
| 导出当前页 PNG | `Ctrl/⌘ + S`，或点击「导出 PNG」 |
| 打印 / 另存 PDF | `Ctrl/⌘ + P`，或点击「打印 / PDF」 |
| 导出 / 导入笔记 | 顶栏「导出笔记」/「导入笔记」 |

编辑文本框时，输入结束后约 0.8 秒自动记入撤销栈并保存；清空内容后失焦会删除该文本框。

## 导出与备份

- **自动保存**：每次修改后约 0.4 秒写入浏览器 IndexedDB（数据库 `texsketch-notes`）。隐私模式下若本地存储不可用，会提示用「导出笔记」备份。
- **笔记文件**：顶栏「导出笔记」下载 `texsketch-note-<时间>.json`；「导入笔记」选择该文件并确认后替换当前笔记。
- **PNG**：导出当前页 3 倍分辨率 PNG（A4 纵向为 2382 × 3369 px）。
- **PDF**：打印流程会按纸张尺寸逐页生成图片并设置 `@page` 尺寸，使用「另存为 PDF」即可得到多页 PDF。

## 实现说明

- `src/math.js`：MathJax 排版与手写字形替换（`\mathbb{R}` 等双线体、运算符 / 分数线 / 根号手绘化）；`src/sketch.js` 提供共享 rough.js 生成器与路径绘制。
- `src/textbox.js`：文本框的 LaTeX 解析、换行排版与绘制（`prepareTextBox` / `drawTextBox`）。
- `src/paper.js` / `src/numberline.js` / `src/strokes.js`：纸张规格与底纹、数轴、标注笔迹。
- `src/scene.js`：文档模型、不可变元素更新、命中测试、控制点、换纸回流与撤销栈。
- `src/render.js`：按元素 id 缓存图片与文本框排版，负责页面准备、绘制、导出画布；图片与公式错误单独降级为占位。
- `src/store.js`：IndexedDB 读写、导入校验（`sanitizeDoc`）与笔记文件下载。
- `src/main.js`：页面 / 画布 / 侧栏交互、工具与快捷键、剪贴板粘贴、拖放、导入导出与打印。
- `vite.config.js`：单文件（经典脚本 + BOM）构建配置；`server.mjs` 与 `TeXSketch.cmd`：本地静态服务与双击启动。

```text
index.html              开发入口（含启动兜底脚本）
src/
  main.js               交互与状态控制
  scene.js              文档模型、几何命中、撤销栈
  render.js             页面准备、绘制与导出画布
  textbox.js            文本框解析 / 排版 / 绘制
  math.js               MathJax 排版与手写字形替换
  sketch.js             rough.js 共享生成器与路径绘制
  numberline.js         数轴
  strokes.js            标注笔迹
  paper.js              纸张规格、底纹
  store.js              IndexedDB 保存、笔记文件校验与下载
  fonts.js              字体加载与字体栈
  style.css             界面样式
dist/index.html         构建出的离线单文件版本
vite.config.js          Vite 单文件构建配置
server.mjs              本地静态服务器（TeXSketch.cmd 调用）
TeXSketch.cmd           Windows 双击启动脚本
public/licenses/        第三方字体与库的授权文本
```

## 已知限制

- 单个文本框使用自动解析（含 `$…$` / `$$…$$` 定界符走混合排版，无定界符且像公式时整框按公式排版）。
- 笔记文件内嵌图片 data URL，体积可能较大；单张图片上限 25 MB。
- `navigator.clipboard.read()` 在部分环境（含 `file://`）可能被拒绝，此时「粘贴图片」会提示改用 `Ctrl/⌘ + V`。
- 复制图片依赖浏览器 Clipboard API；被策略拒绝时请使用「导出 PNG」。
- 元素按创建顺序绘制，不提供图层顺序调整。
- `dist/index.html` 是单个约 18 MB 的 HTML（内联中文字体与 MathJax），首次打开可能需要一两秒。

## 字体与第三方资源

- **Excalifont** — Copyright (c) 2024 by Excalidraw，SIL Open Font License 1.1。见 `public/licenses/Excalifont-OFL.txt`。
- **Xiaolai（小赖字体）** — Copyright 2020–2024 LXGW 等，SIL Open Font License 1.1。见 `public/licenses/Xiaolai-LICENSE.txt`。
- **MathJax** — Apache License 2.0。见 `public/licenses/MathJax-LICENSE.txt`。
- **rough.js** — MIT License。见 `public/licenses/roughjs-LICENSE.txt`。

Excalidraw 官方自 2024 年底起以 Xiaolai 作为 Excalifont 的 CJK 回退字体，本项目沿用这一官方字体组合；Excalifont 不包含汉字。
