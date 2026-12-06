const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

/**
 * 清理网址末尾多余的标点符号，同时保留成对括号（例如维基百科链接）。
 * @param {string} raw
 * @returns {string}
 */
function trimUrlTrailingPunctuation(raw) {
  let result = raw.trim();
  const trailingSimple = /[.,;:!?'"\]}>。，；：！？、）】》」』”’]+$/;
  while (result.length > 0) {
    const before = result;
    result = result.replace(trailingSimple, '');
    if (result.endsWith(')')) {
      const openCount = (result.match(/\(/g) || []).length;
      const closeCount = (result.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        result = result.slice(0, -1);
      }
    }
    if (result === before) {
      break;
    }
  }
  return result;
}

/**
 * 规范化并校验网址，缺省协议头时按 defaultScheme 补全。
 * @param {string} input
 * @param {string} [defaultScheme='https']
 * @returns {string | null}
 */
function normalizeUrl(input, defaultScheme = 'https') {
  if (!input || typeof input !== 'string') {
    return null;
  }
  let candidate = input.trim();
  // 去掉首尾成对引号、尖括号或反引号
  candidate = candidate.replace(/^[<"'`]+|[>"'`]+$/g, '');
  candidate = trimUrlTrailingPunctuation(candidate);
  if (!candidate) {
    return null;
  }

  if (/^www\./i.test(candidate)) {
    candidate = `${defaultScheme}://${candidate}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // 兼容类似 example.com/path 的裸域名
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/:?#].*)?$/.test(candidate)) {
      candidate = `${defaultScheme}://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * 从一行文本或选区中提取网址。若提供 cursorIndex，优先返回光标命中的网址。
 * @param {string} text
 * @param {number} [cursorIndex=-1]
 * @param {string} [defaultScheme='https']
 * @returns {string | null}
 */
function extractUrlFromText(text, cursorIndex = -1, defaultScheme = 'https') {
  if (!text || typeof text !== 'string') {
    return null;
  }

  const matches = [];
  const urlRegex = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
  let match;
  while ((match = urlRegex.exec(text)) !== null) {
    const raw = match[0];
    const cleaned = trimUrlTrailingPunctuation(raw);
    const normalized = normalizeUrl(cleaned, defaultScheme);
    if (normalized) {
      matches.push({
        url: normalized,
        start: match.index,
        end: match.index + cleaned.length
      });
    }
  }

  if (matches.length === 0) {
    return normalizeUrl(text, defaultScheme);
  }

  if (cursorIndex >= 0) {
    const directHit = matches.find(
      (m) => cursorIndex >= m.start && cursorIndex <= m.end
    );
    if (directHit) {
      return directHit.url;
    }
    // 返回离光标最近的网址
    matches.sort((a, b) => {
      const distA = Math.min(Math.abs(cursorIndex - a.start), Math.abs(cursorIndex - a.end));
      const distB = Math.min(Math.abs(cursorIndex - b.start), Math.abs(cursorIndex - b.end));
      return distA - distB;
    });
  }

  return matches[0].url;
}

/**
 * 解析路径中的行列号后缀（如 path.ts:42:10 或 path.ts#L42C10）。
 * @param {string} raw
 * @returns {{ rawPath: string, line?: number, column?: number }}
 */
function parsePathWithPosition(raw) {
  let cleaned = raw.trim().replace(/^["'`<]+|["'`>]+$/g, '');
  // 去掉末尾常见的标点
  cleaned = cleaned.replace(/[.,;]+$/, '');

  // Markdown 链接格式 [label](target)
  const mdMatch = cleaned.match(/^\[[^\]]*\]\(([^)]+)\)$/);
  if (mdMatch) {
    cleaned = mdMatch[1].trim().replace(/^<|>$/g, '');
  }

  // #L12 或 #L12C4
  const hashPos = cleaned.match(/^(.*?)#L(\d+)(?:C(\d+))?$/i);
  if (hashPos && hashPos[1]) {
    return {
      rawPath: hashPos[1],
      line: parseInt(hashPos[2], 10),
      column: hashPos[3] ? parseInt(hashPos[3], 10) : 1
    };
  }

  // :line 或 :line:column（避开 Windows 盘符 C:\）
  const colonPos = cleaned.match(/^((?:[a-zA-Z]:)?[^:\r\n]+):(\d+)(?::(\d+))?$/);
  if (colonPos && colonPos[1]) {
    return {
      rawPath: colonPos[1],
      line: parseInt(colonPos[2], 10),
      column: colonPos[3] ? parseInt(colonPos[3], 10) : 1
    };
  }

  return { rawPath: cleaned };
}

/**
 * 判断字符串是否像一个本地文件路径。
 * @param {string} candidate
 * @returns {boolean}
 */
function looksLikeFilePath(candidate) {
  if (!candidate || candidate.length > 500) {
    return false;
  }
  if (/^https?:\/\//i.test(candidate)) {
    return false;
  }
  if (/^file:\/\//i.test(candidate)) {
    return true;
  }
  // Windows 绝对路径 C:\... 或 C:/...
  if (/^[a-zA-Z]:[\\/]/.test(candidate)) {
    return true;
  }
  // 相对路径、主目录路径或 Unix 绝对路径
  if (/^(?:\.\.?[\\/]|~[\\/]|\/)/.test(candidate)) {
    return true;
  }
  // 包含路径分隔符或常见文件扩展名
  if (/[\\/]/.test(candidate) && !/\s{2,}/.test(candidate)) {
    return true;
  }
  if (/^[a-zA-Z0-9._-]+\.[a-zA-Z0-9]{1,12}$/.test(candidate)) {
    return true;
  }
  return false;
}

/**
 * 从当前选区或光标所在行中提取候选文件路径（含行列号）。
 * @param {string} lineText
 * @param {number} cursorIndex
 * @param {string} [selectedText='']
 * @returns {{ rawPath: string, line?: number, column?: number } | null}
 */
function extractFilePathCandidate(lineText, cursorIndex, selectedText = '') {
  if (selectedText && selectedText.trim()) {
    const parsed = parsePathWithPosition(selectedText);
    if (looksLikeFilePath(parsed.rawPath)) {
      return parsed;
    }
  }

  if (!lineText) {
    return null;
  }

  const candidates = [];
  const pushCandidate = (raw, start, end) => {
    const parsed = parsePathWithPosition(raw);
    if (looksLikeFilePath(parsed.rawPath)) {
      candidates.push({ ...parsed, start, end });
    }
  };

  // 1. Markdown 链接 [text](path)
  const mdRegex = /\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = mdRegex.exec(lineText)) !== null) {
    pushCandidate(m[1], m.index, m.index + m[0].length);
  }

  // 2. 引号或反引号包裹的路径（支持路径中含空格，例如 "C:\Users\...\Web Gemini\file.txt"）
  const quotedRegex = /(["'`])([^"'`\r\n]+)\1/g;
  while ((m = quotedRegex.exec(lineText)) !== null) {
    pushCandidate(m[2], m.index, m.index + m[0].length);
  }

  // 3. file:// URI
  const fileUriRegex = /file:\/\/\/[^\s<>"'`)]+/gi;
  while ((m = fileUriRegex.exec(lineText)) !== null) {
    pushCandidate(m[0], m.index, m.index + m[0].length);
  }

  // 4. 未加引号的普通路径 token
  const tokenRegex = /(?:[a-zA-Z]:[\\/]|~[\\/]|\.\.?[\\/]|\/)?[^\s<>"'`()[\]{},;]+/g;
  while ((m = tokenRegex.exec(lineText)) !== null) {
    pushCandidate(m[0], m.index, m.index + m[0].length);
  }

  if (candidates.length === 0) {
    return null;
  }

  // 优先选择光标直接命中的匹配（且更精确/更具体的优先）
  const hits = candidates.filter(
    (c) => cursorIndex >= c.start && cursorIndex <= c.end
  );
  if (hits.length > 0) {
    const chosen = hits[0];
    return { rawPath: chosen.rawPath, line: chosen.line, column: chosen.column };
  }

  const chosen = candidates[0];
  return { rawPath: chosen.rawPath, line: chosen.line, column: chosen.column };
}

/**
 * 将提取出的路径解析为本机文件系统绝对路径。
 * @param {string} rawPath
 * @param {{ currentFileDir?: string, workspaceDirs?: string[], existsSync?: (p: string) => boolean }} [options]
 * @returns {{ fsPath: string, exists: boolean } | null}
 */
function resolveLocalPath(rawPath, options = {}) {
  if (!rawPath || typeof rawPath !== 'string') {
    return null;
  }
  const existsSync = options.existsSync || fs.existsSync;
  const currentFileDir = options.currentFileDir || '';
  const workspaceDirs = Array.isArray(options.workspaceDirs) ? options.workspaceDirs : [];

  let target = rawPath.trim();

  if (/^file:\/\//i.test(target)) {
    try {
      const converted = fileURLToPath(target);
      return { fsPath: converted, exists: existsSync(converted) };
    } catch {
      return null;
    }
  }

  if (target.startsWith('~/') || target.startsWith('~\\')) {
    const expanded = path.join(os.homedir(), target.slice(2));
    return { fsPath: expanded, exists: existsSync(expanded) };
  }

  // 判断是否为绝对路径（兼容 Windows 盘符与 POSIX /）
  if (path.isAbsolute(target) || /^[a-zA-Z]:[\\/]/.test(target)) {
    return { fsPath: target, exists: existsSync(target) };
  }

  const baseDirs = [];
  if (currentFileDir) {
    baseDirs.push(currentFileDir);
  }
  for (const dir of workspaceDirs) {
    if (dir && !baseDirs.includes(dir)) {
      baseDirs.push(dir);
    }
  }

  for (const dir of baseDirs) {
    const resolved = path.resolve(dir, target);
    if (existsSync(resolved)) {
      return { fsPath: resolved, exists: true };
    }
  }

  if (baseDirs.length > 0) {
    return { fsPath: path.resolve(baseDirs[0], target), exists: false };
  }

  return { fsPath: path.resolve(target), exists: existsSync(path.resolve(target)) };
}

/**
 * 检测光标所在行是否位于 Markdown 围栏代码块（``` 或 ~~~）内。
 * @param {string[]} lines 文档所有行
 * @param {number} cursorLine 0-based 行号
 * @returns {{
 *   found: boolean,
 *   startLine?: number,
 *   endLine?: number,
 *   contentStartLine?: number,
 *   contentEndLine?: number,
 *   fence?: string,
 *   language?: string,
 *   code?: string
 * }}
 */
function findCodeBlockAtLine(lines, cursorLine) {
  if (!Array.isArray(lines) || lines.length === 0 || cursorLine < 0 || cursorLine >= lines.length) {
    return { found: false };
  }

  let activeBlock = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!activeBlock) {
      const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*)?.*$/);
      if (openMatch) {
        activeBlock = {
          startLine: i,
          fenceChar: openMatch[1][0],
          fenceLength: openMatch[1].length,
          fence: openMatch[1],
          language: (openMatch[2] || '').trim()
        };
      }
    } else {
      const closeRegex = new RegExp(
        `^\\s{0,3}${activeBlock.fenceChar}{${activeBlock.fenceLength},}\\s*$`
      );
      if (closeRegex.test(line)) {
        const endLine = i;
        if (cursorLine >= activeBlock.startLine && cursorLine <= endLine) {
          const contentStartLine = activeBlock.startLine + 1;
          const contentEndLine = Math.max(contentStartLine - 1, endLine - 1);
          const codeLines =
            contentStartLine <= contentEndLine
              ? lines.slice(contentStartLine, contentEndLine + 1)
              : [];
          return {
            found: true,
            startLine: activeBlock.startLine,
            endLine,
            contentStartLine,
            contentEndLine,
            fence: activeBlock.fence,
            language: activeBlock.language,
            code: codeLines.join('\n')
          };
        }
        activeBlock = null;
      }
    }
  }

  // 处理文档末尾未闭合的围栏代码块
  if (activeBlock && cursorLine >= activeBlock.startLine) {
    const endLine = lines.length - 1;
    const contentStartLine = activeBlock.startLine + 1;
    const contentEndLine = endLine;
    const codeLines =
      contentStartLine <= contentEndLine
        ? lines.slice(contentStartLine, contentEndLine + 1)
        : [];
    return {
      found: true,
      startLine: activeBlock.startLine,
      endLine,
      contentStartLine,
      contentEndLine,
      fence: activeBlock.fence,
      language: activeBlock.language,
      code: codeLines.join('\n')
    };
  }

  return { found: false };
}

module.exports = {
  trimUrlTrailingPunctuation,
  normalizeUrl,
  extractUrlFromText,
  parsePathWithPosition,
  looksLikeFilePath,
  extractFilePathCandidate,
  resolveLocalPath,
  findCodeBlockAtLine
};
