import { RENDERER_ENTRY_BUDGET } from '../definitions/rendererEntryBudget.mjs';

function normalizeSlashes(value) {
  return value.replaceAll('\\', '/');
}

function resolveHtmlAssetPath(rawHref, outputDirRelative) {
  const cleaned = rawHref.trim().replace(/^\.\//u, '');
  if (!cleaned || cleaned.startsWith('http://') || cleaned.startsWith('https://') || cleaned.startsWith('data:')) {
    return null;
  }
  const normalizedBase = normalizeSlashes(outputDirRelative).replace(/\/+$/u, '');
  return `${normalizedBase}/${cleaned}`;
}

/**
 * 解析 Vite 生成的 index.html，提取首屏会立即加载的 JS（entry + modulepreload）与 CSS 路径。
 */
export function parseHtmlInitialAssets(indexHtml, outputDirRelative = 'dist/renderer') {
  const jsPaths = [];
  const cssPaths = [];
  const seenJs = new Set();
  const seenCss = new Set();

  for (const match of indexHtml.matchAll(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*>/giu)) {
    const resolved = resolveHtmlAssetPath(match[1], outputDirRelative);
    if (resolved && !seenJs.has(resolved)) {
      seenJs.add(resolved);
      jsPaths.push(resolved);
    }
  }

  for (const match of indexHtml.matchAll(/<link\b[^>]*>/giu)) {
    const tag = match[0];
    const rel = /\brel=["']([^"']+)["']/iu.exec(tag)?.[1]?.toLowerCase();
    const href = /\bhref=["']([^"']+)["']/iu.exec(tag)?.[1];
    if (!rel || !href) continue;
    const resolved = resolveHtmlAssetPath(href, outputDirRelative);
    if (!resolved) continue;
    if (rel === 'modulepreload' && !seenJs.has(resolved)) {
      seenJs.add(resolved);
      jsPaths.push(resolved);
    } else if (rel === 'stylesheet' && !seenCss.has(resolved)) {
      seenCss.add(resolved);
      cssPaths.push(resolved);
    }
  }

  return { jsPaths, cssPaths };
}

function extractNpmPackageNameFromInputId(inputId) {
  if (typeof inputId !== 'string' || !inputId.startsWith('npm:')) return null;
  const remainder = inputId.slice('npm:'.length);
  const colonIndex = remainder.indexOf(':');
  const packageIdentity = colonIndex === -1 ? remainder : remainder.slice(0, colonIndex);
  const atIndex = packageIdentity.lastIndexOf('@');
  if (atIndex <= 0) return null;
  return packageIdentity.slice(0, atIndex);
}

/**
 * 对照 desktop/renderer bundle-trace 与 dist/renderer/index.html 检查首屏入口体积与禁止静态引入包。
 */
export function evaluateRendererEntryBudget({
  trace,
  indexHtml,
  outputDirRelative = 'dist/renderer',
  budget = RENDERER_ENTRY_BUDGET,
}) {
  if (!trace || trace.kind !== 'linnya-bundle-build-trace' || trace.buildTarget !== 'desktop/renderer') {
    throw new Error('renderer entry budget 需要 desktop/renderer 的 linnya-bundle-build-trace');
  }

  const outputByPath = new Map(trace.outputs.map(output => [output.path, output]));
  const { jsPaths, cssPaths } = parseHtmlInitialAssets(indexHtml, outputDirRelative);
  const failures = [];

  if (jsPaths.length === 0) {
    failures.push('index.html 未解析到任何首屏 module JS 入口');
  }

  const entryChunk = trace.outputs.find(
    output => output.type === 'chunk' && output.entryPoint === 'index.html',
  );
  if (!entryChunk) {
    failures.push('bundle-trace 缺少 entryPoint === "index.html" 的主入口 chunk');
  }

  let initialJsBytes = 0;
  const initialJsOutputs = [];
  for (const jsPath of jsPaths) {
    const output = outputByPath.get(jsPath);
    if (!output) {
      failures.push(`index.html 引用的 JS 产物未出现在 bundle-trace 中：${jsPath}`);
      continue;
    }
    initialJsBytes += output.size;
    initialJsOutputs.push(output);
  }

  let initialCssBytes = 0;
  const initialCssOutputs = [];
  for (const cssPath of cssPaths) {
    const output = outputByPath.get(cssPath);
    if (!output) {
      failures.push(`index.html 引用的 CSS 产物未出现在 bundle-trace 中：${cssPath}`);
      continue;
    }
    initialCssBytes += output.size;
    initialCssOutputs.push(output);
  }

  const entryChunkJsBytes = entryChunk ? entryChunk.size : 0;

  if (entryChunk && entryChunkJsBytes > budget.maxEntryChunkJsBytes) {
    failures.push(
      `首屏主入口 chunk ${entryChunk.path} 为 ${entryChunkJsBytes} B，超过预算 ${budget.maxEntryChunkJsBytes} B`,
    );
  }
  if (initialJsBytes > budget.maxInitialJsBytes) {
    failures.push(
      `首屏 JS 合计（entry + modulepreload）为 ${initialJsBytes} B，超过预算 ${budget.maxInitialJsBytes} B`,
    );
  }
  if (initialCssBytes > budget.maxInitialCssBytes) {
    failures.push(
      `首屏 CSS 合计为 ${initialCssBytes} B，超过预算 ${budget.maxInitialCssBytes} B`,
    );
  }

  const forbiddenSet = new Set(budget.forbiddenInitialPackages);
  const forbiddenHits = [];
  const seenHits = new Set();
  for (const output of initialJsOutputs) {
    for (const input of output.inputs ?? []) {
      const packageName = extractNpmPackageNameFromInputId(input.inputId);
      if (!packageName || !forbiddenSet.has(packageName)) continue;
      const key = `${packageName}@${output.path}`;
      if (seenHits.has(key)) continue;
      seenHits.add(key);
      forbiddenHits.push({ packageName, outputPath: output.path });
      failures.push(`禁止进入首屏入口的包 ${packageName} 出现在 ${output.path}`);
    }
  }

  return {
    passed: failures.length === 0,
    metrics: {
      entryChunkPath: entryChunk?.path ?? null,
      entryChunkJsBytes,
      initialJsBytes,
      initialCssBytes,
      initialJsCount: initialJsOutputs.length,
      initialCssCount: initialCssOutputs.length,
    },
    budget,
    forbiddenHits,
    failures,
  };
}
