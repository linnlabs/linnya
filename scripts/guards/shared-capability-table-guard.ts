/**
 * 公共 AGENTS.md 共享能力前馈短表与 Renderer UI 组件家族对照表门禁。
 *
 * 校验内容：
 * 1. AGENTS.md 总行数不超过 200 行（且字节数低于各主流 Agent 单文件截断阈值），不存在遮蔽 AGENTS.md 的未桥接 CLAUDE.md；
 * 2. 短表每行都包含明确任务描述、至少一个公开入口及有效的仓库内 owner 文档链接与标题锚点；
 * 3. 短表列出的每个模块/子路径及每个导出符号、CSS token、data 属性均在真实源码导出链与 rendererUiRuntimeEntryCatalog.mjs 中存在；
 * 4. rendererUiRuntimeEntryCatalog.mjs 中的全部公开 UI 组件均在 packages/renderer-ui/docs/usage-guide.md 的“组件家族与防绕行对照表”中列出。
 *
 * 门禁只使用 Node 内置模块读取当前仓库根，不调用 git，也不依赖相邻仓库或 node_modules，可在 git archive 导出的独立目录直接运行。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type SharedCapabilityTableProblemKind =
  | 'agents-md-missing'
  | 'agents-md-too-long'
  | 'agents-md-byte-budget-exceeded'
  | 'claude-md-shadows-agents-md'
  | 'short-table-missing'
  | 'short-table-malformed-row'
  | 'unparsed-entry-clause'
  | 'unknown-source-specifier'
  | 'missing-runtime-catalog-export'
  | 'missing-source-export'
  | 'missing-css-token'
  | 'missing-data-attribute'
  | 'invalid-owner-link'
  | 'missing-usage-guide-component';

export interface SharedCapabilityTableProblem {
  readonly kind: SharedCapabilityTableProblemKind;
  readonly line?: number;
  readonly detail: string;
}

export interface ParsedCapabilityClause {
  readonly specifier: string;
  readonly entries: readonly string[];
}

export interface ParsedCapabilityRow {
  readonly line: number;
  readonly task: string;
  readonly clauses: readonly ParsedCapabilityClause[];
  readonly ownerCell: string;
}

export interface SharedCapabilityTableGuardReport {
  readonly agentsLineCount: number;
  readonly agentsByteLength: number;
  readonly checkedRows: number;
  readonly checkedEntries: number;
  readonly catalogUiComponents: readonly string[];
  readonly missingUsageGuideComponents: readonly string[];
  readonly problems: readonly SharedCapabilityTableProblem[];
}

export interface RunSharedCapabilityTableGuardOptions {
  readonly repoRoot?: string;
  readonly agentsMarkdownPath?: string;
  readonly usageGuidePath?: string;
  /** 是否将 usage-guide.md 对照表未覆盖的公开组件计为门禁失败；默认 true。 */
  readonly enforceUsageGuideComponentCoverage?: boolean;
}

const MAX_AGENTS_MD_LINES = 200;
const MAX_AGENTS_MD_BYTES = 24_000;
const SHORT_TABLE_HEADING = '## 8. 常用共享能力（要做什么 → 用哪个入口）';
const USAGE_GUIDE_FAMILY_HEADING = '## 组件家族与防绕行对照表';
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.vue'] as const;

interface RuntimeCatalogEntry {
  readonly id: string | null;
  readonly specifier: string;
  readonly packageExport: string;
  readonly canonicalSource: string;
  readonly cssOnly: boolean;
  readonly namedExports: readonly string[];
}

function normalizePosix(value: string): string {
  return value.split(path.sep).join('/');
}

function countLines(content: string): number {
  const normalized = content.endsWith('\n') ? content.slice(0, -1) : content;
  return normalized === '' ? 0 : normalized.split(/\r?\n/u).length;
}

