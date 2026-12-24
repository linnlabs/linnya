import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import {
  collectSharedImplementationEntries,
  compareSharedImplementations,
  countSharedImplementationHits,
  formatSharedImplementationBaseline,
  parseSharedImplementationBaseline,
} from '../guards/shared-implementations-ratchet';
import { SHARED_IMPLEMENTATION_RULES } from '../guards/shared-implementations/definitions/sharedImplementationRules';

describe('共享实现棘轮', () => {
  it.each([
    ['apps/renderer/domains/editor/ui/Panel.vue', "node.closest('.editor-shell')", 'EDITOR-scroll-root'],
    ['apps/renderer/domains/editor/features/outline/position.ts', 'node.closest<HTMLElement>(".editor-shell")', 'EDITOR-scroll-root'],
    ['packages/plugins/slides/src/backend/engine/Compiler.ts', 'const imgOpts: PptxGenJS.ImageProps = {};', 'SLIDES-image-props'],
    ['packages/plugins/slides/src/backend/engine/Compiler.ts', 'private buildGroupTransform(group, parent) {}', 'SLIDES-freeform-transform'],
    ['packages/plugins/slides/src/renderer/features/other/registry.ts', 'function waitForConsumer(pending, signal) {}', 'SLIDES-resource-consumer'],
    ['packages/plugins/slides/src/backend/features/other/diff.ts', 'function diffPresentationSources(input) {}', 'TEXT-diff-core'],
    ['src/shared/utils/diff.ts', 'function computePlainTextDiff(a, b) {}', 'TEXT-diff-core'],
    ['apps/renderer/shared/utils/textUnits.ts', 'function countTextUnitsZhEn(text) {}', 'SCHEMAS-text-units'],
    ['src/shared/utils/refIdGenerator.ts', 'function hashToBase62(hash) {}', 'SCHEMAS-block-reference'],
    ['apps/renderer/domains/editor/functions/parse.ts', 'function assertNodeJson(value) {}', 'MARKDOWN-strict-json'],
    ['apps/renderer/domains/editor/features/SlashMenu/functions/matchSlashMenuItem.ts', "import { pinyin } from 'pinyin-pro';", 'RENDERER-text-search'],
    ['packages/renderer-ui/src/features/select-menu/functions/filterSelectOptions.ts', 'function matchesSearchQuery(fields, query) {}', 'RENDERER-text-search'],
    ['packages/schemas/src/x.ts', 'const name = z\n  .string()\n  .trim()\n  .nonempty();', 'SCHEMAS-scalar-schemas'],
    ['packages/schemas/src/x.ts', 'const size = z.int().nonnegative().nullable();', 'SCHEMAS-scalar-schemas'],
    ['packages/schemas/src/x.ts', "z.string().refine(\n  text => text.trim().length > 0,\n  'String must contain non-whitespace content',\n)", 'SCHEMAS-scalar-schemas'],
    ['packages/schemas/src/x.ts', 'const code = z.number().int().min(0).max(255);', 'SCHEMAS-scalar-schemas'],
  ])('阻止 %s 恢复已经迁走的规则', (file, source, ruleId) => {
    expect(countSharedImplementationHits(file, source)).toMatchObject([{ ruleId, count: 1 }]);
  });

  it('Slides 的共享 owner 与 OOXML parser 变换不会被误判', () => {
    expect(countSharedImplementationHits('packages/plugins/slides/src/renderer/shared/renderResourceCache.ts', 'function waitForResourceConsumer(pending, signal) {}')).toEqual([]);
    expect(countSharedImplementationHits('packages/plugins/slides/src/backend/engine/parser/xml/GeometryParser.ts', 'export function buildGroupTransform(xfrm, parent) {}')).toEqual([]);
  });

  it('报错内容或顺序与共用校验不同的写法不算重复', () => {
    expect(countSharedImplementationHits('packages/schemas/src/x.ts', "z.string().max(200).refine(text => text.trim().length > 0, 'String must contain non-whitespace content')")).toEqual([]);
    expect(countSharedImplementationHits('packages/schemas/src/x.ts', 'z.int().min(1).max(12)')).toEqual([]);
  });

  it('合同 declare 和共享 owner 不算第二份运行实现', () => {
    expect(countSharedImplementationHits('packages/plugin-host-contract/renderer/refId.ts', 'export declare function normalizeRef(ref: string): string;')).toEqual([]);
    expect(countSharedImplementationHits('packages/schemas/src/text-units.ts', 'function countTextUnitsZhEn(text) {}')).toEqual([]);
  });
  it('文件大小只能定义在本地化 owner，业务未知值包装可保留', () => {
    const source = 'function formatFileSize(bytes: number) { return String(bytes); }';
    expect(countSharedImplementationHits('apps/renderer/domains/x/presentation.ts', source))
      .toMatchObject([{ ruleId: 'LOCALIZATION-byte-size', count: 1 }]);
    expect(countSharedImplementationHits('apps/renderer/app/localization/functions/formatStorageBytes.ts', source)).toEqual([]);
    expect(countSharedImplementationHits('apps/renderer/domains/x/presentation.ts', 'function formatImageFileSize(bytes) { return bytes < 0 ? "unknown" : formatStorageBytes(bytes, locale); }')).toEqual([]);
  });
  it('共享位置以外的本地定义算命中，共享位置自己不算', () => {
    const source = 'function isRecord(value: unknown): value is Record<string, unknown> {\n  return true;\n}\n';
    expect(countSharedImplementationHits('src/domains/x/readX.ts', source))
      .toEqual([{ ruleId: 'FOUNDATION-is-record', file: 'src/domains/x/readX.ts', count: 1 }]);
    expect(countSharedImplementationHits('packages/foundation/src/isRecord.ts', source)).toEqual([]);
  });

  it('同名宽松对象判断也只允许共享 owner 定义', () => {
    const source = 'function isObjectLike(value: unknown) { return typeof value === "object" && value !== null; }';
    expect(countSharedImplementationHits('src/features/x/read.ts', source)).toMatchObject([{ ruleId: 'FOUNDATION-object-like', count: 1 }]);
    expect(countSharedImplementationHits('packages/foundation/src/isObjectLike.ts', source)).toEqual([]);
  });

  it('调用共享实现、名字只是前缀相同的都不算', () => {
    const source = [
      "import { isRecord, clamp, sleep } from '@linnya/foundation';",
      'const delay = Math.max(a - b, 0);',
      'const clamp = id === "name" ? clampNameWidth : clampColumnWidth;',
      'function clampColumnWidth(width: number) { return clamp(width, 80, 600); }',
      'if (isRecord(value)) await sleep(10);',
    ].join('\n');
    expect(countSharedImplementationHits('src/domains/x/readX.ts', source)).toEqual([]);
  });

  it('时间显示规则只管界面，且不管本地化自己', () => {
    const source = "const text = new Intl.DateTimeFormat(locale).format(date);\n";
    expect(countSharedImplementationHits('apps/renderer/domains/x/ui/X.vue', source)).toHaveLength(1);
    expect(countSharedImplementationHits('apps/renderer/app/localization/vue/useHistoryTime.ts', source)).toEqual([]);
    expect(countSharedImplementationHits('src/domains/x/formatX.ts', source)).toEqual([]);
  });

  it('只拦同体错误转换函数，不扩展到内联表达式或业务错误规则', () => {
    const file = 'src/features/x/failure.ts';
    const body = 'function getErrorMessage(error: unknown): string {\n return error instanceof Error ? error.message : String(error);\n}';
    expect(countSharedImplementationHits(file, body)).toMatchObject([{ ruleId: 'FOUNDATION-error-to-string', count: 1 }]);
    expect(countSharedImplementationHits(file, 'const diagnostic = error instanceof Error ? error.message : String(error);')).toEqual([]);
    expect(countSharedImplementationHits(file, 'function getErrorMessage(error: unknown): string { return error instanceof Error ? error.message : "unknown"; }')).toEqual([]);
    expect(countSharedImplementationHits('packages/foundation/src/errorToString.ts', body)).toEqual([]);
  });

  it('只许减少：新增报 expanded，减少报 reduced，基线可往返', () => {
    const baseline = parseSharedImplementationBaseline(formatSharedImplementationBaseline([
      { ruleId: 'FOUNDATION-clamp', file: 'a.ts', count: 2 },
      { ruleId: 'FOUNDATION-sleep', file: 'b.ts', count: 1 },
    ]));
    const diff = compareSharedImplementations([
      { ruleId: 'FOUNDATION-clamp', file: 'a.ts', count: 1 },
      { ruleId: 'FOUNDATION-is-record', file: 'c.ts', count: 1 },
    ], baseline);
    expect(diff.expanded).toEqual([{ ruleId: 'FOUNDATION-is-record', file: 'c.ts', count: 1 }]);
    expect(diff.reduced).toEqual([
      { ruleId: 'FOUNDATION-clamp', file: 'a.ts', count: 1 },
      { ruleId: 'FOUNDATION-sleep', file: 'b.ts', count: 0 },
    ]);
  });
});

