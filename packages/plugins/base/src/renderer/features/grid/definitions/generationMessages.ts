import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from './gridMessages';

/**
 * AI 列专用文案键与中英文默认值；主线可将本表键名统一登记进共享 localization/messages.ts。
 */
export const GENERATION_MESSAGES_ZH = {
  'base.grid.generation.menuSection': '根据此列生成',
  'base.grid.generation.menuCreateText': '根据此列生成文字…',
  'base.grid.generation.menuCreateImage': '根据此列生成图片…',
  'base.grid.generation.menuCreateTextShort': '文本',
  'base.grid.generation.menuCreateImageShort': '图片',
  'base.grid.generation.menuRun': '试跑或批量生成…',
  'base.grid.generation.menuConfigure': '编辑生成设置…',
  'base.grid.generation.menuStop': '停止当前生成',
  'base.grid.generation.menuRetryFailed': '重试失败项（{count}）',
  'base.grid.generation.createTitle': '根据「{column}」生成新列',
  'base.grid.generation.runTitle': '批量生成：{column}',
  'base.grid.generation.configureTitle': '编辑生成设置：{column}',
  'base.grid.generation.kindLabel': '生成类型',
  'base.grid.generation.kindText': '文字',
  'base.grid.generation.kindImage': '图片',
  'base.grid.generation.columnNameLabel': '新列名称',
  'base.grid.generation.columnNamePlaceholder': '输入新列名称',
  'base.grid.generation.defaultTextName': '{column} · 文字',
  'base.grid.generation.defaultImageName': '{column} · 图片',
  'base.grid.generation.inputColumnsLabel': '依据列（勾选即同步到提示词引用）',
  'base.grid.generation.promptLabel': '提示词',
  'base.grid.generation.promptPlaceholder': '输入指令，点击上方列名插入字段引用…',
  'base.grid.generation.promptInsertHint': '点击插入列引用',
  'base.grid.generation.promptRemoveRefAria': '移除「{column}」引用',
  'base.grid.generation.promptUnknownColumn': '已删除列',
  'base.grid.generation.imageShapeLabel': '画面比例',
  'base.grid.generation.imageSizeLabel': '图片尺寸',
  'base.grid.generation.imageSizeCustomOption': '自定义尺寸…',
  'base.grid.generation.imageSizeCustomPlaceholder': '例如 1024x1024（宽x高）',
  'base.grid.generation.imageShapeUnavailable': '暂无可用的图片尺寸形式，请先配置图片模型。',
  'base.grid.generation.imageShapeMismatchToSize':
    '当前列保存的是画面比例（{current}），与当前图片模型要求的像素尺寸不一致，请切换后再生成。',
  'base.grid.generation.imageShapeMismatchToRatio':
    '当前列保存的是像素尺寸（{current}），与当前图片模型要求的画面比例不一致，请切换后再生成。',
  'base.grid.generation.imageShapeSwitchToSize': '改用像素尺寸（1024x1024）',
  'base.grid.generation.imageShapeSwitchToRatio': '改用画面比例（1:1）',
  'base.grid.generation.imageCountLabel': '每行张数',
  'base.grid.generation.referenceColumnLabel': '参考图列（可选）',
  'base.grid.generation.referenceColumnNone': '不使用参考图',
  'base.grid.generation.referenceFieldLabel': '目标记录图片字段 ID（关系列可选）',
  'base.grid.generation.sampleSectionLabel': '试跑范围',
  'base.grid.generation.sampleDefault': '默认试跑 {count} 行',
  'base.grid.generation.sampleOne': '仅试跑 1 行',
  'base.grid.generation.createColumn': '创建列',
  'base.grid.generation.createAndSample': '建列并试跑 {count} 行',
  'base.grid.generation.createdSampleTitle': '已创建「{column}」',
  'base.grid.generation.createdSampleHint':
    '列已添加到表格，点击下方按钮开始试跑，确认效果后再铺开到更多行。',
  'base.grid.generation.startSample': '开始试跑 {count} 行',
  'base.grid.generation.sampleLater': '稍后再试',
  'base.grid.generation.runSample': '试跑 {count} 行',
  'base.grid.generation.saveSettings': '保存设置',
  'base.grid.generation.samplePreviewTitle': '试跑结果（{done}/{total}）',
  'base.grid.generation.samplePreviewHint': '试跑结果满意后，可直接选择范围铺开到更多行。',
  'base.grid.generation.scopeLabel': '铺开范围',
  'base.grid.generation.scopeEmpty': '空格',
  'base.grid.generation.scopeSelected': '选中行（{count}）',
  'base.grid.generation.scopeAll': '当前视图全部',
  'base.grid.generation.scopeStale': '仅过期项（{count}）',
  'base.grid.generation.estimatedRows': '本次将处理 {count} 行',
  'base.grid.generation.overBatchLimitNotice':
    '所选范围共 {count} 行，超过单次 {limit} 行上限；需分次确认并分批生成。',
  'base.grid.generation.startRollout': '开始铺开（{count} 行）',
  'base.grid.generation.startRolloutCapped': '开始本批铺开（最多 {limit} 行）',
  'base.grid.generation.openModelSettings': '去配置',
  'base.grid.generation.validationEmptyName': '请输入新列名称。',
  'base.grid.generation.validationEmptyPrompt': '请输入提示词。',
  'base.grid.generation.validationNoInputs': '请至少选择一个依据列。',
  'base.grid.generation.validationInvalidImageSize': '请输入正整数像素尺寸，格式如 1024x1024。',
  'base.grid.generation.validationMissingImageShape':
    '当前未检测到可用的图片模型尺寸形式，请先配置图片模型。',
  'base.grid.generation.headerProgress': '{done}/{total}',
  'base.grid.generation.headerFailed': '失败 {count}',
  'base.grid.generation.headerStale': '过期 {count}',
  'base.grid.generation.headerStopAria': '停止「{column}」生成',
  'base.grid.generation.headerStaleAria': '「{column}」有 {count} 个已过期单元格',
  'base.grid.generation.headerFailedAria': '「{column}」有 {count} 个失败单元格',
  'base.grid.generation.barRunning': '正在生成「{column}」 · 已完成 {done}/{total}',
  'base.grid.generation.barStopping': '正在停止，还有 {count} 项待结算',
  'base.grid.generation.barFinished': '「{column}」生成完成 · 成功 {done}/{total}',
  'base.grid.generation.barStopped': '「{column}」已停止 · 完成 {done}/{total}',
  'base.grid.generation.barStoppedDone': '「{column}」已完成 {done}/{total}',
  'base.grid.generation.barStoppedRemaining': '已停止，未生成 {count} 行',
  'base.grid.generation.barContinueRemaining': '继续生成剩余 {count} 行',
  'base.grid.generation.barConsecutiveFailures':
    '「{column}」因连续失败暂停 · 完成 {done}/{total}',
  'base.grid.generation.barFailedSuffix': ' · {count} 行失败',
  'base.grid.generation.barSkippedSuffix': ' · {count} 行跳过',
  'base.grid.generation.barFailedCount': '{count} 行失败',
  'base.grid.generation.barSkippedCount': '{count} 行跳过',
  'base.grid.generation.failureModelNotConfiguredText': '未配置文字生成模型',
  'base.grid.generation.failureModelNotConfiguredImage': '未配置图片生成模型',
  'base.grid.generation.failureCancelled': '已取消生成',
  'base.grid.generation.failureNetwork': '网络连接失败，请稍后重试',
  'base.grid.generation.failureProviderRejected': '模型服务拒绝了本次请求',
  'base.grid.generation.failureInvalidResponse': '模型返回格式异常',
  'base.grid.generation.failureWritebackFailed': '结果写回表格失败',
  'base.grid.generation.failureInvalidRequest': '生成参数无效，请检查列设置',
  'base.grid.generation.failureUserInterfaceRequired': '请在当前界面中发起生成',
  'base.grid.generation.failureUnknownTooltip': '错误代码：{code}',
  'base.grid.generation.barNothingToGenerate':
    '「{column}」当前范围没有可生成的行（已跳过 {skipped} 行）。',
  'base.grid.generation.barCancelled': '本次生成未开始（已取消确认）。',
  'base.grid.generation.barOpenRollout': '铺开到更多行…',
  'base.grid.generation.barStop': '停止',
  'base.grid.generation.barRetryFailed': '重试失败项（{count}）',
  'base.grid.generation.cellQueued': '排队中',
  'base.grid.generation.cellRunning': '生成中…',
  'base.grid.generation.cellFailed': '生成失败',
  'base.grid.generation.cellRetry': '重试',
  'base.grid.generation.cellStaleInputs': '依据已变',
  'base.grid.generation.cellStaleSettings': '设置已改',
  'base.grid.generation.cellManualOverride': '人工改写过',
  'base.grid.generation.cellManualOverrideHint': '人工改写过（批量会跳过）',
  'base.grid.generation.cellRegenerate': '重新生成',
  'base.grid.generation.cellRegenerateAria': '重新生成该格',
} as const;

