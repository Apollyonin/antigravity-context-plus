'use strict';

// Antigravity Context Plus v1.0.0 (Electron Main Process Mount Module)
// Provides right-click context menu features inside Antigravity Desktop:
// 1. 直接打开文件
// 2. 在反重力内打开网址
// 3. 在外部浏览器打开网址
// 4. 打开文件路径
// 5. 修改代码块内的代码，并且可复制更改后的代码

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  BrowserWindow,
  Menu,
  clipboard,
  dialog,
  ipcMain,
  shell
} = require('electron');

const PLUGIN_HOME = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-context-plus');
const EDITOR_HTML_PATH = path.join(PLUGIN_HOME, 'desktop', 'code-editor.html');
const PRELOAD_PATH = path.join(__dirname, 'context-plus-preload.js');

const attached = new WeakSet();
let ipcRegistered = false;
let internalBrowserWin = null;

function ensureIpcHandlers() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle('acp:copy-text', (_event, text) => {
    clipboard.writeText(String(text ?? ''));
    return true;
  });

  ipcMain.on('acp:close-editor', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      win.close();
    }
  });
}

function trimUrlTrailing(raw) {
  let result = String(raw || '').trim();
  const trailing = /[.,;:!?'"\]}>。，；：！？、）】》」』”’]+$/;
  while (result.length > 0) {
    const before = result;
    result = result.replace(trailing, '');
    if (result.endsWith(')')) {
      const openCount = (result.match(/\(/g) || []).length;
      const closeCount = (result.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        result = result.slice(0, -1);
      }
    }
    if (result === before) break;
  }
  return result;
}

function normalizeUrl(input) {
  if (!input || typeof input !== 'string') return null;
  let candidate = input.trim().replace(/^[<"'`]+|[>"'`]+$/g, '');
  candidate = trimUrlTrailing(candidate);
  if (!candidate) return null;

  if (/^www\./i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/:?#].*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function extractUrl(text) {
  if (!text || typeof text !== 'string') return null;
  const m = text.match(/\b(?:https?:\/\/|www\.)[^\s<>"'`]+/i);
  if (m) {
    return normalizeUrl(m[0]);
  }
  return normalizeUrl(text);
}

function extractLocalPath(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text.trim();
  if (!cleaned || /^https?:\/\//i.test(cleaned)) return null;

  const candidates = [];

  // 1. file:// URI
  const fileUriMatch = cleaned.match(/file:\/\/\/[^\s<>"'`)]+/i);
  if (fileUriMatch) {
    try {
      candidates.push(fileURLToPath(fileUriMatch[0]));
    } catch {
      // ignore
    }
  }

  // 2. Quoted or backtick-wrapped path (supports spaces)
  const quotedMatches = cleaned.matchAll(/(["'`])([^"'`\r\n]+)\1/g);
  for (const qm of quotedMatches) {
    candidates.push(qm[2].trim());
  }

  // 3. Windows absolute path (supports spaces up to newline/quote/bracket)
  const winMatch = cleaned.match(/[a-zA-Z]:[\\/][^\r\n"'`<>|*?\]]+/);
  if (winMatch) {
    candidates.push(winMatch[0].trim().replace(/[.,;。，；：！？)]+$/, ''));
  }

  // 4. Whole trimmed string
  candidates.push(cleaned.replace(/^["'`<]+|["'`>]+$/g, ''));

  for (let cand of candidates) {
    if (!cand) continue;
    // Strip :line or :line:col
    cand = cand.replace(/^((?:[a-zA-Z]:)?[^:\r\n]+):(\d+)(?::(\d+))?$/, '$1');
    if (cand.startsWith('~/') || cand.startsWith('~\\')) {
      cand = path.join(os.homedir(), cand.slice(2));
    }
    if (fs.existsSync(cand)) {
      return cand;
    }
  }

  return null;
}

async function probeDomAtPoint(wc, x, y) {
  const script = `(() => {
    try {
      const el = document.elementFromPoint(${Number(x) || 0}, ${Number(y) || 0});
      if (!el) return null;
      const a = el.closest('a[href]');
      const pre = el.closest('pre');
      const codeEl = pre ? (pre.querySelector('code') || pre) : el.closest('code');
      let codeBlockText = '';
      let codeBlockLang = '';
      if (pre) {
        codeBlockText = (codeEl && codeEl.innerText) ? codeEl.innerText : (pre.innerText || '');
        const cls = ((codeEl && codeEl.className) || '') + ' ' + (pre.className || '');
        const langMatch = cls.match(/language-([a-zA-Z0-9_+#.-]+)/i);
        if (langMatch) codeBlockLang = langMatch[1];
        if (!codeBlockLang && pre.getAttribute) {
          codeBlockLang = pre.getAttribute('data-language') || '';
        }
      }
      const inlineText = (el.innerText || el.textContent || '').slice(0, 1000);
      return {
        linkHref: a ? a.href : '',
        codeBlockText,
        codeBlockLang,
        inlineText
      };
    } catch {
      return null;
    }
  })()`;

  try {
    return await wc.executeJavaScript(script, true);
  } catch {
    return null;
  }
}

function openUrlInAntigravityWindow(parentWin, url) {
  if (internalBrowserWin && !internalBrowserWin.isDestroyed()) {
    internalBrowserWin.loadURL(url);
    internalBrowserWin.show();
    internalBrowserWin.focus();
    return;
  }

  internalBrowserWin = new BrowserWindow({
    width: 1120,
    height: 780,
    parent: parentWin && !parentWin.isDestroyed() ? parentWin : undefined,
    title: `反重力内置浏览器 · ${url}`,
    autoHideMenuBar: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  const browserMenu = Menu.buildFromTemplate([
    {
      label: '导航',
      submenu: [
        { label: '后退', accelerator: 'Alt+Left', click: () => internalBrowserWin && internalBrowserWin.webContents.canGoBack() && internalBrowserWin.webContents.goBack() },
        { label: '前进', accelerator: 'Alt+Right', click: () => internalBrowserWin && internalBrowserWin.webContents.canGoForward() && internalBrowserWin.webContents.goForward() },
        { label: '刷新', accelerator: 'F5', click: () => internalBrowserWin && internalBrowserWin.webContents.reload() },
        { type: 'separator' },
        {
          label: '复制当前网址',
          click: () => {
            if (internalBrowserWin && !internalBrowserWin.isDestroyed()) {
              clipboard.writeText(internalBrowserWin.webContents.getURL());
            }
          }
        },
        {
          label: '在外部浏览器打开当前页',
          click: () => {
            if (internalBrowserWin && !internalBrowserWin.isDestroyed()) {
              shell.openExternal(internalBrowserWin.webContents.getURL());
            }
          }
        }
      ]
    }
  ]);
  internalBrowserWin.setMenu(browserMenu);

  internalBrowserWin.webContents.on('page-title-updated', (_e, title) => {
    if (internalBrowserWin && !internalBrowserWin.isDestroyed()) {
      internalBrowserWin.setTitle(`反重力内置浏览器 · ${title}`);
    }
  });

  internalBrowserWin.on('closed', () => {
    internalBrowserWin = null;
  });

  internalBrowserWin.loadURL(url);
}

function openCodeBlockEditorWindow(parentWin, code, language) {
  const editorWin = new BrowserWindow({
    width: 820,
    height: 600,
    parent: parentWin && !parentWin.isDestroyed() ? parentWin : undefined,
    title: `修改代码块并复制${language ? ` · ${language}` : ''}`,
    backgroundColor: '#13151a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: fs.existsSync(PRELOAD_PATH) ? PRELOAD_PATH : undefined,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const initPayload = JSON.stringify({
    code: String(code || ''),
    language: String(language || ''),
    title: `修改代码块并复制${language ? ` (${language})` : ''}`
  }).replace(/</g, '\\u003c');

  editorWin.webContents.once('did-finish-load', () => {
    if (!editorWin.isDestroyed()) {
      editorWin.webContents.executeJavaScript(
        `window.__ACP_INIT__ && window.__ACP_INIT__(${initPayload});`,
        true
      ).catch(() => {});
    }
  });

  if (fs.existsSync(EDITOR_HTML_PATH)) {
    editorWin.loadFile(EDITOR_HTML_PATH);
  } else {
    const fallbackHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>body{margin:0;background:#13151a;color:#e6edf3;display:flex;flex-direction:column;height:100vh;font-family:sans-serif}textarea{flex:1;background:#13151a;color:#e6edf3;border:none;padding:12px;font-family:Consolas,monospace;font-size:13.5px;outline:none}div{padding:10px;background:#1a1d24;display:flex;gap:8px}button{padding:6px 14px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer}</style></head><body><textarea id="t"></textarea><div><button id="b">复制更改后的代码</button></div><script>window.__ACP_INIT__=p=>{document.getElementById('t').value=p.code||''};document.getElementById('b').onclick=async()=>{const v=document.getElementById('t').value;if(window.contextPlusBridge){await window.contextPlusBridge.copyText(v)}else{await navigator.clipboard.writeText(v)}document.getElementById('b').textContent='✓ 已复制'};</script></body></html>`;
    editorWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(fallbackHtml)}`);
  }
}

exports.attach = function attach(wc, win) {
  if (!wc || typeof wc !== 'object' || attached.has(wc)) return;
  attached.add(wc);
  ensureIpcHandlers();

  wc.on('context-menu', async (event, params) => {
    try {
      const parentWin = win && !win.isDestroyed()
        ? win
        : BrowserWindow.fromWebContents(wc);

      const probe = await probeDomAtPoint(wc, params.x, params.y);
      const selectionText = (params.selectionText || '').trim();
      const clipText = (clipboard.readText() || '').trim();

      // 识别网址
      const detectedUrl =
        normalizeUrl(params.linkURL) ||
        normalizeUrl(probe && probe.linkHref) ||
        extractUrl(selectionText) ||
        extractUrl(probe && probe.inlineText) ||
        extractUrl(clipText);

      // 识别本地文件路径
      const detectedPath =
        extractLocalPath(selectionText) ||
        extractLocalPath(probe && probe.inlineText) ||
        extractLocalPath(clipText);

      // 识别代码块
      const codeText =
        (probe && probe.codeBlockText && probe.codeBlockText.trim())
          ? probe.codeBlockText
          : selectionText;
      const codeLang = (probe && probe.codeBlockLang) || '';

      const template = [];

      // 保留基础编辑操作，避免覆盖原生右键体验
      if (params.isEditable) {
        template.push(
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '复制' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
          { type: 'separator' }
        );
      } else if (selectionText) {
        template.push(
          { role: 'copy', label: '复制' },
          { type: 'separator' }
        );
      }

      const fileLabelSuffix = detectedPath ? ` (${path.basename(detectedPath)})` : '';
      const urlLabelSuffix = detectedUrl
        ? ` (${detectedUrl.length > 36 ? detectedUrl.slice(0, 36) + '…' : detectedUrl})`
        : '';

      template.push({
        label: 'Antigravity 更多功能',
        submenu: [
          {
            label: `直接打开文件${fileLabelSuffix}`,
            click: async () => {
              let target = detectedPath;
              if (!target) {
                const picked = await dialog.showOpenDialog(parentWin || undefined, {
                  title: '选择要直接打开的文件',
                  properties: ['openFile']
                });
                if (!picked.canceled && picked.filePaths[0]) {
                  target = picked.filePaths[0];
                }
              }
              if (target) {
                await shell.openPath(target);
              }
            }
          },
          {
            label: `打开文件路径${fileLabelSuffix}`,
            click: async () => {
              let target = detectedPath;
              if (!target) {
                const picked = await dialog.showOpenDialog(parentWin || undefined, {
                  title: '选择要定位的文件或文件夹',
                  properties: ['openFile', 'openDirectory']
                });
                if (!picked.canceled && picked.filePaths[0]) {
                  target = picked.filePaths[0];
                }
              }
              if (target && fs.existsSync(target)) {
                const stat = fs.statSync(target);
                if (stat.isDirectory()) {
                  await shell.openPath(target);
                } else {
                  shell.showItemInFolder(target);
                }
              }
            }
          },
          { type: 'separator' },
          {
            label: `在反重力内打开网址${urlLabelSuffix}`,
            enabled: Boolean(detectedUrl),
            click: () => {
              if (detectedUrl) {
                openUrlInAntigravityWindow(parentWin, detectedUrl);
              }
            }
          },
          {
            label: `在外部浏览器打开网址${urlLabelSuffix}`,
            enabled: Boolean(detectedUrl),
            click: () => {
              if (detectedUrl) {
                shell.openExternal(detectedUrl);
              }
            }
          },
          { type: 'separator' },
          {
            label: codeText ? '修改代码块并复制' : '修改代码并复制（打开编辑器）',
            click: () => {
              openCodeBlockEditorWindow(parentWin, codeText || clipText || '', codeLang);
            }
          }
        ]
      });

      const menu = Menu.buildFromTemplate(template);
      menu.popup({ window: parentWin || undefined });
    } catch (err) {
      console.error('[context-plus] context-menu error:', err && err.message);
    }
  });
};
