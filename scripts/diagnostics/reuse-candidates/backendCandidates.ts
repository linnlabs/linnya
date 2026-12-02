import { analyzeSource } from '../code-quality/functions/analyzeSource';
import {
  AST_PATTERN,
  EXCLUDED_PATTERNS,
  categoryFor,
} from '../code-quality/functions/classifySourceFile';
import {
  FOUNDATION_PRIMITIVE_KINDS,
  collectInlinePrimitiveExpressionHits,
  type FoundationPrimitiveKind,
} from '../../guards/shared-implementations/functions/foundationPrimitiveAst';
import type { ReuseCandidateGitContext } from './gitTreeReader';

export const DEFAULT_MIN_FUNCTION_TOKENS = 25;

const SCAN_PREFIXES = ['src/', 'apps/', 'packages/'] as const;
const EXTRA_NON_PROD_SEGMENT =
  /(?:^|\/)(?:node_modules|dist|dist_build|coverage|target|__tests__|__test__|__test-helpers__|fixtures|testkit|test-utils|test-support|testing)(?:\/|$)/u;
const INSPIRATION_SAMPLE_PATTERN =
  /^packages\/plugins\/slides\/resources\/inspirations\/[^/]+\/sample\.[cm]?[jt]sx?$/u;

const PRIMITIVE_RECOMMENDED_ENTRY: Readonly<Record<FoundationPrimitiveKind, string>> = {
  isRecord: '@linnya/foundation#isRecord',
  isObjectLike: '@linnya/foundation#isObjectLike',
  clamp: '@linnya/foundation#clamp',
  sleep: '@linnya/foundation#sleep',
  errorToString: '@linnya/foundation#errorToString',
};

export type DuplicateGroupBucket = 'production' | 'inspiration-sample' | 'tooling';
export type DuplicateGrowthKind = 'both-new' | 'copied-existing' | 'expanded-group';

export interface BackendParseError {
  readonly rev: 'base' | 'head';
  readonly file: string;
  readonly message: string;
}

export interface InlinePrimitiveFileCandidate {
  readonly file: string;
  readonly status: 'added' | 'modified';
  readonly kind: FoundationPrimitiveKind;
  readonly recommendedEntry: string;
  readonly baseCount: number;
  readonly headCount: number;
  readonly netIncrease: number;
  readonly headLines: readonly number[];
}

export interface InlinePrimitiveKindSummary {
  readonly changedBaseCount: number;
  readonly changedHeadCount: number;
  readonly netIncreaseInChangedFiles: number;
  readonly increasedFileCount: number;
}

export interface DuplicateFunctionLocation {
  readonly file: string;
  readonly name: string;
  readonly line: number;
  readonly end: number;
  readonly category: 'production' | 'tooling';
}

export interface WholeFunctionDuplicateGrowthGroup {
  readonly bodyHash: string;
  readonly tokens: number;
  readonly bucket: DuplicateGroupBucket;
  readonly growthKind: DuplicateGrowthKind;
  readonly oldFileCount: number;
  readonly newFileCount: number;
  readonly addedFiles: readonly string[];
  readonly baseLocations: readonly DuplicateFunctionLocation[];
  readonly headLocations: readonly DuplicateFunctionLocation[];
  readonly reviewHint: string;
}

export interface BackendReuseCandidatesReport {
  readonly status: 'placeholder' | 'ready';
  readonly minFunctionTokens: number;
  readonly inlinePrimitives: readonly InlinePrimitiveFileCandidate[];
  readonly inlinePrimitiveSummary: Readonly<
    Record<FoundationPrimitiveKind, InlinePrimitiveKindSummary>
  >;
  readonly wholeFunctionGrowth: readonly WholeFunctionDuplicateGrowthGroup[];
  readonly wholeFunctionSummary: {
    readonly totalGrownGroups: number;
    readonly productionCount: number;
    readonly inspirationSampleCount: number;
    readonly toolingCount: number;
  };
  readonly parseErrors: readonly BackendParseError[];
}

