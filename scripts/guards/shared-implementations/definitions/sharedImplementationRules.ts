import type { FoundationPrimitiveKind } from '../functions/foundationPrimitiveAst';

/**
 * 已经有共享实现的写法名单。名单里的写法只能出现在它的共享位置；别处的存量记在
 * `.baseline/shared-implementations.txt`，只许减少。规范见 docs/development/code-quality.md。
 *
 * 每统一一样东西，就在这里加一条：写清匹配什么、共享实现在哪、该怎么用。
 * 规则按明确可判定的特征拦截本地重复定义：专项规则匹配确定的函数名、公式常量或特征语句；
 * `@linnya/foundation` 五个原语同时按 AST 函数体结构识别换名同构的本地函数定义（与名字规则对同一定义去重），
 * 内联的一行原语写法则由只读候选清单命令报告，不计入本门禁基线。
 */
export interface SharedImplementationRule {
  readonly id: string;
  /** 逐行匹配；一行算一次。 */
  readonly pattern: RegExp;
  /** 只给明确检查样式的规则开放独立 CSS 文件。 */
  readonly includeCss?: boolean;
  /** 正则只做预筛，调用位置与参数由脚本语法树确认。 */
  readonly notificationCall?: 'duration' | 'copy';
  /** 仅完整函数体这类跨行规则使用；不把同样的内联表达式算成本地实现。 */
  readonly wholeSource?: boolean;
  /** 按 AST 函数体结构识别与对应 Foundation 原语同构的本地函数定义（与名字匹配去重）。 */
  readonly structuralPrimitive?: FoundationPrimitiveKind;
  /** 只在这些目录下检查；省略表示全部扫描范围。 */
  readonly scope?: readonly string[];
  /** 明确不参与本条新规则的源码范围；不改动旧规则的存量口径。 */
  readonly exclude?: readonly string[];
  /** 共享实现自己所在的位置，不检查。 */
  readonly owners: readonly string[];
  /** 失败时告诉开发者该用什么。 */
  readonly use: string;
}

/**
 * 颜色公式规则只看代码行：注释里写公式出处和系数不算本地实现。
 * 模式不带 g 标志，逐行匹配时不会残留 lastIndex。
 */
function colorCodeLine(source: string): RegExp {
  return new RegExp(`^(?!\\s*(?:\\*|//|/\\*)).*(?:${source})`, 'u');
}

/** 数字常量按前缀匹配，复制公式时截短小数位也拦得住。 */
function numberPrefixes(prefixes: readonly string[]): string {
  return prefixes.map(prefix => `\\b${prefix.replace('.', '\\.')}`).join('|');
}

/** OKLab 的 LMS 与 Lab 矩阵（Ottosson）。 */
const OKLAB_MATRIX_PREFIXES = [
  '0.412221', '0.536332', '0.051445', '0.211903', '0.680699', '0.107396', '0.088302', '0.281718', '0.629978',
  '0.210454', '0.793617', '0.004072', '1.977998', '2.428592', '0.450593', '0.025904', '0.782771', '0.808675',
  '0.396337', '0.215803', '0.105561', '0.063854', '0.089484', '1.291485',
  '4.076741', '3.307711', '0.230969', '1.268438', '2.609757', '0.341319', '0.004196', '0.703418', '1.707614',
] as const;

/** sRGB 与 XYZ 的转换矩阵（D65）和 CIELab 常量。 */
const CIE_CONSTANT_PATTERN = [
  numberPrefixes([
    '0.412456', '0.357576', '0.180437', '0.212672', '0.715152', '0.072175', '0.019333', '0.119192', '0.950304',
    '3.240454', '1.537138', '0.498531', '0.969266', '1.876010', '0.041556', '0.055643', '0.204025', '1.057225',
  ]),
  String.raw`\b0\.95047\b|\b1\.08883\b|\b95\.047\b|\b108\.883\b|\b0\.008856\b|\b0\.206897\b|\b903\.3\b|\b7\.787\b`,
  String.raw`\b216\s*/\s*24389\b|\b24389\s*/\s*27\b`,
].join('|');

/** Machado、Oliveira、Fernandes 2009 色觉异常矩阵。 */
const COLOR_VISION_MATRIX_PREFIXES = [
  '0.152286', '1.052583', '0.204868', '0.114503', '0.786281', '0.099216', '1.051998',
  '0.367322', '0.860646', '0.227968', '0.280085', '0.672501', '0.047413', '0.968881',
] as const;

