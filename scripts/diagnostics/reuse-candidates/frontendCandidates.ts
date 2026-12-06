import * as sfc from '@vue/compiler-sfc';
import ts from 'typescript';
import { CANDIDATE_ARIA_ROLES } from '../../eslint/linnyaReusePlugin.mjs';
import type { GitTreeSnapshot, ReuseCandidateGitContext } from './gitTreeReader';

const NON_PRODUCTION_RENDERER_SEGMENT =
  /(?:^|\/)(?:node_modules|dist|dist_build|__tests__|__test__|__test-helpers__|fixtures|testkit|test-utils|testing)(?:\/|$)|\.(?:test|spec)\.|(?:\.d\.[cm]?ts)$/u;

const RENDERER_SCRIPT_OR_VUE_OR_CSS = /\.(?:[cm]?[jt]sx?|vue|css)$/u;
const RENDERER_SCRIPT_ONLY = /\.(?:[cm]?[jt]sx?)$/u;

const SHARED_BUTTON_PRIMARY = ['BaseButton', 'IconButton', 'ToolbarButton'] as const;
const SHARED_BUTTON_EXTENDED = [
  'BaseButton',
  'IconButton',
  'ToolbarButton',
  'ToolbarColorButton',
  'ToolbarMenuButton',
  'ActionButtons',
  'ScrollToBottomButton',
] as const;

const SHARED_INPUT_CORE = [
  'CustomTextInput',
  'CustomNumberInput',
  'CustomSlider',
  'CustomCheckbox',
  'CustomRadio',
  'Switch',
] as const;

const SHARED_INPUT_ALL = [
  'CustomTextInput',
  'InlineTextInput',
  'SecretInput',
  'CustomNumberInput',
  'CustomSlider',
  'CustomCheckbox',
  'CustomRadio',
  'Switch',
] as const;

const CANDIDATE_ROLE_SET = new Set<string>(CANDIDATE_ARIA_ROLES);
const GLOBAL_INPUT_EVENTS = new Set([
  'keydown',
  'keyup',
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
]);

export type FrontendCandidateCategoryId =
  | 'native-button'
  | 'native-input'
  | 'native-textarea'
  | 'static-aria-role'
  | 'teleport'
  | 'viewport-size'
  | 'global-input-listener'
  | 'inline-svg'
  | 'keyframes';

export interface CountWithFiles {
  readonly count: number;
  readonly fileCount: number;
}

export interface FileLineHits {
  readonly file: string;
  readonly count: number;
  readonly lines: readonly number[];
}

export interface VuePairedControlSummary {
  readonly vueFileCount: number;
  readonly button: {
    readonly native: CountWithFiles;
    readonly shared: CountWithFiles & {
      readonly byComponent: Readonly<Record<string, number>>;
    };
  };
  readonly input: {
    readonly nativeActionable: CountWithFiles & {
      readonly dynamicTypeCount: number;
    };
    readonly nativeFileOrHidden: CountWithFiles;
    readonly shared: CountWithFiles & {
      readonly allSharedInputCount: number;
      readonly byComponent: Readonly<Record<string, number>>;
    };
  };
  readonly textarea: {
    readonly native: CountWithFiles;
    readonly shared: CountWithFiles;
  };
  readonly select: {
    readonly native: CountWithFiles;
    readonly shared: CountWithFiles;
  };
  readonly dynamicComponent: CountWithFiles;
}

export interface AddedVuePairedControlSummary extends VuePairedControlSummary {
  readonly filesWithNativeButtons: readonly FileLineHits[];
  readonly filesWithActionableInputs: readonly FileLineHits[];
  readonly filesWithNativeTextareas: readonly FileLineHits[];
  readonly filesWithNativeSelects: readonly FileLineHits[];
}

export interface ChangedFileCandidateEntry {
  readonly file: string;
  readonly status: 'added' | 'modified';
  readonly baseCount: number;
  readonly headCount: number;
  readonly netIncrease: number;
  readonly headLines: readonly number[];
  readonly details?: readonly string[];
}

export interface FrontendCandidateCategorySummary {
  readonly category: FrontendCandidateCategoryId;
  readonly label: string;
  readonly changedFileBaseCount: number;
  readonly changedFileHeadCount: number;
  readonly netDelta: number;
  readonly netIncreaseTotal: number;
  readonly filesWithNetIncrease: readonly ChangedFileCandidateEntry[];
}

