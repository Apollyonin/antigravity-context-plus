# Antigravity Context Plus

为 **Google Antigravity IDE**（兼容 VS Code）打造的右键增强插件，将常用文件、网页与代码块操作聚合在编辑器右键菜单 **「Antigravity 更多功能」** 中。

## 核心功能

1. **直接打开文件**
   - 在编辑器中右键点击文件路径（支持绝对路径、相对路径、`file://`、Markdown 链接、`src/app.js:42:10` 行列号格式、引号/反引号包裹的路径），直接跳转到对应文件并定位到指定行列。
   - 在资源管理器右键文件亦可直接打开；未识别到路径时自动弹出输入/选择器。
2. **在反重力内打开网址**
   - 自动识别光标处或选中的网址（支持 `https://`、`http://`、`www.`、Markdown 链接与 HTML `href`），在 Antigravity 内部面板中打开。
   - 内置增强 Webview 浏览器提供地址栏、刷新、复制网址及「外部浏览器打开」一键切换，并可在设置中切换为 IDE 自带的 `Simple Browser`。
3. **在外部浏览器打开网址**
   - 同样支持智能识别光标处/选中文本/剪贴板网址，一键调用系统默认外部浏览器打开。
4. **打开文件路径**
   - 在编辑器中右键路径文本时，自动在系统文件管理器（Windows 资源管理器 / macOS Finder / Linux 文件管理器）中定位该文件或打开该目录。
   - 未选中路径或在标签页/资源管理器右键时，直接定位当前文件所在目录。
5. **修改代码块内的代码，并且可复制更改后的代码**
   - 自动识别光标所在的 Markdown 围栏代码块（```` ``` ```` / `~~~`）或当前选中的代码片段。
   - 在侧边打开可视化代码编辑面板，支持 Tab 缩进、行号显示、查找替换、一键重置、**复制更改后的代码**、**复制为 Markdown 代码块**，以及可选的**应用回原文档**。

## 安装与使用

### 方式一：打包为 `.vsix` 安装（推荐）

```bash
npm run package
```

生成 `antigravity-context-plus-1.0.0.vsix` 后，在 Antigravity IDE 中打开扩展视图（`Ctrl+Shift+X`）→ 右上角 `...` → **从 VSIX 安装 (Install from VSIX...)** 即可。

### 方式二：本地调试运行

1. 在 Antigravity IDE 中打开 `antigravity-context-plus` 目录。
2. 按 `F5` 启动扩展开发宿主窗口即可体验全部右键菜单功能。

## 运行测试

```bash
npm test
```

## 插件配置

- `antigravityContextPlus.internalBrowserMode`：可选 `webview`（默认）或 `simpleBrowser`。
- `antigravityContextPlus.defaultUrlScheme`：无协议头网址默认补全协议，可选 `https`（默认）或 `http`。