function removeFencedCode(source: string): string {
  let openFence: { marker: string; length: number } | null = null;
  return source
    .split(/\r?\n/u)
    .map(line => {
      const match = line.match(/^ {0,3}(`{3,}|~{3,})/u);
      if (match) {
        const marker = match[1][0];
        const length = match[1].length;
        if (openFence === null) openFence = { marker, length };
        else if (openFence.marker === marker && length >= openFence.length) openFence = null;
        return '';
      }
      return openFence === null ? line : '';
    })
    .join('\n');
}

function githubHeadingSlug(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/<[^>]+>/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /gu, '-');
}

function collectMarkdownAnchors(source: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  for (const line of removeFencedCode(source).split('\n')) {
    for (const match of line.matchAll(/<a\s[^>]*\b(?:id|name)\s*=\s*["']([^"']+)["']/giu)) {
      anchors.add(match[1].toLowerCase());
    }
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/u);
    if (!heading) continue;
    const base = githubHeadingSlug(heading[1].trim());
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

function splitMarkdownTableRow(rawLine: string): string[] | null {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  const cells: string[] = [];
  let current = '';
  let inCode = false;
  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length - 1) {
      current += trimmed[i + 1];
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/u.test(cell));
}

function extractBacktickedTokens(text: string): string[] {
  return Array.from(text.matchAll(/`([^`]+)`/gu), match => match[1].trim());
}

export function parseAgentsShortCapabilityTable(
  agentsMarkdown: string
): { readonly rows: readonly ParsedCapabilityRow[]; readonly problems: readonly SharedCapabilityTableProblem[] } {
  const problems: SharedCapabilityTableProblem[] = [];
  const lines = agentsMarkdown.split(/\r?\n/u);
  const headingIndex = lines.findIndex(line => line.trim() === SHORT_TABLE_HEADING);
  if (headingIndex === -1) {
    return {
      rows: [],
      problems: [{ kind: 'short-table-missing', detail: `未找到章节标题：${SHORT_TABLE_HEADING}` }],
    };
  }

  let endIndex = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i += 1) {
    if (/^##\s+/u.test(lines[i])) {
      endIndex = i;
      break;
    }
  }

  const tableLines: Array<{ line: number; cells: string[] }> = [];
  for (let i = headingIndex + 1; i < endIndex; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = splitMarkdownTableRow(trimmed);
    if (!cells || cells.length !== 3) {
      problems.push({
        kind: 'short-table-malformed-row',
        line: i + 1,
        detail: `短表行必须包含 3 列（要做什么 | 用哪个入口 | Owner 文档）：${trimmed}`,
      });
      continue;
    }
    tableLines.push({ line: i + 1, cells });
  }

  if (tableLines.length < 3 || !isSeparatorRow(tableLines[1].cells)) {
    problems.push({
      kind: 'short-table-missing',
      line: headingIndex + 1,
      detail: '短表章节缺少有效的 Markdown 表头或数据行',
    });
    return { rows: [], problems };
  }

  const rows: ParsedCapabilityRow[] = [];
  for (const { line, cells } of tableLines.slice(2)) {
    const [task, entryCell, ownerCell] = cells;
    if (!task || !entryCell || !ownerCell) {
      problems.push({
        kind: 'short-table-malformed-row',
        line,
        detail: '短表行的三列均不能为空',
      });
      continue;
    }

    const rawClauses = entryCell
      .split('；')
      .map(part => part.trim())
      .filter(Boolean);
    const clauses: ParsedCapabilityClause[] = [];
    for (const rawClause of rawClauses) {
      const clauseMatch = rawClause.match(/^`([^`]+)`\s*：\s*(.+)$/u);
      if (!clauseMatch) {
        problems.push({
          kind: 'unparsed-entry-clause',
          line,
          detail: `入口子句必须以“\`模块或路径\`：\`导出名\`”格式书写：${rawClause}`,
        });
        continue;
      }
      const specifier = clauseMatch[1].trim();
      const entries = extractBacktickedTokens(clauseMatch[2]);
      if (entries.length === 0) {
        problems.push({
          kind: 'unparsed-entry-clause',
          line,
          detail: `模块 ${specifier} 后缺少反引号包裹的具体入口名：${rawClause}`,
        });
        continue;
      }
      clauses.push({ specifier, entries });
    }

    // 防漏检：整格反引号数量必须等于所有子句（1 个模块名 + N 个入口名）之和。
    const totalBackticksInCell = extractBacktickedTokens(entryCell).length;
    const parsedBackticks = clauses.reduce((sum, clause) => sum + 1 + clause.entries.length, 0);
    if (clauses.length > 0 && totalBackticksInCell !== parsedBackticks) {
      problems.push({
        kind: 'unparsed-entry-clause',
        line,
        detail: `入口列存在未被解析校验的反引号项（共 ${totalBackticksInCell} 项，已解析 ${parsedBackticks} 项）`,
      });
    }

    rows.push({ line, task, clauses, ownerCell });
  }

  return { rows, problems };
}