export function isBackendCandidateSourceFile(filePath: string): boolean {
  if (!SCAN_PREFIXES.some(prefix => filePath.startsWith(prefix))) return false;
  if (filePath.startsWith('packages/plugins/mindmap/')) return false;
  if (EXCLUDED_PATTERNS.some(pattern => pattern.test(filePath))) return false;
  if (EXTRA_NON_PROD_SEGMENT.test(filePath)) return false;
  if (!AST_PATTERN.test(filePath)) return false;
  const category = categoryFor(filePath);
  return category === 'production' || category === 'tooling';
}

interface CachedBlobFunctionAnalysis {
  readonly bracedFunctions: readonly {
    readonly name: string;
    readonly line: number;
    readonly end: number;
    readonly tokens: number;
    readonly bodyHash: string;
  }[];
  readonly rawParseErrors: readonly string[];
}

function classifyDuplicateBucket(
  locations: readonly DuplicateFunctionLocation[],
): DuplicateGroupBucket {
  if (locations.every(loc => INSPIRATION_SAMPLE_PATTERN.test(loc.file))) {
    return 'inspiration-sample';
  }
  if (locations.every(loc => loc.category === 'tooling')) {
    return 'tooling';
  }
  return 'production';
}

export function collectBackendReuseCandidates(
  context: ReuseCandidateGitContext,
  options: { readonly minFunctionTokens?: number } = {},
): BackendReuseCandidatesReport {
  const minFunctionTokens = options.minFunctionTokens ?? DEFAULT_MIN_FUNCTION_TOKENS;
  const basePaths = context.base.listFiles(isBackendCandidateSourceFile);
  const headPaths = context.head.listFiles(isBackendCandidateSourceFile);
  const baseTexts = context.base.readTexts(basePaths);
  const headTexts = context.head.readTexts(headPaths);

  const fnCache = new Map<string, CachedBlobFunctionAnalysis>();
  const inlineCache = new Map<string, Readonly<Record<FoundationPrimitiveKind, readonly number[]>>>();

  const analyzeFunctionsForSnapshot = (
    filePath: string,
    blobSha: string | undefined,
    content: string,
  ): CachedBlobFunctionAnalysis => {
    const ext = filePath.slice(filePath.lastIndexOf('.'));
    const cacheKey = blobSha ? `${blobSha}:${ext}` : undefined;
    if (cacheKey) {
      const hit = fnCache.get(cacheKey);
      if (hit) return hit;
    }
    const audit = analyzeSource(filePath, content);
    const prefix = `${filePath}: `;
    const rawParseErrors = audit.parseErrors.map(err =>
      err.startsWith(prefix) ? err.slice(prefix.length) : err,
    );
    const bracedFunctions = audit.functions
      .filter(fn => fn.braced)
      .map(fn => ({
        name: fn.name,
        line: fn.line,
        end: fn.end,
        tokens: fn.tokens,
        bodyHash: fn.bodyHash,
      }));
    const entry: CachedBlobFunctionAnalysis = { bracedFunctions, rawParseErrors };
    if (cacheKey) fnCache.set(cacheKey, entry);
    return entry;
  };

  const analyzeInlineForSnapshot = (
    filePath: string,
    blobSha: string | undefined,
    content: string,
  ): Readonly<Record<FoundationPrimitiveKind, readonly number[]>> => {
    const ext = filePath.slice(filePath.lastIndexOf('.'));
    const ownerFlag = filePath.startsWith('packages/foundation/') ? '1' : '0';
    const cacheKey = blobSha ? `${blobSha}:${ext}:${ownerFlag}` : undefined;
    if (cacheKey) {
      const hit = inlineCache.get(cacheKey);
      if (hit) return hit;
    }
    const result = collectInlinePrimitiveExpressionHits(filePath, content);
    if (cacheKey) inlineCache.set(cacheKey, result);
    return result;
  };

  const parseErrors: BackendParseError[] = [];
  const baseFunctionsByPath = new Map<string, CachedBlobFunctionAnalysis['bracedFunctions']>();
  const headFunctionsByPath = new Map<string, CachedBlobFunctionAnalysis['bracedFunctions']>();

  for (const filePath of basePaths) {
    const content = baseTexts.get(filePath);
    if (content === undefined) continue;
    const blobSha = context.base.files.get(filePath);
    const fnAnalysis = analyzeFunctionsForSnapshot(filePath, blobSha, content);
    baseFunctionsByPath.set(filePath, fnAnalysis.bracedFunctions);
    for (const message of fnAnalysis.rawParseErrors) {
      parseErrors.push({ rev: 'base', file: filePath, message });
    }
  }

  for (const filePath of headPaths) {
    const content = headTexts.get(filePath);
    if (content === undefined) continue;
    const blobSha = context.head.files.get(filePath);
    const fnAnalysis = analyzeFunctionsForSnapshot(filePath, blobSha, content);
    headFunctionsByPath.set(filePath, fnAnalysis.bracedFunctions);
    for (const message of fnAnalysis.rawParseErrors) {
      parseErrors.push({ rev: 'head', file: filePath, message });
    }
  }

  // 1. Layer 3A inline primitive net-increase candidates on added/modified files (unchanged files have 0 net change)
  const diff = context.diffFiles(isBackendCandidateSourceFile);
  const addedSet = new Set(diff.added);
  const inlinePrimitives: InlinePrimitiveFileCandidate[] = [];
  const inlinePrimitiveSummary = {} as Record<FoundationPrimitiveKind, InlinePrimitiveKindSummary>;
  for (const kind of FOUNDATION_PRIMITIVE_KINDS) {
    inlinePrimitiveSummary[kind] = {
      changedBaseCount: 0,
      changedHeadCount: 0,
      netIncreaseInChangedFiles: 0,
      increasedFileCount: 0,
    };
  }

  for (const filePath of [...diff.added, ...diff.modified].sort((a, b) => a.localeCompare(b, 'en'))) {
    const headContent = headTexts.get(filePath);
    if (headContent === undefined) continue;
    const headInline = analyzeInlineForSnapshot(
      filePath,
      context.head.files.get(filePath),
      headContent,
    );
    const baseContent = baseTexts.get(filePath);
    const baseInline =
      baseContent !== undefined
        ? analyzeInlineForSnapshot(filePath, context.base.files.get(filePath), baseContent)
        : undefined;
    const status: 'added' | 'modified' = addedSet.has(filePath) ? 'added' : 'modified';
    for (const kind of FOUNDATION_PRIMITIVE_KINDS) {
      const baseCount = baseInline?.[kind].length ?? 0;
      const headLines = headInline[kind];
      const headCount = headLines.length;
      const prev = inlinePrimitiveSummary[kind];
      const netIncrease = headCount > baseCount ? headCount - baseCount : 0;
      inlinePrimitiveSummary[kind] = {
        changedBaseCount: prev.changedBaseCount + baseCount,
        changedHeadCount: prev.changedHeadCount + headCount,
        netIncreaseInChangedFiles: prev.netIncreaseInChangedFiles + netIncrease,
        increasedFileCount: prev.increasedFileCount + (netIncrease > 0 ? 1 : 0),
      };
      if (netIncrease > 0) {
        inlinePrimitives.push({
          file: filePath,
          status,
          kind,
          recommendedEntry: PRIMITIVE_RECOMMENDED_ENTRY[kind],
          baseCount,
          headCount,
          netIncrease,
          headLines,
        });
      }
    }
  }

  // 2. Layer 3B whole-function exact duplicate growth (braced functions >= minFunctionTokens)
  const baseLocationsByHash = new Map<string, DuplicateFunctionLocation[]>();
  for (const [filePath, functions] of baseFunctionsByPath) {
    const category = categoryFor(filePath) as 'production' | 'tooling';
    for (const fn of functions) {
      if (fn.tokens < minFunctionTokens) continue;
      const list = baseLocationsByHash.get(fn.bodyHash) ?? [];
      list.push({ file: filePath, name: fn.name, line: fn.line, end: fn.end, category });
      baseLocationsByHash.set(fn.bodyHash, list);
    }
  }

  const headLocationsByHash = new Map<
    string,
    { tokens: number; locations: DuplicateFunctionLocation[] }
  >();
  for (const [filePath, functions] of headFunctionsByPath) {
    const category = categoryFor(filePath) as 'production' | 'tooling';
    for (const fn of functions) {
      if (fn.tokens < minFunctionTokens) continue;
      const existing = headLocationsByHash.get(fn.bodyHash);
      if (existing) {
        existing.locations.push({
          file: filePath,
          name: fn.name,
          line: fn.line,
          end: fn.end,
          category,
        });
      } else {
        headLocationsByHash.set(fn.bodyHash, {
          tokens: fn.tokens,
          locations: [{ file: filePath, name: fn.name, line: fn.line, end: fn.end, category }],
        });
      }
    }
  }

  const wholeFunctionGrowth: WholeFunctionDuplicateGrowthGroup[] = [];
  for (const [bodyHash, headGroup] of headLocationsByHash) {
    const headFilesSet = new Set(headGroup.locations.map(loc => loc.file));
    if (headFilesSet.size < 2) continue;
    const baseLocations = baseLocationsByHash.get(bodyHash) ?? [];
    const baseFilesSet = new Set(baseLocations.map(loc => loc.file));
    const addedFiles = [...headFilesSet]
      .filter(filePath => !baseFilesSet.has(filePath))
      .sort((a, b) => a.localeCompare(b, 'en'));
    // 文件搬家/重命名时 headFilesSet.size === baseFilesSet.size，不计入跨文件净增。
    if (headFilesSet.size <= baseFilesSet.size || addedFiles.length === 0) continue;

    const sortedHead = [...headGroup.locations].sort((a, b) =>
      `${a.file}:${String(a.line).padStart(6, '0')}`.localeCompare(
        `${b.file}:${String(b.line).padStart(6, '0')}`,
        'en',
      ),
    );
    const sortedBase = [...baseLocations].sort((a, b) =>
      `${a.file}:${String(a.line).padStart(6, '0')}`.localeCompare(
        `${b.file}:${String(b.line).padStart(6, '0')}`,
        'en',
      ),
    );
    const bucket = classifyDuplicateBucket(sortedHead);
    const growthKind: DuplicateGrowthKind =
      baseFilesSet.size === 0
        ? 'both-new'
        : baseFilesSet.size === 1
          ? 'copied-existing'
          : 'expanded-group';
    const reviewHint =
      bucket === 'inspiration-sample'
        ? 'Slides 灵感样张在沙箱中独立运行，不互相导入；仅确认未复制到正式业务模块即可。'
        : '核对双方参数/返回值、默认值、错误与取消边界及最窄共享 owner，不按文件路径自动合并异域规则。';

    wholeFunctionGrowth.push({
      bodyHash,
      tokens: headGroup.tokens,
      bucket,
      growthKind,
      oldFileCount: baseFilesSet.size,
      newFileCount: headFilesSet.size,
      addedFiles,
      baseLocations: sortedBase,
      headLocations: sortedHead,
      reviewHint,
    });
  }

  wholeFunctionGrowth.sort(
    (left, right) =>
      right.tokens - left.tokens || left.bodyHash.localeCompare(right.bodyHash, 'en'),
  );

  const productionCount = wholeFunctionGrowth.filter(g => g.bucket === 'production').length;
  const inspirationSampleCount = wholeFunctionGrowth.filter(
    g => g.bucket === 'inspiration-sample',
  ).length;
  const toolingCount = wholeFunctionGrowth.filter(g => g.bucket === 'tooling').length;

  return {
    status: 'ready',
    minFunctionTokens,
    inlinePrimitives,
    inlinePrimitiveSummary,
    wholeFunctionGrowth,
    wholeFunctionSummary: {
      totalGrownGroups: wholeFunctionGrowth.length,
      productionCount,
      inspirationSampleCount,
      toolingCount,
    },
    parseErrors,
  };
}

