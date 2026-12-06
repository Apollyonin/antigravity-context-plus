const vscode = require('vscode');
const crypto = require('crypto');
const { normalizeUrl } = require('./detectors');

let browserPanel = null;

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getPanelTitle(url) {
  try {
    const host = new URL(url).hostname;
    return `反重力浏览器 · ${host}`;
  } catch {
    return '反重力浏览器';
  }
}

function renderBrowserHtml(url, nonce) {
  const safeUrl = escapeHtml(url);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src https: http:;" />
  <title>反重力内置浏览器</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--vscode-editor-background);
      color: var(--vscode-editor-foreground);
      font-family: var(--vscode-font-family);
      font-size: 13px;
      display: flex;
      flex-direction: column;
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 10px;
      background: var(--vscode-titleBar-activeBackground, var(--vscode-sideBar-background));
      border-bottom: 1px solid var(--vscode-panel-border);
      flex-shrink: 0;
    }
    .url-input {
      flex: 1;
      height: 28px;
      padding: 0 10px;
      border-radius: 4px;
      border: 1px solid var(--vscode-input-border, transparent);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-size: 12.5px;
      outline: none;
    }
    .url-input:focus {
      border-color: var(--vscode-focusBorder);
    }
    button {
      height: 28px;
      padding: 0 10px;
      border-radius: 4px;
      border: 1px solid transparent;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      cursor: pointer;
      font-size: 12px;
      white-space: nowrap;
    }
    button:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    button.primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    button.primary:hover {
      background: var(--vscode-button-hoverBackground);
    }
    .notice {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 12px;
      font-size: 11.5px;
      background: var(--vscode-editorWidget-background);
      border-bottom: 1px solid var(--vscode-panel-border);
      color: var(--vscode-descriptionForeground);
      flex-shrink: 0;
    }
    .notice.hidden { display: none; }
    .notice-close {
      background: transparent;
      color: var(--vscode-descriptionForeground);
      height: 20px;
      padding: 0 6px;
    }
    iframe {
      flex: 1;
      width: 100%;
      border: none;
      background: #ffffff;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <input id="urlInput" class="url-input" type="text" value="${safeUrl}" placeholder="输入网址后按 Enter 访问..." />
    <button id="goBtn" class="primary" title="访问此网址">前往</button>
    <button id="reloadBtn" title="重新加载">刷新</button>
    <button id="copyBtn" title="复制当前网址">复制链接</button>
    <button id="externalBtn" title="在系统默认浏览器中打开">外部打开</button>
  </div>
  <div id="notice" class="notice">
    <span>提示：若部分网站因安全策略（X-Frame-Options / CSP）无法在内置窗口中嵌入显示，可点击右上角「外部打开」。</span>
    <button id="closeNoticeBtn" class="notice-close" title="隐藏提示">✕</button>
  </div>
  <iframe id="viewport" src="${safeUrl}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"></iframe>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const urlInput = document.getElementById('urlInput');
    const viewport = document.getElementById('viewport');
    const goBtn = document.getElementById('goBtn');
    const reloadBtn = document.getElementById('reloadBtn');
    const copyBtn = document.getElementById('copyBtn');
    const externalBtn = document.getElementById('externalBtn');
    const notice = document.getElementById('notice');
    const closeNoticeBtn = document.getElementById('closeNoticeBtn');

    function navigate() {
      const value = urlInput.value.trim();
      if (!value) return;
      vscode.postMessage({ type: 'navigate', url: value });
    }

    goBtn.addEventListener('click', navigate);
    urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        navigate();
      }
    });

    reloadBtn.addEventListener('click', () => {
      const current = viewport.src;
      viewport.src = 'about:blank';
      setTimeout(() => { viewport.src = current; }, 50);
    });

    copyBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'copyUrl', url: urlInput.value.trim() });
    });

    externalBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'openExternal', url: urlInput.value.trim() });
    });

    closeNoticeBtn.addEventListener('click', () => {
      notice.classList.add('hidden');
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && msg.type === 'loadUrl' && msg.url) {
        urlInput.value = msg.url;
        viewport.src = msg.url;
      }
    });
  </script>
</body>
</html>`;
}

/**
 * 在 Antigravity 内置面板中打开网址。
 * @param {string} url
 */
async function openUrlInWebviewBrowser(url) {
  if (browserPanel) {
    browserPanel.title = getPanelTitle(url);
    browserPanel.reveal(vscode.ViewColumn.Beside);
    browserPanel.webview.postMessage({ type: 'loadUrl', url });
    return;
  }

  browserPanel = vscode.window.createWebviewPanel(
    'antigravityContextPlus.internalBrowser',
    getPanelTitle(url),
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true
    }
  );

  const nonce = crypto.randomBytes(16).toString('hex');
  browserPanel.webview.html = renderBrowserHtml(url, nonce);

  browserPanel.webview.onDidReceiveMessage(async (msg) => {
    if (!msg || typeof msg !== 'object') {
      return;
    }
    const defaultScheme = vscode.workspace
      .getConfiguration('antigravityContextPlus')
      .get('defaultUrlScheme', 'https');

    if (msg.type === 'navigate') {
      const normalized = normalizeUrl(msg.url, defaultScheme);
      if (!normalized) {
        vscode.window.showWarningMessage(`无法识别的网址：${msg.url}`);
        return;
      }
      browserPanel.title = getPanelTitle(normalized);
      browserPanel.webview.postMessage({ type: 'loadUrl', url: normalized });
    } else if (msg.type === 'copyUrl') {
      await vscode.env.clipboard.writeText(msg.url || url);
      vscode.window.showInformationMessage('已复制网址到剪贴板');
    } else if (msg.type === 'openExternal') {
      const normalized = normalizeUrl(msg.url || url, defaultScheme);
      if (normalized) {
        await vscode.env.openExternal(vscode.Uri.parse(normalized));
      }
    }
  });

  browserPanel.onDidDispose(() => {
    browserPanel = null;
  });
}

module.exports = {
  openUrlInWebviewBrowser
};