/**
 * 去除注释与模板字符串内容，保留单双引号字面量（供 import/export from 路径提取）和代码结构，
 * 避免被注释掉的 export 或字符串字面量误判为真实导出。
 */
function stripCommentsAndTemplates(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < source.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < source.length) {
          out += source[i] + source[i + 1];
          i += 2;
          continue;
        }
        out += source[i];
        i += 1;
      }
      if (i < source.length) {
        out += source[i];
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      out += '""';
      i += 1;
      while (i < source.length && source[i] !== '`') {
        if (source[i] === '\\' && i + 1 < source.length) {
          i += 2;
          continue;
        }
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      if (i < source.length) i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

interface WorkspaceResolutionContext {
  readonly repoRoot: string;
  readonly catalogBySpecifier: ReadonlyMap<string, RuntimeCatalogEntry>;
  readonly packageExports: ReadonlyMap<string, string>;
  readonly tsconfigAliases: ReadonlyArray<{ prefix: string; wildcard: boolean; targets: readonly string[] }>;
}

async function loadRuntimeCatalog(repoRoot: string): Promise<readonly RuntimeCatalogEntry[]> {
  const catalogPath = path.join(repoRoot, 'scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs');
  const stat = fs.statSync(catalogPath);
  const mod = (await import(`${pathToFileURL(catalogPath).href}?v=${stat.mtimeMs}-${stat.size}`)) as {
    rendererUiRuntimeEntries: readonly RuntimeCatalogEntry[];
  };
  return mod.rendererUiRuntimeEntries;
}

function buildWorkspaceResolutionContext(
  repoRoot: string,
  catalogEntries: readonly RuntimeCatalogEntry[]
): WorkspaceResolutionContext {
  const catalogBySpecifier = new Map<string, RuntimeCatalogEntry>();
  for (const entry of catalogEntries) {
    catalogBySpecifier.set(entry.specifier, entry);
  }

  const packageExports = new Map<string, string>();
  const packagesDir = path.join(repoRoot, 'packages');
  if (fs.existsSync(packagesDir)) {
    for (const dirent of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const pkgJsonPath = path.join(packagesDir, dirent.name, 'package.json');
      if (!fs.existsSync(pkgJsonPath)) continue;
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
        name?: string;
        exports?: Record<string, unknown> | string;
        main?: string;
      };
      if (!pkg.name) continue;
      const pkgRelDir = `packages/${dirent.name}`;
      if (typeof pkg.exports === 'string') {
        packageExports.set(pkg.name, path.posix.join(pkgRelDir, pkg.exports));
      } else if (pkg.exports && typeof pkg.exports === 'object') {
        for (const [subpath, target] of Object.entries(pkg.exports)) {
          const resolvedTarget =
            typeof target === 'string'
              ? target
              : target && typeof target === 'object' && 'import' in target && typeof target.import === 'string'
                ? target.import
                : target && typeof target === 'object' && 'default' in target && typeof target.default === 'string'
                  ? target.default
                  : null;
          if (!resolvedTarget) continue;
          const fullSpecifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.replace(/^\.\//u, '')}`;
          packageExports.set(fullSpecifier, path.posix.join(pkgRelDir, resolvedTarget));
        }
      } else if (pkg.main) {
        packageExports.set(pkg.name, path.posix.join(pkgRelDir, pkg.main));
      }
    }
  }

  const tsconfigAliases: Array<{ prefix: string; wildcard: boolean; targets: readonly string[] }> = [];
  const tsconfigPath = path.join(repoRoot, 'tsconfig.json');
  if (fs.existsSync(tsconfigPath)) {
    const tsconfig = JSON.parse(stripCommentsAndTemplates(fs.readFileSync(tsconfigPath, 'utf8'))) as {
      compilerOptions?: { paths?: Record<string, string[]> };
    };
    const pathsMap = tsconfig.compilerOptions?.paths ?? {};
    for (const [pattern, targets] of Object.entries(pathsMap)) {
      if (!Array.isArray(targets)) continue;
      if (pattern.endsWith('/*')) {
        tsconfigAliases.push({
          prefix: pattern.slice(0, -1),
          wildcard: true,
          targets: targets.map(target => target.replace(/\*$/u, '')),
        });
      } else {
        tsconfigAliases.push({
          prefix: pattern,
          wildcard: false,
          targets,
        });
      }
    }
  }

  return { repoRoot, catalogBySpecifier, packageExports, tsconfigAliases };
}

function resolveFileCandidates(repoRoot: string, candidateRelativePath: string): string | null {
  const normalized = candidateRelativePath.replace(/^\.\//u, '');
  const tryExact = (rel: string): string | null => {
    const abs = path.join(repoRoot, ...rel.split('/'));
    return fs.existsSync(abs) && fs.statSync(abs).isFile() ? rel : null;
  };

  const direct = tryExact(normalized);
  if (direct) return direct;

  // TypeScript ESM 约定：`./foo.js` -> `./foo.ts`
  if (/\.(?:js|mjs|cjs)$/u.test(normalized)) {
    const stem = normalized.replace(/\.(?:js|mjs|cjs)$/u, '');
    for (const ext of ['.ts', '.tsx', '.mts', '.vue']) {
      const mapped = tryExact(`${stem}${ext}`);
      if (mapped) return mapped;
    }
  }

  for (const ext of SOURCE_EXTENSIONS) {
    const withExt = tryExact(`${normalized}${ext}`);
    if (withExt) return withExt;
  }

  for (const ext of SOURCE_EXTENSIONS) {
    const indexRel = path.posix.join(normalized, `index${ext}`);
    const withIndex = tryExact(indexRel);
    if (withIndex) return withIndex;
  }

  return null;
}

function resolveModuleSpecifier(
  ctx: WorkspaceResolutionContext,
  specifier: string,
  fromFile?: string
): string | null {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    if (!fromFile) return null;
    const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
    return resolveFileCandidates(ctx.repoRoot, joined);
  }

  const catalogHit = ctx.catalogBySpecifier.get(specifier);
  if (catalogHit) {
    const resolved = resolveFileCandidates(ctx.repoRoot, catalogHit.canonicalSource);
    if (resolved) return resolved;
  }

  // 优先解析源码映射（如 @app/schemas -> packages/schemas/src/index.ts），避免命中尚未构建的 dist 产物
  for (const alias of ctx.tsconfigAliases) {
    if (!alias.wildcard && alias.prefix === specifier) {
      for (const target of alias.targets) {
        const resolved = resolveFileCandidates(ctx.repoRoot, target);
        if (resolved) return resolved;
      }
    }
    if (alias.wildcard && specifier.startsWith(alias.prefix)) {
      const rest = specifier.slice(alias.prefix.length);
      for (const targetPrefix of alias.targets) {
        const resolved = resolveFileCandidates(ctx.repoRoot, `${targetPrefix}${rest}`);
        if (resolved) return resolved;
      }
    }
  }

  const pkgHit = ctx.packageExports.get(specifier);
  if (pkgHit) {
    const resolved = resolveFileCandidates(ctx.repoRoot, pkgHit);
    if (resolved) return resolved;
  }

  return resolveFileCandidates(ctx.repoRoot, specifier);
}

function parseExportSpecifiers(clauseBody: string): Array<{ imported: string; exported: string; typeOnly: boolean }> {
  return clauseBody
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      let text = part;
      let typeOnly = false;
      if (/^type\s+/u.test(text)) {
        typeOnly = true;
        text = text.replace(/^type\s+/u, '').trim();
      }
      const asMatch = text.match(/^([A-Za-z_$][\w$]*|\*)\s+as\s+([A-Za-z_$][\w$]*)$/u);
      if (asMatch) {
        return { imported: asMatch[1], exported: asMatch[2], typeOnly };
      }
      return { imported: text, exported: text, typeOnly };
    });
}