export type GenerationMessageKey = keyof typeof GENERATION_MESSAGES_ZH;

export const GENERATION_MESSAGES_EN: Readonly<Record<GenerationMessageKey, string>> = {
  'base.grid.generation.menuSection': 'Generate from column',
  'base.grid.generation.menuCreateText': 'Generate text from column…',
  'base.grid.generation.menuCreateImage': 'Generate image from column…',
  'base.grid.generation.menuCreateTextShort': 'Text',
  'base.grid.generation.menuCreateImageShort': 'Image',
  'base.grid.generation.menuRun': 'Sample or batch generate…',
  'base.grid.generation.menuConfigure': 'Edit generation settings…',
  'base.grid.generation.menuStop': 'Stop generation',
  'base.grid.generation.menuRetryFailed': 'Retry failed ({count})',
  'base.grid.generation.createTitle': 'Generate column from "{column}"',
  'base.grid.generation.runTitle': 'Batch generate: {column}',
  'base.grid.generation.configureTitle': 'Generation settings: {column}',
  'base.grid.generation.kindLabel': 'Output type',
  'base.grid.generation.kindText': 'Text',
  'base.grid.generation.kindImage': 'Image',
  'base.grid.generation.columnNameLabel': 'New column name',
  'base.grid.generation.columnNamePlaceholder': 'Enter column name',
  'base.grid.generation.defaultTextName': '{column} · Text',
  'base.grid.generation.defaultImageName': '{column} · Image',
  'base.grid.generation.inputColumnsLabel': 'Input columns (checked columns sync with prompt chips)',
  'base.grid.generation.promptLabel': 'Prompt',
  'base.grid.generation.promptPlaceholder': 'Write instructions, click a column chip above to insert…',
  'base.grid.generation.promptInsertHint': 'Click to insert column',
  'base.grid.generation.promptRemoveRefAria': 'Remove "{column}" reference',
  'base.grid.generation.promptUnknownColumn': 'Removed column',
  'base.grid.generation.imageShapeLabel': 'Aspect ratio',
  'base.grid.generation.imageSizeLabel': 'Image size',
  'base.grid.generation.imageSizeCustomOption': 'Custom size…',
  'base.grid.generation.imageSizeCustomPlaceholder': 'e.g. 1024x1024 (WxH)',
  'base.grid.generation.imageShapeUnavailable':
    'No image size format is available. Configure an image model first.',
  'base.grid.generation.imageShapeMismatchToSize':
    'This column saves aspect ratio ({current}), which does not match the current image model’s pixel size format. Update it before generating.',
  'base.grid.generation.imageShapeMismatchToRatio':
    'This column saves pixel size ({current}), which does not match the current image model’s aspect ratio format. Update it before generating.',
  'base.grid.generation.imageShapeSwitchToSize': 'Switch to pixel size (1024x1024)',
  'base.grid.generation.imageShapeSwitchToRatio': 'Switch to aspect ratio (1:1)',
  'base.grid.generation.imageCountLabel': 'Images per row',
  'base.grid.generation.referenceColumnLabel': 'Reference image column (optional)',
  'base.grid.generation.referenceColumnNone': 'No reference image',
  'base.grid.generation.referenceFieldLabel': 'Target image field ID (optional for relation)',
  'base.grid.generation.sampleSectionLabel': 'Trial run size',
  'base.grid.generation.sampleDefault': 'Default sample ({count} rows)',
  'base.grid.generation.sampleOne': 'Sample 1 row only',
  'base.grid.generation.createColumn': 'Create column',
  'base.grid.generation.createAndSample': 'Create & sample {count} rows',
  'base.grid.generation.createdSampleTitle': 'Created "{column}"',
  'base.grid.generation.createdSampleHint':
    'Column added to the table. Click below to start a sample run before rolling out.',
  'base.grid.generation.startSample': 'Start {count}-row sample',
  'base.grid.generation.sampleLater': 'Later',
  'base.grid.generation.runSample': 'Sample {count} rows',
  'base.grid.generation.saveSettings': 'Save settings',
  'base.grid.generation.samplePreviewTitle': 'Sample results ({done}/{total})',
  'base.grid.generation.samplePreviewHint': 'Roll out to more rows once sample results look good.',
  'base.grid.generation.scopeLabel': 'Rollout scope',
  'base.grid.generation.scopeEmpty': 'Empty cells',
  'base.grid.generation.scopeSelected': 'Selected rows ({count})',
  'base.grid.generation.scopeAll': 'All rows in view',
  'base.grid.generation.scopeStale': 'Stale only ({count})',
  'base.grid.generation.estimatedRows': 'Will process {count} row(s)',
  'base.grid.generation.overBatchLimitNotice':
    '{count} rows exceed the {limit}-row single batch limit; multiple confirmations will be required.',
  'base.grid.generation.startRollout': 'Roll out ({count} rows)',
  'base.grid.generation.startRolloutCapped': 'Start batch (up to {limit} rows)',
  'base.grid.generation.openModelSettings': 'Configure model',
  'base.grid.generation.validationEmptyName': 'Enter a column name.',
  'base.grid.generation.validationEmptyPrompt': 'Enter a prompt.',
  'base.grid.generation.validationNoInputs': 'Select at least one input column.',
  'base.grid.generation.validationInvalidImageSize':
    'Enter a positive integer pixel size in WxH format, e.g. 1024x1024.',
  'base.grid.generation.validationMissingImageShape':
    'No image size format is available from the current model. Configure an image model first.',
  'base.grid.generation.headerProgress': '{done}/{total}',
  'base.grid.generation.headerFailed': '{count} failed',
  'base.grid.generation.headerStale': '{count} stale',
  'base.grid.generation.headerStopAria': 'Stop "{column}" generation',
  'base.grid.generation.headerStaleAria': '"{column}" has {count} stale cell(s)',
  'base.grid.generation.headerFailedAria': '"{column}" has {count} failed cell(s)',
  'base.grid.generation.barRunning': 'Generating "{column}" · {done}/{total} done',
  'base.grid.generation.barStopping': 'Stopping · {count} items still in flight',
  'base.grid.generation.barFinished': '"{column}" finished · {done}/{total} done',
  'base.grid.generation.barStopped': '"{column}" stopped · {done}/{total} done',
  'base.grid.generation.barStoppedDone': '"{column}" · {done}/{total} done',
  'base.grid.generation.barStoppedRemaining': 'Stopped, {count} not generated',
  'base.grid.generation.barContinueRemaining': 'Continue remaining ({count})',
  'base.grid.generation.barConsecutiveFailures':
    '"{column}" paused after consecutive failures · {done}/{total} done',
  'base.grid.generation.barFailedSuffix': ' · {count} failed',
  'base.grid.generation.barSkippedSuffix': ' · {count} skipped',
  'base.grid.generation.barFailedCount': '{count} failed',
  'base.grid.generation.barSkippedCount': '{count} skipped',
  'base.grid.generation.failureModelNotConfiguredText': 'Text generation model is not configured',
  'base.grid.generation.failureModelNotConfiguredImage': 'Image generation model is not configured',
  'base.grid.generation.failureCancelled': 'Generation cancelled',
  'base.grid.generation.failureNetwork': 'Network error, please try again',
  'base.grid.generation.failureProviderRejected': 'Model provider rejected the request',
  'base.grid.generation.failureInvalidResponse': 'Model returned an invalid response',
  'base.grid.generation.failureWritebackFailed': 'Failed to write result back to table',
  'base.grid.generation.failureInvalidRequest': 'Invalid generation request',
  'base.grid.generation.failureUserInterfaceRequired': 'User interaction is required to start generation',
  'base.grid.generation.failureUnknownTooltip': 'Error code: {code}',
  'base.grid.generation.barNothingToGenerate':
    'Nothing to generate for "{column}" ({skipped} skipped).',
  'base.grid.generation.barCancelled': 'Generation confirmation cancelled.',
  'base.grid.generation.barOpenRollout': 'Roll out to more rows…',
  'base.grid.generation.barStop': 'Stop',
  'base.grid.generation.barRetryFailed': 'Retry failed ({count})',
  'base.grid.generation.cellQueued': 'Queued',
  'base.grid.generation.cellRunning': 'Generating…',
  'base.grid.generation.cellFailed': 'Failed',
  'base.grid.generation.cellRetry': 'Retry',
  'base.grid.generation.cellStaleInputs': 'Inputs changed',
  'base.grid.generation.cellStaleSettings': 'Settings changed',
  'base.grid.generation.cellManualOverride': 'Manual edit',
  'base.grid.generation.cellManualOverrideHint': 'Manually edited (skipped in batch)',
  'base.grid.generation.cellRegenerate': 'Regenerate',
  'base.grid.generation.cellRegenerateAria': 'Regenerate cell',
};