describe('全局通知和复制反馈', () => {
  const domain = 'apps/renderer/domains/editor/ui/Panel';
  const plugin = 'packages/plugins/example/src/renderer/Panel';
  it.each([
    [`${domain}.vue`, '<template><NotificationBar visible /></template>', 'notification-bar'],
    [`${plugin}.vue`, '<notification-bar :message="text" />', 'notification-bar'],
    [`${domain}.ts`, 'return h(NotificationBar, options)', 'notification-bar'],
    [`${domain}.vue`, '<template><div class="panel-toast">{{ text }}</div></template>', 'notification-style'],
    [`${plugin}.css`, '.export-toast { bottom: 1rem; }', 'notification-style'],
    [`${domain}.vue`, '<style>.my-notification {\n position: fixed; }</style>', 'notification-style'],
    [`${domain}.js`, `window.__APP_NOTIFICATION_STORE__?.show(text, 'error', notice.duration)`, 'notification-duration'],
    [`${domain}.js`, `const { show: tell } = useNotificationStore(); tell(text, 'error', 3000)`, 'notification-duration'],
    [`${plugin}.js`, `import { showWorkspaceNotification as tell } from '@plugin/renderer/workspaceRuntime'; tell(text, 'error', 1000)`, 'notification-duration'],
    [`${domain}.js`, `const n = useNotificationStore(); n.show(t('key', { n: 3 }), 'error', 0)`, 'notification-duration'],
    [`${domain}.vue`, `<script setup>notifications.show(\n text, 'warning', detailed ? 8000 : 3000)\n</script>`, 'notification-duration'],
    [`${plugin}.js`, `showWorkspaceNotification(text, 'info', 2_000)`, 'notification-duration'],
    [`${plugin}.ts`, `showWorkspaceNotification(text, 'info', { durationMs: delay })`, 'notification-duration'],
    [`${domain}.ts`, `useNotificationStore().show(text, 'info', result.durationMs)`, 'notification-duration'],
    [`${domain}.js`, 'timer.start(() => { copied.value = false }, 1500)', 'copy-feedback'],
    [`${plugin}.vue`, '<script setup>copiedReset.start(reset, 1600)</script>', 'copy-feedback'],
    [`${domain}.ts`, 'showCopied(true, 2_000)', 'copy-feedback'],
    [`${domain}.ts`, `showFeedback('copied', 1500)`, 'copy-feedback'],
  ])('阻止 %s 内的 %s', (file, source, id) => {
    expect(countSharedImplementationHits(file, source)).toEqual([{ file, ruleId: `RENDERER-${id}`, count: 1 }]);
  });

  it.each([
    ['apps/renderer/app/notification/ui/GlobalNotificationBar.vue', '<NotificationBar />'],
    [`${domain}.vue`, '<template><p role="alert" class="form-error"/><span class="run-notice"/></template>'],
    [`${plugin}.css`, '.run-notice { position: relative; }'],
    [`${domain}.js`, `notifications.show(t('editor.toast.saved', { count: 1000 }), 'info', { action: { label, onClick: () => open(3000) } })`],
    [`${domain}.ts`, `showWorkspaceNotification(text, 'error', { persistent: true }); preview.show(a, b, 3000)`],
    [`${plugin}.vue`, `<script setup>const copy = useCopyFeedback(false); copy.show(true); timer.start(refresh, 2000)</script>`],
  ])('允许 %s 内的共享调用和局部状态 %s', (file, source) => {
    expect(countSharedImplementationHits(file, source)).toEqual([]);
  });
});