function formatGrowthGroupLines(group: WholeFunctionDuplicateGrowthGroup): string[] {
  const growthLabel =
    group.growthKind === 'both-new'
      ? '区间内新出现跨文件组'
      : group.growthKind === 'copied-existing'
        ? '由单文件扩为跨文件组'
        : '既有跨文件组新增文件';
  const lines: string[] = [
    `- **${group.tokens} tokens** · ${growthLabel}（文件数 ${group.oldFileCount} → ${group.newFileCount}，hash \`${group.bodyHash.slice(0, 12)}\`）`,
  ];
  for (const loc of group.headLocations) {
    const isAddedFile = group.addedFiles.includes(loc.file);
    const marker = isAddedFile ? '[新增所在文件]' : '[既有所在文件]';
    lines.push(`  - ${marker} \`${loc.file}:${loc.line}-${loc.end}\` \`${loc.name}\` (${loc.category})`);
  }
  if (group.baseLocations.length > 0) {
    const baseRefs = group.baseLocations
      .map(loc => `\`${loc.file}:${loc.line}\` (\`${loc.name}\`)`)
      .join(', ');
    lines.push(`  - 基准提交位置：${baseRefs}`);
  }
  lines.push(`  - 复核要点：${group.reviewHint}`);
  return lines;
}

