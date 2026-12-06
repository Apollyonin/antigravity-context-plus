const vscode = require('vscode');
const crypto = require('crypto');

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCodeBlockEditorHtml(payload, nonce) {
  const safeTitle = escapeHtml(payload.sourceLabel || '代码块');
  const safeLang = escapeHtml(payload.language || 'text');
  const initialDataJson = JSON.stringify({
    code: payload.code || '',
    language: payload.language || '',
    canApply: Boolean(payload.canApply)
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>修改代码块并复制</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: var(--vscode-editor-background);
      color: var(--vscode-editor-foreground);
      font-family: var(--vscode-font-family);
      font-size: 13px;
      display: flex;
      flex-direction: column;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      padding: 10px 14px;
      background: var(--vscode-sideBar-background);
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .meta {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .badge {
      padding: 2px 8px;
      border-radius: 10px;
      font-size: 11px;
      font-weight: 600;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      text-transform: uppercase;
    }
    .source-label {
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .status {
      font-size: 11.5px;
      color: var(--vscode-descriptionForeground);
    }
    .status.modified {
      color: var(--vscode-gitDecoration-modifiedResourceForeground, #e2c08d);
    }
    .replace-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 14px;
      background: var(--vscode-editorWidget-background);
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .replace-bar input {
      flex: 1;
      min-width: 130px;
      height: 26px;
      padding: 0 8px;
      border-radius: 4px;
      border: 1px solid var(--vscode-input-border, transparent);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-size: 12px;
      outline: none;
    }
    .replace-bar input:focus {
      border-color: var(--vscode-focusBorder);
    }
    .editor-wrap {
      flex: 1;
      display: flex;
      min-height: 0;
      overflow: hidden;
      position: relative;
    }
    .gutter {
      width: 48px;
      padding: 12px 8px 12px 0;
      text-align: right;
      user-select: none;
      overflow: hidden;
      background: var(--vscode-editorGutter-background, var(--vscode-editor-background));
      color: var(--vscode-editorLineNumber-foreground);
      font-family: var(--vscode-editor-font-family, Consolas, monospace);
      font-size: var(--vscode-editor-font-size, 13px);
      line-height: 1.55;
      border-right: 1px solid var(--vscode-panel-border);
      flex-shrink: 0;
    }
    textarea#codeInput {
      flex: 1;
      width: 100%;
      height: 100%;
      padding: 12px 14px;
      border: none;
      outline: none;
      resize: none;
      background: var(--vscode-editor-background);
      color: var(--vscode-editor-foreground);
      font-family: var(--vscode-editor-font-family, Consolas, monospace);
      font-size: var(--vscode-editor-font-size, 13px);
      line-height: 1.55;
      tab-size: 2;
      white-space: pre;
      overflow: auto;
    }
    .footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      padding: 10px 14px;
      background: var(--vscode-sideBar-background);
      border-top: 1px solid var(--vscode-panel-border);
    }
    .actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    button {
      height: 28px;
      padding: 0 12px;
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
      font-weight: 600;
    }
    button.primary:hover {
      background: var(--vscode-button-hoverBackground);
    }
    button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .hint {
      font-size: 11.5px;
      color: var(--vscode-descriptionForeground);
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="meta">
      <span class="badge">${safeLang}</span>
      <span class="source-label">${safeTitle}</span>
    </div>
    <span id="statusText" class="status">未修改</span>
  </div>

  <div class="replace-bar">
    <input id="findInput" type="text" placeholder="查找文本..." />
    <input id="replaceInput" type="text" placeholder="替换为..." />
    <button id="replaceAllBtn">全部替换</button>
  </div>

  <div class="editor-wrap">
    <div id="gutter" class="gutter">1</div>
    <textarea id="codeInput" spellcheck="false"></textarea>
  </div>

  <div class="footer">
    <div class="actions">
      <button id="copyBtn" class="primary">复制更改后的代码</button>
      <button id="copyMarkdownBtn">复制为 Markdown 代码块</button>
      <button id="applyBtn">应用回原文档</button>
      <button id="resetBtn">重置</button>
    </div>
    <span class="hint">Ctrl+Shift+C 复制 · Ctrl+S 应用回文档</span>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const initial = ${initialDataJson};
    const originalCode = initial.code;

    const codeInput = document.getElementById('codeInput');
    const gutter = document.getElementById('gutter');
    const statusText = document.getElementById('statusText');
    const findInput = document.getElementById('findInput');
    const replaceInput = document.getElementById('replaceInput');
    const replaceAllBtn = document.getElementById('replaceAllBtn');
    const copyBtn = document.getElementById('copyBtn');
    const copyMarkdownBtn = document.getElementById('copyMarkdownBtn');
    const applyBtn = document.getElementById('applyBtn');
    const resetBtn = document.getElementById('resetBtn');

    codeInput.value = originalCode;
    if (!initial.canApply) {
      applyBtn.disabled = true;
      applyBtn.title = '当前无可写回的原文档范围';
    }

    function updateGutterAndStatus() {
      const value = codeInput.value;
      const lineCount = value.split('\\n').length;
      const nums = [];
      for (let i = 1; i <= lineCount; i++) {
        nums.push(i);
      }
      gutter.textContent = nums.join('\\n');

      const isModified = value !== originalCode;
      statusText.textContent = (isModified ? '已修改' : '未修改') + ' · ' + lineCount + ' 行 · ' + value.length + ' 字符';
      statusText.classList.toggle('modified', isModified);
    }

    codeInput.addEventListener('input', updateGutterAndStatus);
    codeInput.addEventListener('scroll', () => {
      gutter.scrollTop = codeInput.scrollTop;
    });

    // 支持 Tab 缩进
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = codeInput.selectionStart;
        const end = codeInput.selectionEnd;
        const value = codeInput.value;
        codeInput.value = value.substring(0, start) + '  ' + value.substring(end);
        codeInput.selectionStart = codeInput.selectionEnd = start + 2;
        updateGutterAndStatus();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copyCode(false);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!applyBtn.disabled) {
          vscode.postMessage({ type: 'apply', code: codeInput.value });
        }
      }
    });

    replaceAllBtn.addEventListener('click', () => {
      const findText = findInput.value;
      if (!findText) return;
      const replaceText = replaceInput.value;
      const updated = codeInput.value.split(findText).join(replaceText);
      if (updated !== codeInput.value) {
        codeInput.value = updated;
        updateGutterAndStatus();
      }
    });

    function flashButton(btn, tempText) {
      const prev = btn.textContent;
      btn.textContent = tempText;
      setTimeout(() => { btn.textContent = prev; }, 1400);
    }

    function copyCode(asMarkdown) {
      let text = codeInput.value;
      if (asMarkdown) {
        const lang = initial.language || '';
        text = '\`\`\`' + lang + '\\n' + text + '\\n\`\`\`';
      }
      vscode.postMessage({ type: 'copy', code: text, asMarkdown });
      flashButton(asMarkdown ? copyMarkdownBtn : copyBtn, '✓ 已复制');
    }

    copyBtn.addEventListener('click', () => copyCode(false));
    copyMarkdownBtn.addEventListener('click', () => copyCode(true));

    applyBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'apply', code: codeInput.value });
      flashButton(applyBtn, '✓ 已应用');
    });

    resetBtn.addEventListener('click', () => {
      codeInput.value = originalCode;
      updateGutterAndStatus();
    });

    updateGutterAndStatus();
  </script>