function collectModuleValueExports(
  ctx: WorkspaceResolutionContext,
  relativeFile: string,
  cache = new Map<string, ReadonlySet<string>>(),
  visiting = new Set<string>()
): ReadonlySet<string> {
  const cached = cache.get(relativeFile);
  if (cached) return cached;
  if (visiting.has(relativeFile)) return new Set();
  visiting.add(relativeFile);

  const absPath = path.join(ctx.repoRoot, ...relativeFile.split('/'));
  const raw = fs.readFileSync(absPath, 'utf8');
  const exportsSet = new Set<string>();

  if (relativeFile.endsWith('.vue')) {
    exportsSet.add('default');
    cache.set(relativeFile, exportsSet);
    visiting.delete(relativeFile);
    return exportsSet;
  }

  const clean = stripCommentsAndTemplates(raw);

  // 1. 直接声明的运行时值导出
  for (const match of clean.matchAll(
    /\bexport\s+(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gu
  )) {
    exportsSet.add(match[1]);
  }
  for (const match of clean.matchAll(
    /\bexport\s+(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gu
  )) {
    exportsSet.add(match[1]);
  }
  for (const match of clean.matchAll(
    /\bexport\s+(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/gu
  )) {
    exportsSet.add(match[1]);
  }
  for (const match of clean.matchAll(
    /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gu
  )) {
    exportsSet.add(match[1]);
  }
  if (/\bexport\s+default\b/u.test(clean)) {
    exportsSet.add('default');
  }

  // 2. 重导出 `export { ... } from '...'` 与本地 `export { ... }`（跳过 `export type { ... }`）
  for (const match of clean.matchAll(
    /\bexport\s+(type\s+)?\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/gu
  )) {
    const isWholeClauseType = Boolean(match[1]);
    if (isWholeClauseType) continue;
    const specifiers = parseExportSpecifiers(match[2]).filter(item => !item.typeOnly);
    const fromSpecifier = match[3];
    if (!fromSpecifier) {
      for (const spec of specifiers) {
        exportsSet.add(spec.exported);
      }
      continue;
    }

    const targetFile = resolveModuleSpecifier(ctx, fromSpecifier, relativeFile);
    if (!targetFile) continue;
    const targetExports = collectModuleValueExports(ctx, targetFile, cache, visiting);
    for (const spec of specifiers) {
      if (spec.imported === '*' || targetExports.has(spec.imported)) {
        exportsSet.add(spec.exported);
      }
    }
  }

  // 3. `export * from '...'` 与 `export * as ns from '...'`（跳过 `export type *`）
  for (const match of clean.matchAll(
    /\bexport\s+(type\s+)?\*(?:\s+as\s+([A-Za-z_$][\w$]*))?\s+from\s*['"]([^'"]+)['"]/gu
  )) {
    if (match[1]) continue;
    const namespaceExport = match[2];
    const fromSpecifier = match[3];
    const targetFile = resolveModuleSpecifier(ctx, fromSpecifier, relativeFile);
    if (!targetFile) continue;
    if (namespaceExport) {
      exportsSet.add(namespaceExport);
      continue;
    }
    const targetExports = collectModuleValueExports(ctx, targetFile, cache, visiting);
    for (const item of targetExports) {
      if (item !== 'default') exportsSet.add(item);
    }
  }

  cache.set(relativeFile, exportsSet);
  visiting.delete(relativeFile);
  return exportsSet;
}

function collectCssCustomProperties(
  repoRoot: string,
  entryRelativeFile: string,
  visited = new Set<string>()
): Set<string> {
  const tokens = new Set<string>();
  if (visited.has(entryRelativeFile)) return tokens;
  visited.add(entryRelativeFile);

  const absPath = path.join(repoRoot, ...entryRelativeFile.split('/'));
  if (!fs.existsSync(absPath)) return tokens;
  const content = stripCommentsAndTemplates(fs.readFileSync(absPath, 'utf8'));

  for (const match of content.matchAll(/(--[A-Za-z0-9_-]+)\s*:/gu)) {
    tokens.add(match[1]);
  }
  for (const match of content.matchAll(/@import\s+['"]([^'"]+)['"]/gu)) {
    const imported = path.posix.normalize(path.posix.join(path.posix.dirname(entryRelativeFile), match[1]));
    for (const childToken of collectCssCustomProperties(repoRoot, imported, visited)) {
      tokens.add(childToken);
    }
  }
  return tokens;
}

function directoryContainsDataAttribute(absDir: string, attributeName: string): boolean {
  if (!fs.existsSync(absDir)) return false;
  const stack = [absDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const dirent of fs.readdirSync(current, { withFileTypes: true })) {
      if (dirent.name === 'node_modules' || dirent.name === 'dist' || dirent.name === '__tests__') continue;
      const fullPath = path.join(current, dirent.name);
      if (dirent.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!/\.(?:ts|tsx|js|mjs|vue|css)$/u.test(dirent.name) || /\.test\.|\.spec\./u.test(dirent.name)) {
        continue;
      }
      if (fs.readFileSync(fullPath, 'utf8').includes(attributeName)) {
        return true;
      }
    }
  }
  return false;
}

function validateOwnerLinks(
  repoRoot: string,
  fromRelativeMarkdown: string,
  line: number,
  ownerCell: string,
  anchorCache: Map<string, Set<string>>
): SharedCapabilityTableProblem[] {
  const problems: SharedCapabilityTableProblem[] = [];
  const links = Array.from(ownerCell.matchAll(/\[[^\]]+\]\(\s*(<[^>]*>|[^)\s]+)\s*\)/gu), m =>
    m[1].replace(/^<|>$/gu, '')
  );
  if (links.length === 0) {
    return [{ kind: 'invalid-owner-link', line, detail: `Owner 文档列缺少 Markdown 链接：${ownerCell}` }];
  }

  for (const destination of links) {
    if (/^[a-z][a-z0-9+.-]*:/iu.test(destination) || destination.startsWith('//')) continue;
    const hashIndex = destination.indexOf('#');
    const rawPath = hashIndex === -1 ? destination : destination.slice(0, hashIndex);
    const rawAnchor = hashIndex === -1 ? '' : destination.slice(hashIndex + 1);
    let decodedPath: string;
    let anchor: string;
    try {
      decodedPath = decodeURIComponent(rawPath.split('?')[0]);
      anchor = decodeURIComponent(rawAnchor).toLowerCase();
    } catch {
      problems.push({ kind: 'invalid-owner-link', line, detail: `链接无法解码：${destination}` });
      continue;
    }

    const joined =
      decodedPath === ''
        ? fromRelativeMarkdown
        : decodedPath.startsWith('/')
          ? path.posix.normalize(decodedPath.slice(1))
          : path.posix.normalize(path.posix.join(path.posix.dirname(fromRelativeMarkdown), decodedPath));
    const target = joined.replace(/\/$/u, '');
    if (target === '..' || target.startsWith('../')) {
      problems.push({ kind: 'invalid-owner-link', line, detail: `链接越出仓库根：${destination}` });
      continue;
    }

    const absTarget = path.join(repoRoot, ...target.split('/'));
    if (!fs.existsSync(absTarget)) {
      problems.push({ kind: 'invalid-owner-link', line, detail: `链接目标不存在：${destination}` });
      continue;
    }

    if (!anchor) continue;
    const stat = fs.statSync(absTarget);
    const markdownRel = stat.isDirectory()
      ? path.posix.join(target, 'README.md')
      : target.endsWith('.md')
        ? target
        : null;
    if (!markdownRel) continue;
    const absMarkdown = path.join(repoRoot, ...markdownRel.split('/'));
    if (!fs.existsSync(absMarkdown)) {
      problems.push({ kind: 'invalid-owner-link', line, detail: `目录缺少 README.md：${destination}` });
      continue;
    }
    let anchors = anchorCache.get(markdownRel);
    if (!anchors) {
      anchors = collectMarkdownAnchors(fs.readFileSync(absMarkdown, 'utf8'));
      anchorCache.set(markdownRel, anchors);
    }
    if (!anchors.has(anchor)) {
      problems.push({
        kind: 'invalid-owner-link',
        line,
        detail: `目标文档 ${markdownRel} 不存在标题锚点 #${rawAnchor}`,
      });
    }
  }

  return problems;
}

