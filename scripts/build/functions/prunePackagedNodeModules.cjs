const fs = require('node:fs');
const path = require('node:path');

const LAZY_JIEBA_DICT_LOADER = [
  "const fs = require('fs');",
  "const { join } = require('path');",
  '',
  "module.exports.dict = fs.readFileSync(join(__dirname, 'dict.txt'));",
  "Object.defineProperty(module.exports, 'idf', {",
  '  enumerable: true,',
  '  get() {',
  "    return fs.readFileSync(join(__dirname, 'idf.txt'));",
  '  },',
  '});',
  '',
].join('\n');

/**
 * Linnkit 加载时就引用 tiktoken/lite，首次计数再读取 Host 所用编码的 JSON 词表。
 * 主入口的 WASM 内嵌全部词表，随包代码不加载它。Host 换用其他编码时要同步修改这里。
 */
const TIKTOKEN_RUNTIME_FILES = Object.freeze({
  '.': ['package.json', 'README.md'],
  lite: ['tiktoken.cjs', 'tiktoken_bg.cjs', 'tiktoken_bg.wasm'],
  encoders: ['cl100k_base.json'],
});

function measureTreeBytes(targetPath) {
  if (!fs.existsSync(targetPath)) return { bytes: 0, files: 0 };
  const stat = fs.lstatSync(targetPath);
  if (stat.isSymbolicLink()) return { bytes: 0, files: 0 };
  if (stat.isFile()) return { bytes: stat.size, files: 1 };
  if (!stat.isDirectory()) return { bytes: 0, files: 0 };

  let bytes = 0;
  let files = 0;
  for (const entry of fs.readdirSync(targetPath)) {
    const child = measureTreeBytes(path.join(targetPath, entry));
    bytes += child.bytes;
    files += child.files;
  }
  return { bytes, files };
}

function removeRelativePath(packageRoot, relativePath) {
  const targetPath = path.join(packageRoot, relativePath);
  const measured = measureTreeBytes(targetPath);
  if (measured.files > 0 || fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
  return measured;
}

function assertNonEmptyFile(packageRoot, relativePath, packageLabel) {
  const targetPath = path.join(packageRoot, relativePath);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`${packageLabel} 缺少运行时必需文件：${relativePath}`);
  }
  const stat = fs.statSync(targetPath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`${packageLabel} 运行时文件为空或类型无效：${relativePath}`);
  }
}

function assertDirectory(packageRoot, relativePath, packageLabel) {
  const targetPath = path.join(packageRoot, relativePath);
  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isDirectory()) {
    throw new Error(`${packageLabel} 缺少运行时必需目录：${relativePath}`);
  }
}

function pruneFilesMatching(directory, predicate) {
  if (!fs.existsSync(directory)) return { bytes: 0, files: 0 };
  let bytes = 0;
  let files = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !predicate(entry.name)) continue;
    const entryPath = path.join(directory, entry.name);
    bytes += fs.statSync(entryPath).size;
    files += 1;
    fs.rmSync(entryPath, { force: true });
  }
  return { bytes, files };
}

/**
 * 在 dist_build 完成生产依赖安装与原生制品收窄后，剔除已确认运行时不读取的编译期 C/C++
 * 源码、重复构建变体与未使用的词表，同时逐包校验运行时入口与许可证声明文件仍在位。
 */