// 正式目录（localization/messages.ts）已单独登记的共享失败键，这里仅放独立运行时的兜底中文，
// 避免与 localization/messages.ts 展开合并时产生重复键冲突。
const GENERATION_SHARED_MESSAGE_FALLBACKS = {
  'base.grid.generation.failureImageShapeMismatch':
    '图片尺寸形式与当前模型不匹配。请更换尺寸形式或图片模型后重试。',
} as const;

export type GenerationSharedMessageKey = keyof typeof GENERATION_SHARED_MESSAGE_FALLBACKS;

export function formatGenerationMessage(
  translate: GridTranslateFn | undefined,
  key: GenerationMessageKey | GenerationSharedMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate ? translate(key) : key;
  const fallback = Object.prototype.hasOwnProperty.call(GENERATION_MESSAGES_ZH, key)
    ? GENERATION_MESSAGES_ZH[key as GenerationMessageKey]
    : GENERATION_SHARED_MESSAGE_FALLBACKS[key as GenerationSharedMessageKey];
  const template = fromHost && fromHost !== key ? fromHost : fallback;
  return interpolateGridMessage(template, params);
}

export const defaultGenerationTranslate: GridTranslateFn = key => {
  if (Object.prototype.hasOwnProperty.call(GENERATION_MESSAGES_ZH, key)) {
    return GENERATION_MESSAGES_ZH[key as GenerationMessageKey];
  }
  if (Object.prototype.hasOwnProperty.call(GENERATION_SHARED_MESSAGE_FALLBACKS, key)) {
    return GENERATION_SHARED_MESSAGE_FALLBACKS[key as GenerationSharedMessageKey];
  }
  return defaultGridMessageTranslate(key);
};