function isPublicRendererUiComponentName(exportName: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/u.test(exportName) && /[a-z]/u.test(exportName);
}

function collectUsageGuideFamilyTableText(markdownSource: string): string {
  const lines = removeFencedCode(markdownSource).split('\n');
  const startIndex = lines.findIndex(line => line.trim() === USAGE_GUIDE_FAMILY_HEADING);
  if (startIndex === -1) return '';
  let endIndex = lines.length;
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    if (/^#{2,3}\s+/u.test(lines[i])) {
      endIndex = i;
      break;
    }
  }
  return lines
    .slice(startIndex + 1, endIndex)
    .filter(line => line.trim().startsWith('|'))
    .join('\n');
}

export async function runSharedCapabilityTableGuard(
  options: RunSharedCapabilityTableGuardOptions = {}
): Promise<SharedCapabilityTableGuardReport> {
  const repoRoot = path.resolve(options.repoRoot ?? process.cwd());
  const agentsAbsPath = options.agentsMarkdownPath
    ? path.resolve(options.agentsMarkdownPath)
    : path.join(repoRoot, 'AGENTS.md');
  const usageGuideAbsPath = options.usageGuidePath
    ? path.resolve(options.usageGuidePath)
    : path.join(repoRoot, 'packages/renderer-ui/docs/usage-guide.md');
  const enforceUsageGuide = options.enforceUsageGuideComponentCoverage ?? true;

  const problems: SharedCapabilityTableProblem[] = [];

  if (!fs.existsSync(agentsAbsPath)) {
    return {
      agentsLineCount: 0,
      agentsByteLength: 0,
      checkedRows: 0,
      checkedEntries: 0,
      catalogUiComponents: [],
      missingUsageGuideComponents: [],
      problems: [{ kind: 'agents-md-missing', detail: `缺少 AGENTS.md：${agentsAbsPath}` }],
    };
  }

  const agentsContent = fs.readFileSync(agentsAbsPath, 'utf8');
  const agentsLineCount = countLines(agentsContent);
  const agentsByteLength = Buffer.byteLength(agentsContent, 'utf8');

  if (agentsLineCount > MAX_AGENTS_MD_LINES) {
    problems.push({
      kind: 'agents-md-too-long',
      detail: `AGENTS.md 共 ${agentsLineCount} 行，超过 ${MAX_AGENTS_MD_LINES} 行上限`,
    });
  }
  if (agentsByteLength >= MAX_AGENTS_MD_BYTES) {
    problems.push({
      kind: 'agents-md-byte-budget-exceeded',
      detail: `AGENTS.md 共 ${agentsByteLength} 字节，达到或超过 ${MAX_AGENTS_MD_BYTES} 字节单文件预算`,
    });
  }

  // 检查是否存在未导入 AGENTS.md 的 CLAUDE.md（会在 Claude Code 中遮蔽 AGENTS.md 与上级规则）
  for (const candidateRel of ['CLAUDE.md', '.claude/CLAUDE.md']) {
    const candidateAbs = path.join(repoRoot, ...candidateRel.split('/'));
    if (fs.existsSync(candidateAbs)) {
      const claudeContent = fs.readFileSync(candidateAbs, 'utf8');
      if (!claudeContent.includes('@AGENTS.md')) {
        problems.push({
          kind: 'claude-md-shadows-agents-md',
          detail: `${candidateRel} 存在但未通过 @AGENTS.md 引用 AGENTS.md，会导致 Claude Code 忽略 AGENTS.md`,
        });
      }
    }
  }

  const catalogEntries = await loadRuntimeCatalog(repoRoot);
  const ctx = buildWorkspaceResolutionContext(repoRoot, catalogEntries);
  const { rows, problems: parseProblems } = parseAgentsShortCapabilityTable(agentsContent);
  problems.push(...parseProblems);

  const exportCache = new Map<string, ReadonlySet<string>>();
  const cssTokenCache = new Map<string, ReadonlySet<string>>();
  const anchorCache = new Map<string, Set<string>>();
  const fromRelativeMarkdown = agentsAbsPath.startsWith(repoRoot)
    ? normalizePosix(path.relative(repoRoot, agentsAbsPath)) || 'AGENTS.md'
    : 'AGENTS.md';

  let checkedEntries = 0;

  for (const row of rows) {
    problems.push(...validateOwnerLinks(repoRoot, fromRelativeMarkdown, row.line, row.ownerCell, anchorCache));

    for (const clause of row.clauses) {
      const catalogEntry = ctx.catalogBySpecifier.get(clause.specifier);
      const resolvedSource = resolveModuleSpecifier(ctx, clause.specifier);

      if (!resolvedSource) {
        problems.push({
          kind: 'unknown-source-specifier',
          line: row.line,
          detail: `无法在仓库中解析入口模块或路径：${clause.specifier}`,
        });
        continue;
      }

      if (resolvedSource.endsWith('.css')) {
        let tokens = cssTokenCache.get(resolvedSource);
        if (!tokens) {
          tokens = collectCssCustomProperties(repoRoot, resolvedSource);
          cssTokenCache.set(resolvedSource, tokens);
        }
        for (const token of clause.entries) {
          checkedEntries += 1;
          if (!tokens.has(token)) {
            problems.push({
              kind: 'missing-css-token',
              line: row.line,
              detail: `${clause.specifier}（${resolvedSource}）未定义 CSS 变量 ${token}`,
            });
          }
        }
        continue;
      }

      const sourceExports = collectModuleValueExports(ctx, resolvedSource, exportCache);
      const catalogExportSet = catalogEntry && !catalogEntry.cssOnly ? new Set(catalogEntry.namedExports) : null;

      for (const symbol of clause.entries) {
        checkedEntries += 1;
        if (symbol.startsWith('data-linnya-')) {
          const packageRoot = path.join(repoRoot, 'packages/renderer-ui/src');
          if (!directoryContainsDataAttribute(packageRoot, symbol)) {
            problems.push({
              kind: 'missing-data-attribute',
              line: row.line,
              detail: `packages/renderer-ui/src 中未找到公开属性 ${symbol}`,
            });
          }
          continue;
        }

        if (catalogExportSet && !catalogExportSet.has(symbol)) {
          problems.push({
            kind: 'missing-runtime-catalog-export',
            line: row.line,
            detail: `${clause.specifier} 的 rendererUiRuntimeEntryCatalog.mjs 未登记公开导出 ${symbol}`,
          });
        }
        if (!sourceExports.has(symbol)) {
          problems.push({
            kind: 'missing-source-export',
            line: row.line,
            detail: `${clause.specifier}（${resolvedSource}）未导出运行时符号 ${symbol}`,
          });
        }
      }
    }
  }

  // 对照 rendererUiRuntimeEntryCatalog.mjs 的 root 公开组件检查 usage-guide.md“组件家族与防绕行对照表”覆盖情况
  const rootCatalog = catalogEntries.find(entry => entry.id === 'root');
  const catalogUiComponents = (rootCatalog?.namedExports ?? [])
    .filter(isPublicRendererUiComponentName)
    .toSorted();

  let missingUsageGuideComponents: string[] = [];
  if (fs.existsSync(usageGuideAbsPath)) {
    const usageGuideFamilyTable = collectUsageGuideFamilyTableText(fs.readFileSync(usageGuideAbsPath, 'utf8'));
    missingUsageGuideComponents = catalogUiComponents.filter(componentName => {
      const escaped = componentName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      return !new RegExp(`\\b${escaped}\\b`, 'u').test(usageGuideFamilyTable);
    });
    if (enforceUsageGuide && missingUsageGuideComponents.length > 0) {
      problems.push({
        kind: 'missing-usage-guide-component',
        detail: `packages/renderer-ui/docs/usage-guide.md 的组件家族对照表缺少公开组件：${missingUsageGuideComponents.join(', ')}`,
      });
    }
  } else {
    problems.push({
      kind: 'missing-usage-guide-component',
      detail: `缺少 Renderer UI 使用指南：${usageGuideAbsPath}`,
    });
  }

  return {
    agentsLineCount,
    agentsByteLength,
    checkedRows: rows.length,
    checkedEntries,
    catalogUiComponents,
    missingUsageGuideComponents,
    problems,
  };
}