function prunePackagedNodeModules({ projectDirectory, opusTargetPrebuildDirName }) {
  const nodeModulesRoot = path.join(projectDirectory, 'node_modules');
  if (!fs.existsSync(nodeModulesRoot)) {
    throw new Error(`dist_build/node_modules 不存在：${nodeModulesRoot}`);
  }
  if (typeof opusTargetPrebuildDirName !== 'string' || opusTargetPrebuildDirName.trim().length === 0) {
    throw new Error('prunePackagedNodeModules 需要非空 opusTargetPrebuildDirName');
  }

  let removedBytes = 0;
  let removedFiles = 0;
  const accumulate = delta => {
    removedBytes += delta.bytes;
    removedFiles += delta.files;
  };

  // 1. tiktoken：只留 lite 入口与所用词表，移除主入口、其余编码、ESM 变体和类型声明。
  const tiktokenRoot = path.join(nodeModulesRoot, 'tiktoken');
  for (const [directory, runtimeFiles] of Object.entries(TIKTOKEN_RUNTIME_FILES)) {
    accumulate(pruneFilesMatching(path.join(tiktokenRoot, directory), name => !runtimeFiles.includes(name)));
    for (const name of runtimeFiles) assertNonEmptyFile(tiktokenRoot, path.join(directory, name), 'tiktoken');
  }

  // 2. better-sqlite3：运行时只需 lib/ 与已收窄的 prebuilds/，移除 sqlite3.c 等编译源码。
  const betterSqliteRoot = path.join(nodeModulesRoot, 'better-sqlite3');
  assertNonEmptyFile(betterSqliteRoot, 'package.json', 'better-sqlite3');
  for (const rel of ['deps', 'src', 'build', 'binding.gyp']) {
    accumulate(removeRelativePath(betterSqliteRoot, rel));
  }
  for (const required of ['package.json', 'LICENSE', 'README.md', 'lib/index.js']) {
    assertNonEmptyFile(betterSqliteRoot, required, 'better-sqlite3');
  }
  assertDirectory(betterSqliteRoot, 'prebuilds', 'better-sqlite3');

  // 3. @discordjs/opus：移除 libopus C 源码与非目标 ABI 预编译目录。
  const opusRoot = path.join(nodeModulesRoot, '@discordjs', 'opus');
  assertNonEmptyFile(opusRoot, 'package.json', '@discordjs/opus');
  for (const rel of [
    'deps',
    'src',
    'build',
    'build-tmp-napi-v3',
    'binding.gyp',
    'typings',
    'tests',
    '.github',
    '.eslintrc.json',
    '.gitattributes',
    '.prettierignore',
    '.prettierrc.json',
  ]) {
    accumulate(removeRelativePath(opusRoot, rel));
  }
  const opusPrebuildRoot = path.join(opusRoot, 'prebuild');
  if (fs.existsSync(opusPrebuildRoot)) {
    for (const entry of fs.readdirSync(opusPrebuildRoot)) {
      if (entry !== opusTargetPrebuildDirName) {
        accumulate(removeRelativePath(opusPrebuildRoot, entry));
      }
    }
  }
  for (const required of [
    'package.json',
    'LICENSE',
    'README.md',
    'lib/index.js',
    `prebuild/${opusTargetPrebuildDirName}/opus.node`,
  ]) {
    assertNonEmptyFile(opusRoot, required, '@discordjs/opus');
  }

  // 4. pdfjs-dist：Host 与插件统一只走 legacy/build/pdf.mjs + 随包字体/CMap/ICC/WASM。
  const pdfJsRoot = path.join(nodeModulesRoot, 'pdfjs-dist');
  assertNonEmptyFile(pdfJsRoot, 'package.json', 'pdfjs-dist');
  for (const rel of [
    'build',
    'web',
    'image_decoders',
    'types',
    'webpack.mjs',
    'legacy/web',
    'legacy/image_decoders',
    'legacy/webpack.mjs',
    'legacy/build/pdf.min.mjs',
    'legacy/build/pdf.sandbox.mjs',
    'legacy/build/pdf.sandbox.min.mjs',
    'legacy/build/pdf.worker.min.mjs',
  ]) {
    accumulate(removeRelativePath(pdfJsRoot, rel));
  }
  accumulate(
    pruneFilesMatching(
      path.join(pdfJsRoot, 'legacy', 'build'),
      name => name.endsWith('.d.mts') || name.endsWith('.map'),
    ),
  );
  for (const required of [
    'package.json',
    'LICENSE',
    'README.md',
    'legacy/build/pdf.mjs',
    'legacy/build/pdf.worker.mjs',
  ]) {
    assertNonEmptyFile(pdfJsRoot, required, 'pdfjs-dist');
  }
  for (const requiredDir of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
    assertDirectory(pdfJsRoot, requiredDir, 'pdfjs-dist');
  }

  // 5. @node-rs/jieba：分词只用 dict.txt；将 idf 改为惰性 getter 并移除未使用的 idf.txt。
  const jiebaRoot = path.join(nodeModulesRoot, '@node-rs', 'jieba');
  assertNonEmptyFile(jiebaRoot, 'package.json', '@node-rs/jieba');
  assertNonEmptyFile(jiebaRoot, 'dict.txt', '@node-rs/jieba');
  for (const rel of ['idf.txt', 'browser.js', 'index.d.ts', 'dict.d.ts']) {
    accumulate(removeRelativePath(jiebaRoot, rel));
  }
  fs.writeFileSync(path.join(jiebaRoot, 'dict.js'), LAZY_JIEBA_DICT_LOADER, 'utf8');
  for (const required of ['package.json', 'LICENSE', 'README.md', 'index.js', 'dict.js', 'dict.txt']) {
    assertNonEmptyFile(jiebaRoot, required, '@node-rs/jieba');
  }

  // 6. fontkit：保留 Node CJS/ESM 双入口，移除源码与浏览器专用 bundle。
  const fontkitRoot = path.join(nodeModulesRoot, 'fontkit');
  assertNonEmptyFile(fontkitRoot, 'package.json', 'fontkit');
  for (const rel of ['src', 'dist/browser.cjs', 'dist/browser-module.mjs']) {
    accumulate(removeRelativePath(fontkitRoot, rel));
  }
  accumulate(pruneFilesMatching(path.join(fontkitRoot, 'dist'), name => name.endsWith('.map')));
  for (const required of ['package.json', 'README.md', 'dist/main.cjs', 'dist/module.mjs']) {
    assertNonEmptyFile(fontkitRoot, required, 'fontkit');
  }

  return Object.freeze({ removedBytes, removedFiles });
}

module.exports = {
  prunePackagedNodeModules,
};