const notificationScope = ['apps/renderer/', 'packages/plugins/'];
const notificationClass = String.raw`(?:\btoast|_toast|notification-bar|notice-bar|snackbar)(?=\b|_)`;

export const SHARED_IMPLEMENTATION_RULES: readonly SharedImplementationRule[] = [
  {
    id: 'RENDERER-notification-bar',
    pattern: /<(?:NotificationBar|notification-bar)\b|\b(?:h|createVNode)\(\s*NotificationBar\b/gu,
    wholeSource: true,
    scope: notificationScope,
    owners: ['apps/renderer/app/notification/ui/GlobalNotificationBar.vue'],
    use: '通知只在全局通知区渲染，宿主用 useNotificationStore().show，插件用 showWorkspaceNotification。',
  },
  {
    id: 'RENDERER-notification-style',
    // 普通表单错误、对话中的执行记录也可能使用 notice 或 role="alert"，不按角色和单个 notice 猜测。
    pattern: new RegExp([
      String.raw`<\w*(?:toast(?:bar|message)?|snackbar)\b`,
      String.raw`\bclass\s*=\s*['"][\w -]*${notificationClass}`,
      // 样式要有选择器和花括号，避免把 editor.toast.xxx 文案键、查询 DOM 的字符串计入基线。
      String.raw`\.[\w-]*${notificationClass}[\w .:#,>-]*\s*\{`,
      String.raw`\.[\w-]*(?:notification|notice)\b[\w .:#,-]*\{[^{}]*\bposition\s*:\s*fixed\b`,
    ].join('|'), 'giu'),
    wholeSource: true,
    includeCss: true,
    scope: notificationScope,
    owners: ['apps/renderer/app/notification/'],
    use: '全局浮动通知的定位和外观由 app/notification 和 Renderer UI 提供，业务不自绘 toast。',
  },
  {
    id: 'RENDERER-notification-duration',
    pattern: /\b(?:show|showNotification|showWorkspaceNotification|notify)\b/u,
    notificationCall: 'duration',
    scope: notificationScope,
    owners: [],
    use: '通知时长由宿主按类型决定，第三参只传操作或保留选项。',
  },
  {
    id: 'RENDERER-copy-feedback',
    pattern: /cop(?:y|ied)/iu,
    notificationCall: 'copy',
    scope: notificationScope,
    owners: [],
    use: '复制按钮用 @linnya/renderer-ui 的 useCopyFeedback，不自设恢复计时。',
  },
  {
    id: 'EDITOR-scroll-root',
    pattern: /\b(?:closest|querySelector)(?:\?\.)?\s*(?:<[^>]+>)?\s*\(\s*['"`]\.editor-shell['"`]/gu,
    wholeSource: true,
    scope: ['apps/renderer/domains/editor/'],
    owners: ['apps/renderer/domains/editor/ui/runtime/resolveEditorScrollRoot.ts'],
    use: '通过 ui/runtime/resolveEditorScrollRoot 从当前编辑器或正文节点解析滚动容器，兼顾工作台和独立文件。',
  },
  {
    id: 'FOUNDATION-markdown-emphasis',
    pattern: /\b(?:function|const)\s+(?:markdownEmphasisFlanking|canUseMarkdownEmphasis|canUseEmphasisShorthand|wrapMarkdownEmphasis)\b/u,
    owners: ['packages/foundation/'],
    use: 'Markdown 强调分隔符判断与写出使用 @linnya/foundation 的 canUseMarkdownEmphasis 和 wrapMarkdownEmphasis。',
  },
  {
    id: 'FOUNDATION-error-to-string',
    wholeSource: true,
    structuralPrimitive: 'errorToString',
    pattern: /\bfunction\s+(?:getErrorMessage|readErrorMessage|toErrorMessage|errorToString)\s*\(\s*(\w+)\s*:\s*unknown\s*\)\s*:\s*string\s*\{\s*return\s+\1\s+instanceof\s+Error\s*\?\s*\1\.message\s*:\s*String\(\1\)\s*;?\s*\}/gu,
    owners: ['packages/foundation/'],
    use: '原始错误转文字的同体本地函数使用 @linnya/foundation 的 errorToString（确需保留业务函数名时将函数体改为委托调用 errorToString）；翻译、业务默认文案、DTO 错误字段读取仍归各 owner。',
  },
  {
    id: 'SLIDES-image-props',
    pattern: /\b(?:function|const)\s+buildPptxImageProps\b|\bconst\s+imgOpts\s*:\s*PptxGenJS\.ImageProps/u,
    scope: ['packages/plugins/slides/src/backend/engine/'],
    owners: ['packages/plugins/slides/src/backend/engine/assets/pptxImageProps.ts'],
    use: 'Slides 普通图片的 PPTX 参数使用 assets/pptxImageProps 的 buildPptxImageProps；编译器只确定最终位置。',
  },
  {
    id: 'SLIDES-freeform-transform',
    pattern: /\b(?:function|const)\s+(?:buildFreeformGroupTransform|measureFreeformChildrenBounds)\b|\bprivate\s+(?:buildGroupTransform|measureChildrenBounds)\s*\(/u,
    scope: ['packages/plugins/slides/src/backend/engine/'],
    owners: ['packages/plugins/slides/src/backend/engine/shared/freeformTransform.ts'],
    use: 'Freeform 坐标使用 shared/freeformTransform；OOXML parser 自己的 group transform 合同不在此规则内。',
  },
  {
    id: 'SLIDES-resource-consumer',
    pattern: /\bfunction\s+(?:waitForConsumer|waitForResourceConsumer|evictSettledRenderResources)\b/u,
    scope: ['packages/plugins/slides/src/renderer/'],
    owners: ['packages/plugins/slides/src/renderer/shared/renderResourceCache.ts'],
    use: '已完成资源淘汰和消费者等待使用 renderer/shared/renderResourceCache，保留 feature 自己的资源身份、容量与诊断。',
  },
  {
    id: 'MARKDOWN-strict-json',
    pattern: /\bfunction\s+(?:assertKnownAttributes|assertMarkJson|assertNodeJson)\b/u,
    scope: ['apps/renderer/domains/editor/', 'src/domains/markdown/', 'packages/markdown-document-core/'],
    owners: ['packages/markdown-document-core/'],
    use: 'Markdown JSON 严格 node/mark/attrs 校验使用 @linnya/markdown-document-core/validation 的 assertMarkdownDocument。',
  },
  {
    id: 'SCHEMAS-block-reference',
    pattern: /\b(?:(?<!declare )function|const)\s+(?:hashToBase62|refIdFromDigest|normalizeRef|stripRefPrefix|isValidRef|BASE62_CHARSET)\b/u,
    owners: ['packages/schemas/'],
    use: '块引用编码/规范化/校验使用 @app/schemas；平台适配只负责摘要计算和同步/异步调用。',
  },
  {
    id: 'SCHEMAS-text-units',
    pattern: /\b(?:(?<!declare )function|const)\s+(?:countTextUnitsZhEn|sliceTextByUnitsZhEn)\b/u,
    // declare 只描述 Host 合同，不是另一份运行实现。
    owners: ['packages/schemas/'],
    use: '字数与按单位截短使用 @app/schemas 的 countTextUnitsZhEn / sliceTextByUnitsZhEn。',
  },
  {
    id: 'RENDERER-text-search',
    // 只识别重复实现和直接引入拼音库，业务自己的精确比较、子串过滤仍有独立语义。
    pattern: /\b(?:function|const)\s+(?:matchSearchText|matchesSearchQuery)\b|\bfrom\s+['"]pinyin-pro['"]|\bimport\(\s*['"]pinyin-pro['"]\s*\)/u,
    scope: ['apps/renderer/', 'packages/renderer-ui/src/'],
    owners: ['packages/renderer-ui/src/features/text-search/'],
    use: '菜单和短列表的拼音搜索使用 @linnya/renderer-ui 的 matchesSearchQuery，排序与高亮使用 matchSearchText。',
  },
  {
    id: 'LOCALIZATION-byte-size',
    pattern: /\b(?:function|const)\s+(?:formatFileSize|formatBytes|formatPluginSize|formatStorageBytes)\b/u,
    scope: ['apps/renderer/'],
    owners: ['apps/renderer/app/localization/'],
    use: '界面字节大小用 @app/localization 的 formatStorageBytes(bytes, locale)；未知大小文案由业务调用方保留。',
  },
  {
    id: 'FOUNDATION-object-like',
    structuralPrimitive: 'isObjectLike',
    pattern: /\b(?:function|const)\s+isObjectLike\b/u,
    owners: ['packages/foundation/'],
    use: '非 null 对象（包含数组和类实例）判断使用 @linnya/foundation 的 isObjectLike；需要收窄领域类型谓词时保留外层函数并将函数体改为调用 isObjectLike，不要与排除数组的 isRecord 混用同名。',
  },
  {
    id: 'FOUNDATION-is-record',
    structuralPrimitive: 'isRecord',
    pattern: /\b(?:function|const)\s+(?:isRecord|isPlainObject)\b/u,
    owners: ['packages/foundation/'],
    use: '用 @linnya/foundation 的 isRecord（非 null、不是数组）；需要保留数组语义时使用 isObjectLike，需要收窄领域类型谓词时保留外层函数并将函数体改为调用对应原语，具体数据形状仍由 schema 校验。',
  },
  {
    id: 'FOUNDATION-count-newlines',
    pattern: /\b(?:function|const)\s+countNewlines\b/u,
    owners: ['packages/foundation/'],
    use: '统计换行符数量使用 @linnya/foundation 的 countNewlines（只计 LF）；不要按名字另写一份。',
  },
  {
    id: 'FOUNDATION-clamp',
    structuralPrimitive: 'clamp',
    pattern: /\b(?:function\s+clamp\s*\(|const\s+clamp\s*=\s*(?:function\b|(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>))/u,
    owners: ['packages/foundation/'],
    use: '用 @linnya/foundation 的 clamp(value, min, max)；带业务固定上下界的函数可保留外层函数并将函数体改为调用 clamp。',
  },
  {
    id: 'FOUNDATION-sleep',
    structuralPrimitive: 'sleep',
    pattern: /\b(?:function\s+(?:sleep|delay)\s*\(|const\s+(?:sleep|delay)\s*=\s*(?:async\s*)?\(?\s*\w+(?::\s*number)?\s*\)?\s*=>)/u,
    owners: ['packages/foundation/'],
    use: '用 @linnya/foundation 的 sleep(milliseconds)；带业务固定时长的等待函数可保留外层函数并将函数体改为调用 sleep，可取消等待仍由调用方接 AbortSignal。',
  },
  {
    id: 'LOCALIZATION-date-display',
    pattern: /new Intl\.DateTimeFormat\(|\.toLocale(?:Date|Time)String\(/u,
    scope: ['apps/renderer/'],
    owners: ['apps/renderer/app/localization/'],
    use: '界面显示时间用 @app/localization 的 useHistoryTime（historyTime / historyDateTime）；规则在 @app/schemas 的 history-time。',
  },
  {
    id: 'BACKEND-sqlite-preview-rollback',
    pattern: /\bclass\s+DryRun\b|\bthrow\s+(?:ROLLBACK|new\s+DryRun)\b/u,
    scope: ['src/', 'packages/plugins/'],
    owners: ['src/shared/database/previewInRolledBackTransaction.ts'],
    use: '“在事务里试做一次再整体回滚”的预览用 src/shared/database/previewInRolledBackTransaction；不要再定义回滚哨兵。',
  },
  {
    id: 'CONVERSATION-subdirectory-admission',
    pattern: /\.isSymbolicLink\(\)\s*\|\|\s*!\w+\.isDirectory\(\)/u,
    scope: ['src/', 'packages/plugins/'],
    owners: ['src/app-hosts/linnya/adapters/conversation-subdirectory/'],
    use: '往对话工作目录的子文件夹写文件前，用 src/app-hosts/linnya/adapters/conversation-subdirectory 的 ensureConversationSubdirectory 取得并核对子文件夹（拒绝链接和同名文件）；不要再写一份“建文件夹 + lstat”。',
  },
  {
    id: 'SEMANTIC-object-versions',
    pattern: /\bconst\s+KEPT_\w*VERSIONS\s*=|INSERT INTO semantic_object_versions\b/u,
    scope: ['src/domains/semantic-layer/'],
    owners: ['src/domains/semantic-layer/infrastructure/sqlite/semanticObjectStorage.ts'],
    use: '语义对象的值与版本写入、版本保留数用 infrastructure/sqlite/semanticObjectStorage（recordSemanticObjectVersion、KEPT_SEMANTIC_VERSIONS）；标签创建者与结构改动的操作者用同文件的 createSemanticActorReader。',
  },
  {
    id: 'COLOR-srgb-transfer',
    pattern: colorCodeLine(String.raw`\b0\.04045\b|\b0\.03928\b|\b0\.0031308\b|\b12\.92\b|\b1\.055\b|Math\.pow\([^,]*255[^,]*,\s*2\.[24]\)|255\s*\)?\s*\*\*\s*2\.[24]`),
    owners: ['packages/color-core/'],
    use: 'sRGB 与线性光互转用 @linnya/color-core 的 srgbChannelToLinear / linearToSrgbChannel；相对亮度、对比度、混色、OKLab 转换已经包含，不要再写传递函数常量。GLSL 等不经过 TypeScript 的着色器不在此规则内。',
  },
  {
    id: 'COLOR-luminance-weights',
    pattern: colorCodeLine(String.raw`\b0\.2126\b|\b0\.7152\b|\b0\.0722\b|\b0\.299\b.*\b0\.587\b|\b0\.587\b.*\b0\.114\b|\b0\.299\b.*\b0\.114\b`),
    owners: ['packages/color-core/'],
    use: '明度与对比度用 @linnya/color-core 的 relativeLuminance / contrastRatio（WCAG 2.x）；不要再手写 Rec.709 或 Rec.601 的明度系数。确需另一种明度口径时加进 color-core 并写清口径。',
  },
  {
    id: 'COLOR-space-constants',
    pattern: colorCodeLine([numberPrefixes(OKLAB_MATRIX_PREFIXES), CIE_CONSTANT_PATTERN, numberPrefixes(COLOR_VISION_MATRIX_PREFIXES)].join('|')),
    owners: ['packages/color-core/'],
    use: 'OKLab / OKLCH、XYZ / CIELab、色觉异常模拟的矩阵与常量只放在 @linnya/color-core（rgbToOklab、oklabToLinearRgb、rgbToOklch、simulateColorVisionDeficiency）；缺少转换时加进 color-core，不在调用方抄一份。',
  },
  {
    id: 'COLOR-hue-math',
    pattern: /\b(?:function|const)\s+(?:\w+To(?:Hsl|Hsv|Hsb|Hwb|Oklab|Oklch|Lab|Lch|Xyz)|(?:hsl|hsv|hsb|hwb|oklab|oklch|lab|lch|xyz)To[A-Z]\w*)\b|Math\.atan2\(\s*(?:[\w.]+\.)?b\s*,\s*(?:[\w.]+\.)?a\s*\)|Math\.atan2\(\s*\w*[sS]in\w*\s*,\s*\w*[cC]os\w*\s*\)/u,
    owners: ['packages/color-core/'],
    use: '色相与色彩空间转换用 @linnya/color-core（rgbToOklch、oklchToRgb、normalizeHue、hueDistance、isHueWithinArc）；不要另写 HSL / HSV / OKLCH 转换或色相圆形平均。需要的运算 color-core 没有时，加进 color-core 再用。',
  },
  {
    id: 'COLOR-delta-e',
    pattern: /\b(?:function|const)\s+(?:\w*[dD]eltaE(?:\d+|OK|Lab|Oklab)?|\w*(?:ciede|CIEDE)\w*)\b|\bdL\b.*\bda\b.*\bdb\b/u,
    owners: ['packages/color-core/'],
    use: '色差用 @linnya/color-core 的 deltaEOK（OKLab 欧氏距离，与色相、中性判断同一口径）；不要另写 ΔE76 / ΔE2000 或自己的 Lab 距离。',
  },
  {
    id: 'TEXT-diff-core',
    pattern: /\b(?:function|const)\s+(?:computePlainTextDiff|computeTextDiff|computeDiffStats|diffPresentationSources)\b|\.diff_linesToChars_\(/u,
    owners: ['packages/text-diff-core/'],
    use: '纯文本与行级 unified diff 使用 @linnya/text-diff-core（computeUnifiedLineDiff、computePlainTextDiff、computeDiffStats）；不要在本包外重复实现 diffPresentationSources、computeTextDiff 或 diff_linesToChars_ 行切分。',
  },
  {
    id: 'SCHEMAS-scalar-schemas',
    // zod 的 int()、nonempty()、min(0) 等写法与共用校验的结果和报错完全一样，一起拦。
    // int().min(1) 的报错是“至少为 1”，先限长再判断空白的写法报错顺序不同，这两种不算重复。
    pattern: /\bz\s*\.string\(\)\s*(?:(?:\.trim\(\)\s*)?\.(?:min\(1\)|nonempty\(\))|\.refine\([^;]*?'String must contain non-whitespace content')|\bz\s*\.(?:number\(\)\s*\.)?int\(\)\s*\.(?:(?:positive|nonnegative)\(\)|(?:min|gte|gt)\(0\))/gu,
    wholeSource: true,
    scope: ['packages/schemas/src/'],
    owners: ['packages/schemas/src/scalar-schemas.ts'],
    use: '合同里的非空文字、正整数、非负整数用包内的 src/scalar-schemas（NonEmptyStringSchema、TrimmedStringSchema、NonBlankStringSchema、PositiveIntegerSchema、NonNegativeIntegerSchema），需要更多限制时接着往后写；每份重复写法都会多占常驻内存。',
  },
];
