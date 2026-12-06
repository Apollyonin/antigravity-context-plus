const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  normalizeUrl,
  extractUrlFromText,
  extractFilePathCandidate,
  resolveLocalPath,
  findCodeBlockAtLine
} = require('../src/detectors');

test('extractUrlFromText: 提取光标处和 Markdown 链接中的网址', () => {
  const line = '查看文档 [Antigravity](https://antigravity.google/docs/ide) 或访问 www.github.com/Apollyonin。';
  assert.equal(
    extractUrlFromText(line, line.indexOf('antigravity.google')),
    'https://antigravity.google/docs/ide'
  );
  assert.equal(
    extractUrlFromText(line, line.indexOf('github.com')),
    'https://www.github.com/Apollyonin'
  );
});

test('extractUrlFromText: 保留维基百科类成对括号网址', () => {
  const line = '参考 (https://en.wikipedia.org/wiki/Antigravity_(disambiguation)) 即可';
  assert.equal(
    extractUrlFromText(line, 12),
    'https://en.wikipedia.org/wiki/Antigravity_(disambiguation)'
  );
});

test('normalizeUrl: 校验并自动补全协议头', () => {
  assert.equal(normalizeUrl('www.example.com/test'), 'https://www.example.com/test');
  assert.equal(normalizeUrl('www.example.com', 'http'), 'http://www.example.com/');
  assert.equal(normalizeUrl('not a url'), null);
});

test('extractFilePathCandidate: 支持 Windows 路径、相对路径与行列号', () => {
  const winLine = '配置文件位于 "C:\\Users\\Administrator\\Documents\\demo.txt" 中';
  const winHit = extractFilePathCandidate(winLine, winLine.indexOf('demo.txt'));
  assert.equal(winHit.rawPath, 'C:\\Users\\Administrator\\Documents\\demo.txt');

  const relLine = '错误发生在 src/extension.js:42:10 附近';
  const relHit = extractFilePathCandidate(relLine, relLine.indexOf('extension.js'));
  assert.equal(relHit.rawPath, 'src/extension.js');
  assert.equal(relHit.line, 42);
  assert.equal(relHit.column, 10);

  const mdLine = '打开 [说明](./README.md#L15)';
  const mdHit = extractFilePathCandidate(mdLine, mdLine.indexOf('README.md'));
  assert.equal(mdHit.rawPath, './README.md');
  assert.equal(mdHit.line, 15);
});

test('resolveLocalPath: 优先按当前目录与工作区解析相对路径', () => {
  const fakeDir = path.resolve('/workspace/project/docs');
  const fakeWorkspace = path.resolve('/workspace/project');
  const expected = path.resolve(fakeWorkspace, 'src/index.js');

  const resolved = resolveLocalPath('src/index.js', {
    currentFileDir: fakeDir,
    workspaceDirs: [fakeWorkspace],
    existsSync: (p) => p === expected
  });

  assert.equal(resolved.fsPath, expected);
  assert.equal(resolved.exists, true);
});

test('findCodeBlockAtLine: 精准识别 Markdown 围栏代码块', () => {
  const doc = [
    '# 示例文档',
    '',
    '```javascript',
    'const x = 1;',
    'console.log(x);',
    '```',
    '',
    '正文段落',
    '~~~python',
    'print("hello")',
    '~~~'
  ];

  const first = findCodeBlockAtLine(doc, 4);
  assert.equal(first.found, true);
  assert.equal(first.language, 'javascript');
  assert.equal(first.startLine, 2);
  assert.equal(first.endLine, 5);
  assert.equal(first.code, 'const x = 1;\nconsole.log(x);');

  const outside = findCodeBlockAtLine(doc, 7);
  assert.equal(outside.found, false);

  const second = findCodeBlockAtLine(doc, 9);
  assert.equal(second.found, true);
  assert.equal(second.language, 'python');
  assert.equal(second.code, 'print("hello")');
});