</body>
</html>`;
}

/**
 * 打开可视化代码块编辑器面板，支持修改后一键复制或写回原文档。
 * @param {{
 *   code: string,
 *   language: string,
 *   sourceLabel: string,
 *   documentUri?: vscode.Uri,
 *   range?: vscode.Range
 * }} options
 */
function openCodeBlockEditor(options) {
  const panel = vscode.window.createWebviewPanel(
    'antigravityContextPlus.codeBlockEditor',
    `编辑代码块 · ${options.language || 'code'}`,
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true
    }
  );

  const nonce = crypto.randomBytes(16).toString('hex');
  const canApply = Boolean(options.documentUri && options.range);

  panel.webview.html = renderCodeBlockEditorHtml(
    {
      code: options.code,
      language: options.language,
      sourceLabel: options.sourceLabel,
      canApply
    },
    nonce
  );

  let currentRange = options.range;

  panel.webview.onDidReceiveMessage(async (msg) => {
    if (!msg || typeof msg !== 'object') {
      return;
    }

    if (msg.type === 'copy') {
      await vscode.env.clipboard.writeText(msg.code || '');
      vscode.window.showInformationMessage(
        msg.asMarkdown ? '已复制为 Markdown 代码块' : '已复制更改后的代码到剪贴板'
      );
    } else if (msg.type === 'apply' && options.documentUri && currentRange) {
      try {
        const doc = await vscode.workspace.openTextDocument(options.documentUri);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(options.documentUri, currentRange, msg.code || '');
        const ok = await vscode.workspace.applyEdit(edit);
        if (ok) {
          // 更新范围以便连续多次应用写回
          const startPos = currentRange.start;
          const newLines = (msg.code || '').split('\n');
          const endLine = startPos.line + newLines.length - 1;
          const endChar =
            newLines.length === 1
              ? startPos.character + newLines[0].length
              : newLines[newLines.length - 1].length;
          currentRange = new vscode.Range(startPos, new vscode.Position(endLine, endChar));
          await vscode.window.showTextDocument(doc, { preserveFocus: true, preview: false });
          vscode.window.showInformationMessage('已将修改后的代码写回原文档');
        } else {
          vscode.window.showWarningMessage('写回原文档失败，请手动复制粘贴');
        }
      } catch (err) {
        vscode.window.showErrorMessage(`写回原文档出错：${err.message || err}`);
      }
    }
  });
}

module.exports = {
  openCodeBlockEditor
};