function parseCliArgs(argv: readonly string[]): RunSharedCapabilityTableGuardOptions {
  let repoRoot: string | undefined;
  let agentsMarkdownPath: string | undefined;
  let usageGuidePath: string | undefined;
  let enforceUsageGuideComponentCoverage = true;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--repo-root' && argv[i + 1]) {
      repoRoot = argv[i + 1];
      i += 1;
    } else if (arg === '--agents-md' && argv[i + 1]) {
      agentsMarkdownPath = argv[i + 1];
      i += 1;
    } else if (arg === '--usage-guide' && argv[i + 1]) {
      usageGuidePath = argv[i + 1];
      i += 1;
    } else if (arg === '--report-usage-guide-only') {
      enforceUsageGuideComponentCoverage = false;
    }
  }

  return {
    ...(repoRoot ? { repoRoot } : {}),
    ...(agentsMarkdownPath ? { agentsMarkdownPath } : {}),
    ...(usageGuidePath ? { usageGuidePath } : {}),
    enforceUsageGuideComponentCoverage,
  };
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const report = await runSharedCapabilityTableGuard(options);

  if (report.missingUsageGuideComponents.length > 0) {
    console.log(
      `[shared-capability-table-guard] usage-guide.md 组件家族对照表尚未列出的公开组件（${report.missingUsageGuideComponents.length}）：${report.missingUsageGuideComponents.join(', ')}`
    );
  }

  if (report.problems.length === 0) {
    console.log(
      `[shared-capability-table-guard] 通过：AGENTS.md ${report.agentsLineCount} 行（${report.agentsByteLength} B），已校验 ${report.checkedRows} 行短表、${report.checkedEntries} 个公开入口，以及 ${report.catalogUiComponents.length} 个 Renderer UI 公开组件的家族对照表覆盖。`
    );
    return;
  }

  console.error('[shared-capability-table-guard] 共享能力短表或组件家族对照表校验失败：');
  for (const problem of report.problems) {
    const location = problem.line ? `AGENTS.md:${problem.line} ` : '';
    console.error(`  [${problem.kind}] ${location}${problem.detail}`);
  }
  process.exitCode = 1;
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  await main();
}