describe('颜色公式只放在 @linnya/color-core', () => {
  const outside = 'packages/plugins/slides/src/backend/engine/quality/someNewColorCheck.ts';
  const owner = 'packages/color-core/src/functions/colorSpace.ts';

  it.each([
    ['sRGB 线性化常量', 'return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;', 'COLOR-srgb-transfer'],
    ['近似 gamma 线性化', 'const linear = Math.pow(channel / 255, 2.2);', 'COLOR-srgb-transfer'],
    ['Rec.709 明度系数', 'const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;', 'COLOR-luminance-weights'],
    ['Rec.601 明度系数', 'const luma = 0.299 * r + 0.587 * g + 0.114 * b;', 'COLOR-luminance-weights'],
    ['OKLab 矩阵', 'const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);', 'COLOR-space-constants'],
    ['截短小数位的 OKLab 矩阵', 'const a = 1.977998 * l - 2.428592 * m + 0.450593 * s;', 'COLOR-space-constants'],
    ['CIELab 白点', 'const xn = 95.047;', 'COLOR-space-constants'],
    ['色觉异常矩阵', 'const row = [0.152286, 1.052583, -0.204868];', 'COLOR-space-constants'],
    ['HSL 转换函数', 'function rgbToHsl(r: number, g: number, b: number) { return [0, 0, 0]; }', 'COLOR-hue-math'],
    ['反向 HSV 转换', 'export const hsvToRgb = (h: number, s: number, v: number) => [h, s, v];', 'COLOR-hue-math'],
    ['OKLab 到 OKLCH 的色相', 'const hue = Math.atan2(lab.b, lab.a) * 180 / Math.PI;', 'COLOR-hue-math'],
    ['色相圆形平均', 'const mean = Math.atan2(sumSin, sumCos);', 'COLOR-hue-math'],
    ['ΔE 函数', 'function deltaE76(left: Lab, right: Lab): number { return 0; }', 'COLOR-delta-e'],
    ['Lab 欧氏距离', 'return Math.sqrt(dL * dL + da * da + db * db);', 'COLOR-delta-e'],
  ])('新代码里出现%s算新增存量', (_name, source, ruleId) => {
    expect(countSharedImplementationHits(outside, source)).toEqual([{ ruleId, file: outside, count: 1 }]);
  });

  it('color-core 自己不受限', () => {
    const sources = [
      'return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;',
      'return 0.2126 * red + 0.7152 * green + 0.0722 * blue;',
      'const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green);',
      'function rgbToHsl(r: number, g: number, b: number) {}',
      'const hue = Math.atan2(color.b, color.a);',
      'function deltaEOK(left: Oklab, right: Oklab): number { return 0; }',
    ];
    for (const source of sources) {
      expect(countSharedImplementationHits(owner, source)).toEqual([]);
    }
  });

  it('注释里写公式出处、调用 color-core、无关的几何与尺寸都不算', () => {
    const source = [
      ' * 去色取 Rec.709 权重 0.2126R + 0.7152G + 0.0722B',
      '// sRGB 阈值 0.04045 与 1.055',
      "import { rgbToOklch, relativeLuminance, deltaEOK } from '@linnya/color-core';",
      'export function toOklch(rgb: RgbColor): Oklch { return rgbToOklch([rgb.r, rgb.g, rgb.b]); }',
      'export const ConstraintDeltaEvidenceSchema = z.object({});',
      'const rotation = Math.atan2(end.y - origin.y, end.x - origin.x) * 180 / Math.PI;',
      'createImage({ width: 1.8, height: 2.4, maskShape: arch(1.8, 2.4) });',
      'const eased = Math.pow(progress, 3);',
    ].join('\n');
    expect(countSharedImplementationHits(outside, source)).toEqual([]);
  });

  it('新增一处颜色公式时棘轮判定为新增，门禁会失败', () => {
    const baseline = parseSharedImplementationBaseline(fs.readFileSync('.baseline/shared-implementations.txt', 'utf8'));
    const added = countSharedImplementationHits(outside, 'const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;');
    expect(compareSharedImplementations(added, baseline).expanded).toEqual([
      { ruleId: 'COLOR-luminance-weights', file: outside, count: 1 },
    ]);
  });

  it('当前仓库的颜色公式与 baseline 精确一致，没有 color-core 以外的新增', () => {
    const baseline = parseSharedImplementationBaseline(fs.readFileSync('.baseline/shared-implementations.txt', 'utf8'));
    const diff = compareSharedImplementations(collectSharedImplementationEntries(), baseline);
    expect(diff.expanded.filter(entry => entry.ruleId.startsWith('COLOR-'))).toEqual([]);
  }, 30_000);
});