export interface FrontendParseError {
  readonly rev: 'base' | 'head';
  readonly file: string;
  readonly message: string;
}

export interface FrontendReuseCandidatesReport {
  readonly pairedControls: {
    readonly base: VuePairedControlSummary;
    readonly head: VuePairedControlSummary;
    readonly addedVueFiles: AddedVuePairedControlSummary;
  };
  readonly netIncreaseCandidates: Readonly<
    Record<FrontendCandidateCategoryId, FrontendCandidateCategorySummary>
  >;
  readonly entranceKeyframeNetIncreases: readonly ChangedFileCandidateEntry[];
  readonly parseErrors: readonly FrontendParseError[];
}

interface VueTemplateNode {
  readonly type: number;
  readonly tag?: string;
  readonly props?: readonly VueTemplateProp[];
  readonly children?: readonly VueTemplateNode[];
  readonly branches?: readonly VueTemplateNode[];
  readonly loc?: { readonly start?: { readonly line?: number } };
}

interface VueTemplateProp {
  readonly type: number;
  readonly name: string;
  readonly value?: { readonly content?: string };
  readonly arg?: { readonly content?: string };
}

interface CandidateHit {
  readonly line: number;
  readonly detail?: string;
}

interface FileCandidateAnalysis {
  readonly hitsByCategory: Readonly<Record<FrontendCandidateCategoryId, readonly CandidateHit[]>>;
  readonly entranceKeyframes: readonly CandidateHit[];
}

interface VueTemplateControlRecord {
  readonly tagCounts: Readonly<Record<string, number>>;
  readonly nativeButtonLines: readonly number[];
  readonly actionableInputLines: readonly number[];
  readonly dynamicTypeInputCount: number;
  readonly fileOrHiddenInputCount: number;
  readonly nativeTextareaLines: readonly number[];
  readonly nativeSelectLines: readonly number[];
  readonly dynamicComponentCount: number;
  readonly staticRoleHits: readonly CandidateHit[];
  readonly teleportHits: readonly CandidateHit[];
  readonly inlineSvgHits: readonly CandidateHit[];
}

export function isProductionRendererFile(filePath: string): boolean {
  if (NON_PRODUCTION_RENDERER_SEGMENT.test(filePath)) return false;
  if (!RENDERER_SCRIPT_OR_VUE_OR_CSS.test(filePath)) return false;
  if (filePath.startsWith('apps/renderer/')) return true;
  const pluginMatch = /^packages\/plugins\/([^/]+)\/src\/renderer\//u.exec(filePath);
  return Boolean(pluginMatch && pluginMatch[1] !== 'mindmap');
}

export function isProductionRendererVueFile(filePath: string): boolean {
  return filePath.endsWith('.vue') && isProductionRendererFile(filePath);
}

