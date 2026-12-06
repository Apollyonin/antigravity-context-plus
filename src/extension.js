const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const {
  normalizeUrl,
  extractUrlFromText,
  extractFilePathCandidate,
  resolveLocalPath,
  findCodeBlockAtLine
} = require('./detectors');
const { openUrlInWebviewBrowser } = require('./webviewBrowser');
const { openCodeBlockEditor } = require('./codeBlockEditor');

function getWorkspaceDirs() {
  return (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
}

function getDefaultScheme() {
  return vscode.workspace
    .getConfiguration('antigravityContextPlus')
    .get('defaultUrlScheme', 'https');
}

/**
 * 从编辑器选区、光标所在行或剪贴板中提取网址；若未识别则弹窗让用户输入。
 * @param {string} promptTitle
 * @returns {Promise<string | null>}
 */
async function resolveTargetUrl(promptTitle) {
  const defaultScheme = getDefaultScheme();
  const editor = vscode.window.activeTextEditor;

  if (editor) {
    const selection = editor.selection;
    if (!selection.isEmpty) {
      const selectedText = editor.document.getText(selection);
      const fromSelection = extractUrlFromText(selectedText, -1, defaultScheme);
      if (fromSelection) {
        return fromSelection;
      }
    }

    const lineText = editor.document.lineAt(selection.active.line).text;
    const fromLine = extractUrlFromText(lineText, selection.active.character, defaultScheme);
    if (fromLine) {
      return fromLine;
    }
  }

  // 若光标处无网址，尝试读取剪贴板作为默认建议
  let clipboardDefault = '';
  try {
    const clip = await vscode.env.clipboard.readText();
    const fromClip = extractUrlFromText(clip, -1, defaultScheme);
    if (fromClip) {
      clipboardDefault = fromClip;
    }
  } catch {
    // 忽略剪贴板读取异常
  }

  const input = await vscode.window.showInputBox({
    title: promptTitle,
    prompt: '请输入要打开的网址（支持 http://、https:// 或 www.）',
    value: clipboardDefault,
    placeHolder: 'https://example.com'
  });

  if (!input) {
    return null;
  }

  const normalized = normalizeUrl(input, defaultScheme);
  if (!normalized) {
    vscode.window.showWarningMessage(`无法识别的网址格式：${input}`);
    return null;
  }
  return normalized;
}

/**
 * 解析当前目标文件路径（兼容资源管理器右键 Uri 与编辑器文本路径）。
 * @param {vscode.Uri | undefined} resourceUri
 * @param {{ fallbackToActiveDocument?: boolean }} [options]
 * @returns {Promise<{ fsPath: string, line?: number, column?: number } | null>}
 */
async function resolveTargetFilePath(resourceUri, options = {}) {
  if (resourceUri && resourceUri.fsPath) {
    return { fsPath: resourceUri.fsPath };
  }

  const editor = vscode.window.activeTextEditor;
  const currentFileDir =
    editor && editor.document.uri.scheme === 'file'
      ? path.dirname(editor.document.uri.fsPath)
      : '';
  const workspaceDirs = getWorkspaceDirs();

  if (editor) {
    const selection = editor.selection;
    const selectedText = selection.isEmpty ? '' : editor.document.getText(selection);
    const lineText = editor.document.lineAt(selection.active.line).text;
    const candidate = extractFilePathCandidate(lineText, selection.active.character, selectedText);

    if (candidate) {
      const resolved = resolveLocalPath(candidate.rawPath, {
        currentFileDir,
        workspaceDirs
      });
      if (resolved && resolved.exists) {
        return {
          fsPath: resolved.fsPath,
          line: candidate.line,
          column: candidate.column
        };
      }
      // 如果用户明确选中了文本但文件不存在，提示并返回
      if (selectedText.trim() && resolved) {
        return {
          fsPath: resolved.fsPath,
          line: candidate.line,
          column: candidate.column
        };
      }
    }

    if (options.fallbackToActiveDocument && editor.document.uri.scheme === 'file') {
      return { fsPath: editor.document.uri.fsPath };
    }
  }

  return null;
}

/**
 * 1. 直接打开文件
 * @param {vscode.Uri | undefined} resourceUri
 */
async function handleOpenFileDirectly(resourceUri) {
  let target = await resolveTargetFilePath(resourceUri, { fallbackToActiveDocument: false });

  if (!target) {
    const input = await vscode.window.showInputBox({
      title: '直接打开文件',
      prompt: '未在光标处检测到文件路径，请输入绝对路径或相对工作区路径',
      placeHolder: '例如：src/extension.js 或 C:\\path\\to\\file.txt'
    });
    if (!input || !input.trim()) {
      return;
    }
    const editor = vscode.window.activeTextEditor;
    const currentFileDir =
      editor && editor.document.uri.scheme === 'file'
        ? path.dirname(editor.document.uri.fsPath)
        : '';
    const resolved = resolveLocalPath(input.trim(), {
      currentFileDir,
      workspaceDirs: getWorkspaceDirs()
    });
    if (!resolved) {
      vscode.window.showWarningMessage(`无法解析路径：${input}`);
      return;
    }
    target = { fsPath: resolved.fsPath };
  }

  if (!fs.existsSync(target.fsPath)) {
    vscode.window.showWarningMessage(`文件不存在：${target.fsPath}`);
    return;
  }

  const stat = fs.statSync(target.fsPath);
  const targetUri = vscode.Uri.file(target.fsPath);

  if (stat.isDirectory()) {
    await vscode.commands.executeCommand('revealFileInOS', targetUri);
    return;
  }

  try {
    const doc = await vscode.workspace.openTextDocument(targetUri);
    const shown = await vscode.window.showTextDocument(doc, { preview: false });
    if (target.line && target.line > 0) {
      const lineIdx = Math.min(target.line - 1, Math.max(0, doc.lineCount - 1));
      const colIdx = Math.max(0, (target.column || 1) - 1);
      const pos = new vscode.Position(lineIdx, colIdx);
      shown.selection = new vscode.Selection(pos, pos);
      shown.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    }
  } catch {
    // 非文本/二进制文件（如图片、PDF 等）使用 vscode.open 打开
    await vscode.commands.executeCommand('vscode.open', targetUri);
  }
}

/**
 * 2. 在反重力内打开网址
 */
async function handleOpenUrlInAntigravity() {
  const url = await resolveTargetUrl('在反重力内打开网址');
  if (!url) {
    return;
  }

  const mode = vscode.workspace
    .getConfiguration('antigravityContextPlus')
    .get('internalBrowserMode', 'webview');

  if (mode === 'simpleBrowser') {
    try {
      await vscode.commands.executeCommand('simpleBrowser.show', url);
      return;
    } catch {
      // 若当前环境未启用 simpleBrowser，自动回退到内置 Webview 浏览器
    }
  }

  await openUrlInWebviewBrowser(url);
}

/**
 * 3. 在外部浏览器打开网址
 */
async function handleOpenUrlInExternalBrowser() {
  const url = await resolveTargetUrl('在外部浏览器打开网址');
  if (!url) {
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(url));
}

/**
 * 4. 打开文件路径（在系统文件管理器中显示）
 * @param {vscode.Uri | undefined} resourceUri
 */
async function handleRevealFilePath(resourceUri) {
  let target = await resolveTargetFilePath(resourceUri, { fallbackToActiveDocument: true });

  if (!target) {
    const workspaceDirs = getWorkspaceDirs();
    if (workspaceDirs.length > 0) {
      target = { fsPath: workspaceDirs[0] };
    } else {
      vscode.window.showInformationMessage('未检测到可打开的本地文件路径');
      return;
    }
  }

  if (!fs.existsSync(target.fsPath)) {
    // 若文件不存在但其父目录存在，则打开父目录
    const parentDir = path.dirname(target.fsPath);
    if (fs.existsSync(parentDir)) {
      await vscode.env.openExternal(vscode.Uri.file(parentDir));
      vscode.window.showInformationMessage(`目标文件不存在，已打开其所在目录：${parentDir}`);
      return;
    }
    vscode.window.showWarningMessage(`路径不存在：${target.fsPath}`);
    return;
  }

  const stat = fs.statSync(target.fsPath);
  const uri = vscode.Uri.file(target.fsPath);
  if (stat.isDirectory()) {
    await vscode.env.openExternal(uri);
  } else {
    await vscode.commands.executeCommand('revealFileInOS', uri);
  }
}

/**
 * 5. 修改代码块内的代码，并且可复制更改后的代码
 */
async function handleEditAndCopyCodeBlock() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage('请先打开一个编辑器窗口后再使用「修改代码块并复制」');
    return;
  }

  const doc = editor.document;
  const selection = editor.selection;
  const fileName = doc.isUntitled ? '未命名文件' : path.basename(doc.fileName);

  // 情况 A：用户主动选中了一段代码
  if (!selection.isEmpty) {
    const selectedCode = doc.getText(selection);
    const startLine = selection.start.line + 1;
    const endLine = selection.end.line + 1;
    const lines = doc.getText().split(/\r?\n/);
    const enclosingBlock = findCodeBlockAtLine(lines, selection.active.line);
    const language = (enclosingBlock.found && enclosingBlock.language) || doc.languageId || 'text';

    openCodeBlockEditor({
      code: selectedCode,
      language,
      sourceLabel: `${fileName} · 选中代码 (第 ${startLine}-${endLine} 行)`,
      documentUri: doc.uri,
      range: new vscode.Range(selection.start, selection.end)
    });
    return;
  }

  // 情况 B：光标位于 Markdown 围栏代码块内（``` 或 ~~~）
  const allLines = doc.getText().split(/\r?\n/);
  const block = findCodeBlockAtLine(allLines, selection.active.line);

  if (block.found) {
    let range;
    if (block.contentStartLine <= block.contentEndLine) {
      const startPos = new vscode.Position(block.contentStartLine, 0);
      const endLineText = doc.lineAt(block.contentEndLine).text;
      const endPos = new vscode.Position(block.contentEndLine, endLineText.length);
      range = new vscode.Range(startPos, endPos);
    } else {
      // 空代码块，将插入点定在开围栏下一行
      const pos = new vscode.Position(block.contentStartLine, 0);
      range = new vscode.Range(pos, pos);
    }

    openCodeBlockEditor({
      code: block.code,
      language: block.language || 'text',
      sourceLabel: `${fileName} · 代码块 (第 ${block.startLine + 1}-${block.endLine + 1} 行)`,
      documentUri: doc.uri,
      range
    });
    return;
  }

  // 情况 C：普通代码文件且未选中文本时，提取当前光标所在的非空段落/整个文档
  const fullText = doc.getText();
  const lastLine = Math.max(0, doc.lineCount - 1);
  const fullRange = new vscode.Range(
    new vscode.Position(0, 0),
    new vscode.Position(lastLine, doc.lineAt(lastLine).text.length)
  );

  openCodeBlockEditor({
    code: fullText,
    language: doc.languageId || 'text',
    sourceLabel: `${fileName} · 当前文档 (共 ${doc.lineCount} 行)`,
    documentUri: doc.uri,
    range: fullRange
  });
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  const disposables = [
    vscode.commands.registerCommand(
      'antigravityContextPlus.openFileDirectly',
      handleOpenFileDirectly
    ),
    vscode.commands.registerCommand(
      'antigravityContextPlus.openUrlInAntigravity',
      handleOpenUrlInAntigravity
    ),
    vscode.commands.registerCommand(
      'antigravityContextPlus.openUrlInExternalBrowser',
      handleOpenUrlInExternalBrowser
    ),
    vscode.commands.registerCommand(
      'antigravityContextPlus.revealFilePath',
      handleRevealFilePath
    ),
    vscode.commands.registerCommand(
      'antigravityContextPlus.editAndCopyCodeBlock',
      handleEditAndCopyCodeBlock
    )
  ];

  context.subscriptions.push(...disposables);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate
};