describe('Foundation 原语结构门禁与历史回归', () => {
  const outsideTs = 'src/domains/example/functions/helper.ts';
  const outsideVue = 'apps/renderer/domains/example/ui/HelperView.vue';
  const useByRuleId = new Map(SHARED_IMPLEMENTATION_RULES.map(rule => [rule.id, rule.use]));

  it.each([
    [
      '换名 isRecord',
      outsideTs,
      'function isJsonRecord(value: unknown): value is Record<string, unknown> {\n  return typeof value === "object" && value !== null && !Array.isArray(value);\n}',
      'FOUNDATION-is-record',
      '@linnya/foundation',
    ],
    [
      '换名 isObjectLike（含收窄类型谓词）',
      outsideTs,
      'function isToolExecutionContext(value: unknown): value is { id: string } {\n  return typeof value === "object" && value !== null;\n}',
      'FOUNDATION-object-like',
      '@linnya/foundation',
    ],
    [
      'Vue script setup 内换名对象判断',
      outsideVue,
      '<template><div /></template>\n<script setup lang="ts">\nconst isObjectRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;\n</script>\n',
      'FOUNDATION-object-like',
      'isObjectLike',
    ],
    [
      '换名 clamp（外层 Math.max）',
      outsideTs,
      'export function clampStageZoom(percent: number): number {\n  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, percent));\n}',
      'FOUNDATION-clamp',
      'clamp(value, min, max)',
    ],
    [
      '换名 clamp（字面量有序上下界）',
      outsideTs,
      'function clampRatio(v: number): number {\n  return Math.min(1, Math.max(0, v));\n}',
      'FOUNDATION-clamp',
      'clamp(value, min, max)',
    ],
    [
      '换名 sleep（带参数）',
      outsideTs,
      'const waitMilliseconds = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));',
      'FOUNDATION-sleep',
      'sleep(milliseconds)',
    ],
    [
      '换名 sleep（固定业务时长）',
      outsideTs,
      'function waitDefaultDelay(): Promise<void> {\n  return new Promise(resolve => { globalThis.setTimeout(resolve, DEFAULT_DELAY_MS); });\n}',
      'FOUNDATION-sleep',
      'sleep(milliseconds)',
    ],
    [
      '换名 errorToString',
      outsideTs,
      'function toFailureText(err: unknown): string {\n  return err instanceof Error ? err.message : String(err);\n}',
      'FOUNDATION-error-to-string',
      'errorToString',
    ],
  ])('拦截%s并给出可执行的委托替换指引', (_label, file, source, expectedRuleId, expectedHint) => {
    expect(countSharedImplementationHits(file, source)).toEqual([
      { ruleId: expectedRuleId, file, count: 1 },
    ]);
    expect(useByRuleId.get(expectedRuleId)).toContain(expectedHint);
  });

  it('带更窄领域类型谓词或业务常量但委托调用 Foundation 原语的外层包装通过', () => {
    const delegatedSource = [
      "import { clamp, errorToString, isObjectLike, isRecord, sleep } from '@linnya/foundation';",
      'interface ToolExecutionContext { readonly runId: string }',
      'function isToolExecutionContext(value: unknown): value is ToolExecutionContext {',
      '  return isObjectLike(value);',
      '}',
      'function isPayloadRecord(value: unknown): value is { readonly ok: boolean } {',
      '  return isRecord(value);',
      '}',
      'function clampSidebarWidth(width: number): number {',
      '  return clamp(width, 180, 480);',
      '}',
      'function waitRetryBackoff(): Promise<void> {',
      '  return sleep(250);',
      '}',
      'function formatDiagnosticError(error: unknown): string {',
      '  return errorToString(error);',
      '}',
    ].join('\n');
    expect(countSharedImplementationHits(outsideTs, delegatedSource)).toEqual([]);
  });

  it('反向区间 min/max、可取消等待、返回 Error 的 toError、属性字段检查与兜底文案不误报', () => {
    const validDistinctSemantics = [
      // 反向嵌套：当 min > max 时返回 max，与 clamp(value, min, max) 返回 min 不同
      'function clampLegacyOrder(v: number, min: number, max: number): number {',
      '  return Math.min(max, Math.max(min, v));',
      '}',
      'function reversedBoundsLiteral(v: number): number {',
      '  return Math.min(2, Math.max(10, v));',
      '}',
      // 可取消等待（AbortSignal + clearTimeout）
      'function cancellableWait(ms: number, signal: AbortSignal): Promise<void> {',
      '  return new Promise((resolve, reject) => {',
      '    const timer = setTimeout(resolve, ms);',
      '    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });',
      '  });',
      '}',
      // 返回 Error 实例而非字符串
      'function toError(err: unknown): Error {',
      '  return err instanceof Error ? err : new Error(String(err));',
      '}',
      // 带默认文案兜底
      'function describeUserError(err: unknown): string {',
      '  return err instanceof Error && err.message ? err.message : "操作失败";',
      '}',
      // 检查入参子属性而非入参本身
      'const hasBlockObject = (entry: { block?: unknown }): boolean => typeof entry.block === "object" && entry.block !== null;',
    ].join('\n');
    expect(countSharedImplementationHits(outsideTs, validDistinctSemantics)).toEqual([]);
  });

  it('同一函数定义同时命中名字规则与结构规则时只计一次（含同名异体 isRecord）', () => {
    expect(
      countSharedImplementationHits(
        outsideTs,
        'function isRecord(value: unknown): value is Record<string, unknown> {\n  return typeof value === "object" && value !== null && !Array.isArray(value);\n}',
      ),
    ).toEqual([{ ruleId: 'FOUNDATION-is-record', file: outsideTs, count: 1 }]);

    // 同名异体（名字为 isRecord 但函数体接受数组）只算一条，不重复叠加 FOUNDATION-object-like
    expect(
      countSharedImplementationHits(
        outsideTs,
        'function isRecord(value: unknown): value is Record<string, unknown> {\n  return typeof value === "object" && value !== null;\n}',
      ),
    ).toEqual([{ ruleId: 'FOUNDATION-is-record', file: outsideTs, count: 1 }]);

    expect(
      countSharedImplementationHits(
        outsideTs,
        'const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));',
      ),
    ).toEqual([{ ruleId: 'FOUNDATION-clamp', file: outsideTs, count: 1 }]);

    expect(
      countSharedImplementationHits(
        outsideTs,
        'const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));',
      ),
    ).toEqual([{ ruleId: 'FOUNDATION-sleep', file: outsideTs, count: 1 }]);
  });

  it('全仓共享实现基线精确对齐且 Foundation 原语存量不超过 47 处', () => {
    const baseline = parseSharedImplementationBaseline(
      fs.readFileSync('.baseline/shared-implementations.txt', 'utf8'),
    );
    const current = collectSharedImplementationEntries();
    const diff = compareSharedImplementations(current, baseline);
    expect(diff.expanded).toEqual([]);
    expect(diff.reduced).toEqual([]);

    const foundationTotal = baseline
      .filter(entry => entry.ruleId.startsWith('FOUNDATION-'))
      .reduce((sum, entry) => sum + entry.count, 0);
    expect(foundationTotal).toBeGreaterThan(0);
    expect(foundationTotal).toBeLessThanOrEqual(47);
  }, 30_000);

  it('历史会话子目录准入重复样本（c57587bc5 前后）由专项规则精确检出 1+1 与 0+0', () => {
    const hasCommit =
      spawnSync('git', ['rev-parse', '--verify', 'c57587bc5^{commit}'], { stdio: 'ignore' })
        .status === 0;
    if (!hasCommit) return;

    const imageFile =
      'src/app-hosts/linnya/application/core-cli/orchestration/conversationImageFiles.ts';
    const pluginInputFile =
      'src/app-hosts/linnya/application/plugin-cli-tool/orchestration/writePluginCliInputFiles.ts';

    for (const targetFile of [imageFile, pluginInputFile]) {
      const beforeFix = execFileSync('git', ['show', `c57587bc5^:${targetFile}`], {
        encoding: 'utf8',
      });
      const afterFix = execFileSync('git', ['show', `c57587bc5:${targetFile}`], {
        encoding: 'utf8',
      });
      expect(
        countSharedImplementationHits(targetFile, beforeFix).filter(
          hit => hit.ruleId === 'CONVERSATION-subdirectory-admission',
        ),
      ).toEqual([{ ruleId: 'CONVERSATION-subdirectory-admission', file: targetFile, count: 1 }]);
      expect(
        countSharedImplementationHits(targetFile, afterFix).filter(
          hit => hit.ruleId === 'CONVERSATION-subdirectory-admission',
        ),
      ).toEqual([]);
    }
  });

  it('工作区裸写事务报错提示 createWorkspaceWriteTransaction，显式 .deferred() 只读快照通过', async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const hostFilePath = path.join(process.cwd(), 'src/domains/workspace/repository.ts');

    const [bareWriteTx] = await eslint.lintText(
      [
        'export function writeRecords(db: { transaction: (fn: () => void) => () => void }): void {',
        '  const execute = db.transaction(() => {});',
        '  execute();',
        '}',
        '',
      ].join('\n'),
      { filePath: hostFilePath },
    );
    expect(
      bareWriteTx.messages.some(message =>
        message.message.includes('createWorkspaceWriteTransaction'),
      ),
    ).toBe(true);

    const [deferredSnapshotTx] = await eslint.lintText(
      [
        'export function readConsistentSnapshot(db: { transaction: (fn: () => void) => { deferred: () => void } }): void {',
        '  db.transaction(() => {}).deferred();',
        '}',
        '',
      ].join('\n'),
      { filePath: hostFilePath },
    );
    expect(deferredSnapshotTx.messages).toEqual([]);
  }, 20_000);
});