export function formatBackendReuseCandidatesSection(
  report: BackendReuseCandidatesReport,
): string[] {
  if (report.status === 'placeholder') {
    return ['## 后端原语内联写法与整函数新增清单', '', '- 后端候选收集模块待接入。'];
  }

  const lines: string[] = [
    '## 后端与跨端原语内联写法（只报告候选）',
    '',
    '| 原语 | 推荐入口 | 改动文件旧命中 | 改动文件新命中 | 净增文件数 | 净增处数 |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
  ];

  for (const kind of FOUNDATION_PRIMITIVE_KINDS) {
    const summary = report.inlinePrimitiveSummary[kind];
    lines.push(
      `| \`${kind}\` | \`${PRIMITIVE_RECOMMENDED_ENTRY[kind]}\` | ${summary.changedBaseCount} | ${summary.changedHeadCount} | ${summary.increasedFileCount} | +${summary.netIncreaseInChangedFiles} |`,
    );
  }
  lines.push('');

  if (report.inlinePrimitives.length === 0) {
    lines.push('- 改动文件中无新增内联原语写法。', '');
  } else {
    lines.push(`### 改动文件内联原语净增明细（${report.inlinePrimitives.length} 项）`, '');
    for (const item of report.inlinePrimitives) {
      lines.push(
        `- \`${item.file}\` (${item.status}) · \`${item.kind}\` +${item.netIncrease}（${item.baseCount} → ${item.headCount}，行 ${item.headLines.join(', ')}）→ \`${item.recommendedEntry}\``,
      );
    }
    lines.push('');
  }

  lines.push(
    `## 整函数完全相同重复新增清单（带花括号函数体 ≥ ${report.minFunctionTokens} tokens）`,
    '',
    `- 跨文件文件数净增组总计：**${report.wholeFunctionSummary.totalGrownGroups}**（正式生产代码 ${report.wholeFunctionSummary.productionCount} 组 · 开发维护脚本 ${report.wholeFunctionSummary.toolingCount} 组 · Slides 沙箱灵感样张 ${report.wholeFunctionSummary.inspirationSampleCount} 组；纯文件搬家/重命名已排除）`,
    '',
  );

  const buckets: readonly {
    readonly key: DuplicateGroupBucket;
    readonly title: string;
  }[] = [
    { key: 'production', title: '正式生产代码新增组' },
    { key: 'tooling', title: '开发与维护脚本新增组' },
    { key: 'inspiration-sample', title: 'Slides 沙箱灵感样张新增组（独立运行）' },
  ];

  for (const bucket of buckets) {
    const items = report.wholeFunctionGrowth.filter(group => group.bucket === bucket.key);
    if (items.length === 0) continue;
    lines.push(`### ${bucket.title}（${items.length} 组）`, '');
    for (const group of items) {
      lines.push(...formatGrowthGroupLines(group));
    }
    lines.push('');
  }

  if (report.parseErrors.length > 0) {
    lines.push(`### 源码解析异常（${report.parseErrors.length} 处，需人工核查）`, '');
    for (const err of report.parseErrors) {
      lines.push(`- [${err.rev}] \`${err.file}\`: ${err.message}`);
    }
    lines.push('');
  }

  return lines;
}