function toPascalTag(tag: string): string {
  if (!tag.includes('-')) return tag;
  return tag
    .split('-')
    .filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function parseVueDescriptor(
  file: string,
  source: string,
  rev: 'base' | 'head',
  parseErrors: FrontendParseError[],
): sfc.SFCDescriptor {
  const { descriptor, errors } = sfc.parse(source, { filename: file });
  for (const err of errors) {
    parseErrors.push({
      rev,
      file,
      message: err instanceof Error ? err.message : String(err),
    });
  }
  return descriptor;
}

function analyzeVueTemplate(rootAst: VueTemplateNode | undefined): VueTemplateControlRecord {
  const tagCounts: Record<string, number> = {};
  const nativeButtonLines: number[] = [];
  const actionableInputLines: number[] = [];
  let dynamicTypeInputCount = 0;
  let fileOrHiddenInputCount = 0;
  const nativeTextareaLines: number[] = [];
  const nativeSelectLines: number[] = [];
  let dynamicComponentCount = 0;
  const staticRoleHits: CandidateHit[] = [];
  const teleportHits: CandidateHit[] = [];
  const inlineSvgHits: CandidateHit[] = [];

  const visit = (node: VueTemplateNode): void => {
    if (node.type === 1 && typeof node.tag === 'string') {
      const rawTag = node.tag;
      const normalizedTag = toPascalTag(rawTag);
      const line = node.loc?.start?.line ?? 1;
      tagCounts[normalizedTag] = (tagCounts[normalizedTag] ?? 0) + 1;

      if (rawTag === 'button') {
        nativeButtonLines.push(line);
      } else if (rawTag === 'input') {
        const props = node.props ?? [];
        const staticType = props.find(prop => prop.type === 6 && prop.name === 'type')?.value
          ?.content;
        const hasDynamicType = props.some(
          prop => prop.type === 7 && prop.name === 'bind' && prop.arg?.content === 'type',
        );
        if (staticType === 'file' || staticType === 'hidden') {
          fileOrHiddenInputCount += 1;
        } else {
          actionableInputLines.push(line);
          if (hasDynamicType) {
            dynamicTypeInputCount += 1;
          }
        }
      } else if (rawTag === 'textarea') {
        nativeTextareaLines.push(line);
      } else if (rawTag === 'select') {
        nativeSelectLines.push(line);
      } else if (rawTag === 'component') {
        const hasDynamicIs = (node.props ?? []).some(
          prop =>
            (prop.type === 7 && prop.name === 'bind' && prop.arg?.content === 'is') ||
            (prop.type === 6 && prop.name === 'is'),
        );
        if (hasDynamicIs) {
          dynamicComponentCount += 1;
        }
      } else if (rawTag === 'Teleport' || rawTag === 'teleport') {
        teleportHits.push({ line });
      } else if (rawTag === 'svg') {
        inlineSvgHits.push({ line });
      }

      for (const prop of node.props ?? []) {
        if (prop.type === 6 && prop.name === 'role' && typeof prop.value?.content === 'string') {
          const roleValue = prop.value.content.trim();
          if (CANDIDATE_ROLE_SET.has(roleValue)) {
            staticRoleHits.push({ line, detail: `role="${roleValue}"` });
          }
        }
      }
    }

    for (const child of node.children ?? []) visit(child);
    for (const branch of node.branches ?? []) visit(branch);
  };

  if (rootAst) {
    visit(rootAst);
  }

  return {
    tagCounts,
    nativeButtonLines,
    actionableInputLines,
    dynamicTypeInputCount,
    fileOrHiddenInputCount,
    nativeTextareaLines,
    nativeSelectLines,
    dynamicComponentCount,
    staticRoleHits,
    teleportHits,
    inlineSvgHits,
  };
}

function scriptKindForFile(filePath: string, lang?: string): ts.ScriptKind {
  const ext = lang?.toLowerCase() ?? filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'tsx') return ts.ScriptKind.TSX;
  if (ext === 'jsx') return ts.ScriptKind.JSX;
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function analyzeScriptFragment(
  fileName: string,
  code: string,
  lineOffset: number,
  lang?: string,
): {
  readonly viewportSizeHits: readonly CandidateHit[];
  readonly globalListenerHits: readonly CandidateHit[];
} {
  const sourceFile = ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForFile(fileName, lang),
  );
  const viewportSizeHits: CandidateHit[] = [];
  const globalListenerHits: CandidateHit[] = [];

  const toLine = (pos: number): number =>
    lineOffset + sourceFile.getLineAndCharacterOfPosition(pos).line;

  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === 'window' || node.expression.text === 'globalThis') &&
      (node.name.text === 'innerHeight' || node.name.text === 'innerWidth')
    ) {
      viewportSizeHits.push({
        line: toLine(node.getStart(sourceFile)),
        detail: `${node.expression.text}.${node.name.text}`,
      });
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      (node.expression.expression.text === 'window' ||
        node.expression.expression.text === 'document') &&
      node.expression.name.text === 'addEventListener' &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      GLOBAL_INPUT_EVENTS.has(node.arguments[0].text)
    ) {
      globalListenerHits.push({
        line: toLine(node.getStart(sourceFile)),
        detail: `${node.expression.expression.text}.addEventListener('${node.arguments[0].text}')`,
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return { viewportSizeHits, globalListenerHits };
}

function maskCssCommentsPreservingLines(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, comment => comment.replace(/[^\n]/gu, ' '));
}

function lineNumberAtOffset(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function analyzeCssKeyframes(
  css: string,
  lineOffset: number,
): {
  readonly keyframeHits: readonly CandidateHit[];
  readonly entranceHits: readonly CandidateHit[];
} {
  const masked = maskCssCommentsPreservingLines(css);
  const keyframeHits: CandidateHit[] = [];
  const entranceHits: CandidateHit[] = [];
  const pattern = /@(?:-\w+-)?keyframes\s+([A-Za-z0-9_-]+)\s*\{/gu;

  for (const match of masked.matchAll(pattern)) {
    const startOffset = match.index;
    const name = match[1] ?? 'anonymous';
    const openBraceOffset = startOffset + match[0].length - 1;
    let depth = 1;
    let cursor = openBraceOffset + 1;
    while (cursor < masked.length && depth > 0) {
      const ch = masked.charCodeAt(cursor);
      if (ch === 123) depth += 1;
      else if (ch === 125) depth -= 1;
      cursor += 1;
    }
    const body = masked.slice(openBraceOffset + 1, Math.max(openBraceOffset + 1, cursor - 1));
    const line = lineOffset + lineNumberAtOffset(masked, startOffset) - 1;
    const hasOpacity = /(?:^|[;\s{])opacity\s*:/u.test(body);
    const hasTransform = /(?:^|[;\s{])transform\s*:/u.test(body);
    const hit: CandidateHit = { line, detail: `@keyframes ${name}` };
    keyframeHits.push(hit);
    if (hasOpacity && hasTransform) {
      entranceHits.push(hit);
    }
  }

  return { keyframeHits, entranceHits };
}

function buildPairedSummary(
  files: readonly string[],
  recordsByFile: ReadonlyMap<string, VueTemplateControlRecord>,
): AddedVuePairedControlSummary {
  let nativeButtonCount = 0;
  let nativeButtonFiles = 0;
  let sharedButtonPrimaryCount = 0;
  let sharedButtonFiles = 0;
  const sharedButtonByComponent: Record<string, number> = Object.fromEntries(
    SHARED_BUTTON_EXTENDED.map(name => [name, 0]),
  );

  let actionableInputCount = 0;
  let actionableInputFiles = 0;
  let dynamicTypeCount = 0;
  let fileOrHiddenCount = 0;
  let fileOrHiddenFiles = 0;
  let sharedInputCoreCount = 0;
  let sharedInputAllCount = 0;
  let sharedInputFiles = 0;
  const sharedInputByComponent: Record<string, number> = Object.fromEntries(
    SHARED_INPUT_ALL.map(name => [name, 0]),
  );

  let nativeTextareaCount = 0;
  let nativeTextareaFiles = 0;
  let sharedTextareaCount = 0;
  let sharedTextareaFiles = 0;

  let nativeSelectCount = 0;
  let nativeSelectFiles = 0;
  let sharedSelectCount = 0;
  let sharedSelectFiles = 0;

  let dynamicComponentCount = 0;
  let dynamicComponentFiles = 0;

  const filesWithNativeButtons: FileLineHits[] = [];
  const filesWithActionableInputs: FileLineHits[] = [];
  const filesWithNativeTextareas: FileLineHits[] = [];
  const filesWithNativeSelects: FileLineHits[] = [];

  for (const file of files) {
    const record = recordsByFile.get(file);
    if (!record) continue;

    if (record.nativeButtonLines.length > 0) {
      nativeButtonCount += record.nativeButtonLines.length;
      nativeButtonFiles += 1;
      filesWithNativeButtons.push({
        file,
        count: record.nativeButtonLines.length,
        lines: record.nativeButtonLines,
      });
    }

    let fileSharedButtonPrimary = 0;
    for (const name of SHARED_BUTTON_EXTENDED) {
      const count = record.tagCounts[name] ?? 0;
      sharedButtonByComponent[name] += count;
      if ((SHARED_BUTTON_PRIMARY as readonly string[]).includes(name)) {
        fileSharedButtonPrimary += count;
      }
    }
    if (fileSharedButtonPrimary > 0) {
      sharedButtonPrimaryCount += fileSharedButtonPrimary;
      sharedButtonFiles += 1;
    }

    if (record.actionableInputLines.length > 0) {
      actionableInputCount += record.actionableInputLines.length;
      actionableInputFiles += 1;
      dynamicTypeCount += record.dynamicTypeInputCount;
      filesWithActionableInputs.push({
        file,
        count: record.actionableInputLines.length,
        lines: record.actionableInputLines,
      });
    }
    if (record.fileOrHiddenInputCount > 0) {
      fileOrHiddenCount += record.fileOrHiddenInputCount;
      fileOrHiddenFiles += 1;
    }

    let fileSharedInputCore = 0;
    let fileSharedInputAll = 0;
    for (const name of SHARED_INPUT_ALL) {
      const count = record.tagCounts[name] ?? 0;
      sharedInputByComponent[name] += count;
      fileSharedInputAll += count;
      if ((SHARED_INPUT_CORE as readonly string[]).includes(name)) {
        fileSharedInputCore += count;
      }
    }
    sharedInputCoreCount += fileSharedInputCore;
    sharedInputAllCount += fileSharedInputAll;
    if (fileSharedInputCore > 0) {
      sharedInputFiles += 1;
    }

    if (record.nativeTextareaLines.length > 0) {
      nativeTextareaCount += record.nativeTextareaLines.length;
      nativeTextareaFiles += 1;
      filesWithNativeTextareas.push({
        file,
        count: record.nativeTextareaLines.length,
        lines: record.nativeTextareaLines,
      });
    }
    const customTextareaCount = record.tagCounts.CustomTextarea ?? 0;
    if (customTextareaCount > 0) {
      sharedTextareaCount += customTextareaCount;
      sharedTextareaFiles += 1;
    }

    if (record.nativeSelectLines.length > 0) {
      nativeSelectCount += record.nativeSelectLines.length;
      nativeSelectFiles += 1;
      filesWithNativeSelects.push({
        file,
        count: record.nativeSelectLines.length,
        lines: record.nativeSelectLines,
      });
    }
    const customSelectCount = record.tagCounts.CustomSelect ?? 0;
    if (customSelectCount > 0) {
      sharedSelectCount += customSelectCount;
      sharedSelectFiles += 1;
    }

    if (record.dynamicComponentCount > 0) {
      dynamicComponentCount += record.dynamicComponentCount;
      dynamicComponentFiles += 1;
    }
  }

  return {
    vueFileCount: files.length,
    button: {
      native: { count: nativeButtonCount, fileCount: nativeButtonFiles },
      shared: {
        count: sharedButtonPrimaryCount,
        fileCount: sharedButtonFiles,
        byComponent: sharedButtonByComponent,
      },
    },
    input: {
      nativeActionable: {
        count: actionableInputCount,
        fileCount: actionableInputFiles,
        dynamicTypeCount,
      },
      nativeFileOrHidden: {
        count: fileOrHiddenCount,
        fileCount: fileOrHiddenFiles,
      },
      shared: {
        count: sharedInputCoreCount,
        allSharedInputCount: sharedInputAllCount,
        fileCount: sharedInputFiles,
        byComponent: sharedInputByComponent,
      },
    },
    textarea: {
      native: { count: nativeTextareaCount, fileCount: nativeTextareaFiles },
      shared: { count: sharedTextareaCount, fileCount: sharedTextareaFiles },
    },
    select: {
      native: { count: nativeSelectCount, fileCount: nativeSelectFiles },
      shared: { count: sharedSelectCount, fileCount: sharedSelectFiles },
    },
    dynamicComponent: {
      count: dynamicComponentCount,
      fileCount: dynamicComponentFiles,
    },
    filesWithNativeButtons,
    filesWithActionableInputs,
    filesWithNativeTextareas,
    filesWithNativeSelects,
  };
}

function stripAddedFileLists(summary: AddedVuePairedControlSummary): VuePairedControlSummary {
  return {
    vueFileCount: summary.vueFileCount,
    button: summary.button,
    input: summary.input,
    textarea: summary.textarea,
    select: summary.select,
    dynamicComponent: summary.dynamicComponent,
  };
}

function emptyFileCandidateAnalysis(): FileCandidateAnalysis {
  return {
    hitsByCategory: {
      'native-button': [],
      'native-input': [],
      'native-textarea': [],
      'static-aria-role': [],
      teleport: [],
      'viewport-size': [],
      'global-input-listener': [],
      'inline-svg': [],
      keyframes: [],
    },
    entranceKeyframes: [],
  };
}

function analyzeChangedRendererFile(
  file: string,
  source: string | undefined,
  rev: 'base' | 'head',
  cachedVueRecord: VueTemplateControlRecord | undefined,
  cachedVueDescriptor: sfc.SFCDescriptor | undefined,
  parseErrors: FrontendParseError[],
): FileCandidateAnalysis {
  if (source === undefined) {
    return emptyFileCandidateAnalysis();
  }

  if (file.endsWith('.vue')) {
    const descriptor = cachedVueDescriptor ?? parseVueDescriptor(file, source, rev, parseErrors);
    const templateRecord =
      cachedVueRecord ??
      analyzeVueTemplate(descriptor.template?.ast as unknown as VueTemplateNode | undefined);

    const viewportSizeHits: CandidateHit[] = [];
    const globalListenerHits: CandidateHit[] = [];
    for (const block of [descriptor.script, descriptor.scriptSetup]) {
      if (!block?.content) continue;
      const analyzed = analyzeScriptFragment(
        file,
        block.content,
        block.loc.start.line,
        block.lang,
      );
      viewportSizeHits.push(...analyzed.viewportSizeHits);
      globalListenerHits.push(...analyzed.globalListenerHits);
    }

    const keyframeHits: CandidateHit[] = [];
    const entranceKeyframes: CandidateHit[] = [];
    for (const styleBlock of descriptor.styles) {
      if (!styleBlock.content) continue;
      const analyzed = analyzeCssKeyframes(styleBlock.content, styleBlock.loc.start.line);
      keyframeHits.push(...analyzed.keyframeHits);
      entranceKeyframes.push(...analyzed.entranceHits);
    }

    return {
      hitsByCategory: {
        'native-button': templateRecord.nativeButtonLines.map(line => ({ line })),
        'native-input': templateRecord.actionableInputLines.map(line => ({ line })),
        'native-textarea': templateRecord.nativeTextareaLines.map(line => ({ line })),
        'static-aria-role': templateRecord.staticRoleHits,
        teleport: templateRecord.teleportHits,
        'viewport-size': viewportSizeHits,
        'global-input-listener': globalListenerHits,
        'inline-svg': templateRecord.inlineSvgHits,
        keyframes: keyframeHits,
      },
      entranceKeyframes,
    };
  }

  if (file.endsWith('.css')) {
    const { keyframeHits, entranceHits } = analyzeCssKeyframes(source, 1);
    return {
      hitsByCategory: {
        ...emptyFileCandidateAnalysis().hitsByCategory,
        keyframes: keyframeHits,
      },
      entranceKeyframes: entranceHits,
    };
  }

  if (RENDERER_SCRIPT_ONLY.test(file)) {
    const { viewportSizeHits, globalListenerHits } = analyzeScriptFragment(file, source, 1);
    return {
      hitsByCategory: {
        ...emptyFileCandidateAnalysis().hitsByCategory,
        'viewport-size': viewportSizeHits,
        'global-input-listener': globalListenerHits,
      },
      entranceKeyframes: [],
    };
  }

  return emptyFileCandidateAnalysis();
}

const CATEGORY_METADATA: readonly {
  readonly id: FrontendCandidateCategoryId;
  readonly label: string;
}[] = [
  { id: 'native-button', label: '原生 <button>' },
  { id: 'native-input', label: '原生 <input>（不含 file/hidden）' },
  { id: 'native-textarea', label: '原生 <textarea>' },
  { id: 'static-aria-role', label: '模板静态 ARIA role' },
  { id: 'teleport', label: '<Teleport>' },
  { id: 'viewport-size', label: 'window.innerHeight / innerWidth' },
  { id: 'global-input-listener', label: '全局键盘 / 指针事件监听' },
  { id: 'inline-svg', label: '模板内联 <svg>' },
  { id: 'keyframes', label: '样式 @keyframes' },
];

function collectSnapshotVueRecords(
  snapshot: GitTreeSnapshot,
  rev: 'base' | 'head',
  parseErrors: FrontendParseError[],
): {
  readonly vueFiles: readonly string[];
  readonly records: ReadonlyMap<string, VueTemplateControlRecord>;
  readonly descriptors: ReadonlyMap<string, sfc.SFCDescriptor>;
} {
  const vueFiles = snapshot.listFiles(isProductionRendererVueFile);
  const sources = snapshot.readTexts(vueFiles);
  const records = new Map<string, VueTemplateControlRecord>();
  const descriptors = new Map<string, sfc.SFCDescriptor>();

  for (const file of vueFiles) {
    const source = sources.get(file);
    if (source === undefined) continue;
    const descriptor = parseVueDescriptor(file, source, rev, parseErrors);
    descriptors.set(file, descriptor);
    records.set(
      file,
      analyzeVueTemplate(descriptor.template?.ast as unknown as VueTemplateNode | undefined),
    );
  }

  return { vueFiles, records, descriptors };
}

export function collectFrontendReuseCandidates(
  context: ReuseCandidateGitContext,
): FrontendReuseCandidatesReport {
  const parseErrors: FrontendParseError[] = [];
  const baseVue = collectSnapshotVueRecords(context.base, 'base', parseErrors);
  const headVue = collectSnapshotVueRecords(context.head, 'head', parseErrors);

  const baseVueSet = new Set(baseVue.vueFiles);
  const addedVueFileList = headVue.vueFiles.filter(file => !baseVueSet.has(file));

  const basePaired = stripAddedFileLists(buildPairedSummary(baseVue.vueFiles, baseVue.records));
  const headPaired = stripAddedFileLists(buildPairedSummary(headVue.vueFiles, headVue.records));
  const addedPaired = buildPairedSummary(addedVueFileList, headVue.records);

  const diff = context.diffFiles(isProductionRendererFile);
  const addedSet = new Set(diff.added);
  const baseTexts = context.base.readTexts([...diff.modified, ...diff.deleted]);
  const headTexts = context.head.readTexts([...diff.added, ...diff.modified]);

  const baseAnalyses = new Map<string, FileCandidateAnalysis>();
  const headAnalyses = new Map<string, FileCandidateAnalysis>();

  for (const file of diff.changed) {
    baseAnalyses.set(
      file,
      analyzeChangedRendererFile(
        file,
        baseTexts.get(file),
        'base',
        baseVue.records.get(file),
        baseVue.descriptors.get(file),
        parseErrors,
      ),
    );
    headAnalyses.set(
      file,
      analyzeChangedRendererFile(
        file,
        headTexts.get(file),
        'head',
        headVue.records.get(file),
        headVue.descriptors.get(file),
        parseErrors,
      ),
    );
  }

  const netIncreaseCandidates = {} as Record<
    FrontendCandidateCategoryId,
    FrontendCandidateCategorySummary
  >;

  for (const { id, label } of CATEGORY_METADATA) {
    let changedFileBaseCount = 0;
    let changedFileHeadCount = 0;
    let netIncreaseTotal = 0;
    const filesWithNetIncrease: ChangedFileCandidateEntry[] = [];

    for (const file of diff.changed) {
      const baseHits = baseAnalyses.get(file)?.hitsByCategory[id] ?? [];
      const headHits = headAnalyses.get(file)?.hitsByCategory[id] ?? [];
      changedFileBaseCount += baseHits.length;
      changedFileHeadCount += headHits.length;
      if (headHits.length > baseHits.length) {
        const netIncrease = headHits.length - baseHits.length;
        netIncreaseTotal += netIncrease;
        const details = headHits.flatMap(hit => (hit.detail ? [hit.detail] : []));
        filesWithNetIncrease.push({
          file,
          status: addedSet.has(file) ? 'added' : 'modified',
          baseCount: baseHits.length,
          headCount: headHits.length,
          netIncrease,
          headLines: headHits.map(hit => hit.line),
          ...(details.length > 0 ? { details: [...new Set(details)] } : {}),
        });
      }
    }

    netIncreaseCandidates[id] = {
      category: id,
      label,
      changedFileBaseCount,
      changedFileHeadCount,
      netDelta: changedFileHeadCount - changedFileBaseCount,
      netIncreaseTotal,
      filesWithNetIncrease,
    };
  }

  const entranceKeyframeNetIncreases: ChangedFileCandidateEntry[] = [];
  for (const file of diff.changed) {
    const baseEntrance = baseAnalyses.get(file)?.entranceKeyframes ?? [];
    const headEntrance = headAnalyses.get(file)?.entranceKeyframes ?? [];
    if (headEntrance.length > baseEntrance.length) {
      const details = headEntrance.flatMap(hit => (hit.detail ? [hit.detail] : []));
      entranceKeyframeNetIncreases.push({
        file,
        status: addedSet.has(file) ? 'added' : 'modified',
        baseCount: baseEntrance.length,
        headCount: headEntrance.length,
        netIncrease: headEntrance.length - baseEntrance.length,
        headLines: headEntrance.map(hit => hit.line),
        ...(details.length > 0 ? { details: [...new Set(details)] } : {}),
      });
    }
  }

  return {
    pairedControls: {
      base: basePaired,
      head: headPaired,
      addedVueFiles: addedPaired,
    },
    netIncreaseCandidates,
    entranceKeyframeNetIncreases,
    parseErrors,
  };
}

export function formatFrontendReuseCandidatesSection(
  report: FrontendReuseCandidatesReport,
): string[] {
  const { base, head, addedVueFiles } = report.pairedControls;
  const lines: string[] = [
    '## 前端组件成对采用计数（apps/renderer 与官方插件 src/renderer 生产 .vue）',
    '',
    `| 指标 | 旧树（${base.vueFileCount} 个 .vue） | 新树（${head.vueFileCount} 个 .vue） | 新增文件（${addedVueFiles.vueFileCount} 个 .vue） |`,
    '| --- | ---: | ---: | ---: |',
    `| 原生 button | ${base.button.native.count}（${base.button.native.fileCount} 文件） | ${head.button.native.count}（${head.button.native.fileCount} 文件） | ${addedVueFiles.button.native.count}（${addedVueFiles.button.native.fileCount} 文件） |`,
    `| BaseButton + IconButton + ToolbarButton | ${base.button.shared.count} | ${head.button.shared.count} | ${addedVueFiles.button.shared.count} |`,
    `| 原生 input（不含 file/hidden） | ${base.input.nativeActionable.count} | ${head.input.nativeActionable.count} | ${addedVueFiles.input.nativeActionable.count} |`,
    `| 合法原生 input（file/hidden） | ${base.input.nativeFileOrHidden.count} | ${head.input.nativeFileOrHidden.count} | ${addedVueFiles.input.nativeFileOrHidden.count} |`,
    `| 共享输入组件（核心 6 类 / 含行内与密文 8 类） | ${base.input.shared.count} / ${base.input.shared.allSharedInputCount} | ${head.input.shared.count} / ${head.input.shared.allSharedInputCount} | ${addedVueFiles.input.shared.count} / ${addedVueFiles.input.shared.allSharedInputCount} |`,
    `| 原生 textarea / CustomTextarea | ${base.textarea.native.count} / ${base.textarea.shared.count} | ${head.textarea.native.count} / ${head.textarea.shared.count} | ${addedVueFiles.textarea.native.count} / ${addedVueFiles.textarea.shared.count} |`,
    `| 原生 select / CustomSelect | ${base.select.native.count} / ${base.select.shared.count} | ${head.select.native.count} / ${head.select.shared.count} | ${addedVueFiles.select.native.count} / ${addedVueFiles.select.shared.count} |`,
    `| 动态组件 <component :is> | ${base.dynamicComponent.count} | ${head.dynamicComponent.count} | ${addedVueFiles.dynamicComponent.count} |`,
    '',
  ];

  if (addedVueFiles.filesWithNativeButtons.length > 0) {
    lines.push('### 新增 .vue 文件中的原生 <button> 位置');
    for (const item of addedVueFiles.filesWithNativeButtons) {
      lines.push(`- ${item.file}（${item.count} 处，行 ${item.lines.join(', ')}）`);
    }
    lines.push('');
  }

  lines.push('## 前端改动文件净增候选');
  lines.push('');
  for (const { id } of CATEGORY_METADATA) {
    const summary = report.netIncreaseCandidates[id];
    lines.push(
      `### ${summary.label}：改动文件 ${summary.changedFileBaseCount} → ${summary.changedFileHeadCount}（净变化 ${summary.netDelta >= 0 ? `+${summary.netDelta}` : summary.netDelta}，单文件净增合计 +${summary.netIncreaseTotal}）`,
    );
    if (summary.filesWithNetIncrease.length === 0) {
      lines.push('- 无新增文件命中。');
    } else {
      for (const entry of summary.filesWithNetIncrease) {
        const detailSuffix = entry.details?.length ? ` [${entry.details.join(', ')}]` : '';
        lines.push(
          `- [${entry.status}] ${entry.file}: ${entry.baseCount} → ${entry.headCount} (+${entry.netIncrease}, 行 ${entry.headLines.join(', ')})${detailSuffix}`,
        );
      }
    }
    lines.push('');
  }

  if (report.entranceKeyframeNetIncreases.length > 0) {
    lines.push('### 同时含 opacity 与 transform 的入场类 @keyframes 净增');
    for (const entry of report.entranceKeyframeNetIncreases) {
      const detailSuffix = entry.details?.length ? ` [${entry.details.join(', ')}]` : '';
      lines.push(
        `- [${entry.status}] ${entry.file}: ${entry.baseCount} → ${entry.headCount} (+${entry.netIncrease}, 行 ${entry.headLines.join(', ')})${detailSuffix}`,
      );
    }
    lines.push('');
  }

  if (report.parseErrors.length > 0) {
    lines.push('### 前端解析告警');
    for (const err of report.parseErrors) {
      lines.push(`- [${err.rev}] ${err.file}: ${err.message}`);
    }
    lines.push('');
  }

  return lines;
}
