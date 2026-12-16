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
  'base.grid.generation.menuCreateTextShort': '文字',
  'base.grid.generation.menuCreateImageShort': '图片',
  'base.grid.generation.menuCreateImageFromImage': '生成图片',
  'base.grid.generation.menuRun': '生成记录…',
  'base.grid.generation.menuConfigure': '编辑生成设置…',
  'base.grid.generation.menuStop': '停止当前生成',
  'base.grid.generation.menuRetryFailed': '重试失败项（{count}）',
  'base.grid.generation.createTitle': '根据「{column}」生成新列',
  'base.grid.generation.runTitle': '记录生成 · {column}',
  'base.grid.generation.configureTitle': '生成设置 · {column}',
  'base.grid.generation.kindLabel': '生成类型',
  'base.grid.generation.kindText': '文字',
  'base.grid.generation.kindImage': '图片',
  'base.grid.generation.columnNameLabel': '新列名称',
  'base.grid.generation.columnNamePlaceholder': '输入新列名称',
  'base.grid.generation.defaultTextName': '{column} · 文字',
  'base.grid.generation.defaultImageName': '{column} · 图片',
  'base.grid.generation.generatedTextName': '生成文字',
  'base.grid.generation.generatedImageName': '生成图片',
  'base.grid.generation.numberedTextName': '文 {number}',
  'base.grid.generation.numberedImageName': '图 {number}',
  'base.grid.generation.columnNameLoading': '正在检查可用的列名…',
  'base.grid.generation.inputColumnsLabel': '依据列',
  'base.grid.generation.promptLabel': '提示词',
  'base.grid.generation.promptPlaceholder': '可输入生成指令，也可点击上方列名插入引用。',
  'base.grid.generation.promptInsertHint': '点击列名可插入提示词引用。',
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
  'base.grid.generation.imageCountLabel': '每条记录的图片张数',
  'base.grid.generation.referenceColumnLabel': '参考图列（可选）',
  'base.grid.generation.referenceColumnNone': '不使用参考图',
  'base.grid.generation.relatedImageColumnLabel': '关联表中的图片列',
  'base.grid.generation.relatedImageColumnPlaceholder': '选择图片列',
  'base.grid.generation.relatedImageColumnsLoading': '正在读取关联表的图片列…',
  'base.grid.generation.relatedImageColumnsEmpty': '关联表中尚无图片列。',
  'base.grid.generation.relatedImageColumnsError': '无法读取关联表的图片列。',
  'base.grid.generation.sampleSectionLabel': '首批生成',
  'base.grid.generation.sampleCount': '前 {count} 条记录',
  'base.grid.generation.sampleOne': '前 1 条记录',
  'base.grid.generation.createColumn': '创建列',
  'base.grid.generation.createdSampleTitle': '首批生成 · {column}',
  'base.grid.generation.createdSampleHint': '先生成首批记录，确认效果后再生成其余记录。',
  'base.grid.generation.sampleLater': '推迟生成',
  'base.grid.generation.startSample': '生成首批记录',
  'base.grid.generation.saveSettings': '保存设置',
  'base.grid.generation.samplePreviewTitle': '首批生成结果（{done}/{total}）',
  'base.grid.generation.samplePreviewHint': '确认首批结果后，可选择其余记录的生成范围。',
  'base.grid.generation.scopeLabel': '生成范围',
  'base.grid.generation.scopeEmpty': '空单元格',
  'base.grid.generation.scopeSelected': '选中的记录（{count} 条）',
  'base.grid.generation.scopeAll': '当前视图的全部记录',
  'base.grid.generation.scopeStale': '需要重新生成（{count} 条）',
  'base.grid.generation.estimatedRows': '本次将生成 {count} 条记录',
  'base.grid.generation.overBatchLimitNotice':
    '所选范围有 {count} 条记录。每次最多生成 {limit} 条，需要分次确认。',
  'base.grid.generation.startRollout': '生成 {count} 条记录',
  'base.grid.generation.startRolloutCapped': '生成记录（本次最多 {limit} 条）',
  'base.grid.generation.openModelSettings': '配置模型',
  'base.grid.generation.validationEmptyName': '请输入新列名称。',
  'base.grid.generation.validationSimilarName': '列名与已有字段名称相近。请使用其他名称。',
  'base.grid.generation.validationEmptyPrompt': '请输入提示词。',
  'base.grid.generation.validationNoInputs': '请至少选择一个依据列。',
  'base.grid.generation.validationNoInputsOrReference': '请至少选择一个依据列或参考图列。',
  'base.grid.generation.validationInvalidImageSize': '请输入正整数像素尺寸，格式如 1024x1024。',
  'base.grid.generation.validationMissingImageShape':
    '当前未检测到可用的图片模型尺寸形式，请先配置图片模型。',
  'base.grid.generation.headerProgress': '{done}/{total}',
  'base.grid.generation.headerFailed': '失败 {count}',
  'base.grid.generation.headerStale': '需要重新生成 {count}',
  'base.grid.generation.headerStopAria': '停止「{column}」生成',
  'base.grid.generation.headerStaleAria': '「{column}」有 {count} 个单元格需要重新生成',
  'base.grid.generation.headerFailedAria': '「{column}」有 {count} 个失败单元格',
  'base.grid.generation.barRunning': '正在生成「{column}」 · 已完成 {done}/{total}',
  'base.grid.generation.barStopping': '正在停止，仍有 {count} 项待处理。',
  'base.grid.generation.barFinished': '「{column}」生成完成 · 成功 {done}/{total}',
  'base.grid.generation.barStopped': '「{column}」已停止 · 完成 {done}/{total}',
  'base.grid.generation.barStoppedDone': '「{column}」已完成 {done}/{total}',
  'base.grid.generation.barStoppedRemaining': '已停止，{count} 条未生成',
  'base.grid.generation.barContinueRemaining': '继续生成剩余 {count} 条',
  'base.grid.generation.barConsecutiveFailures': '「{column}」因连续失败暂停 · 完成 {done}/{total}',
  'base.grid.generation.barFailedCount': '{count} 条失败',
  'base.grid.generation.barSkippedCount': '已跳过 {count} 条',
  'base.grid.generation.failureModelNotConfiguredText': '未配置文字生成模型',
  'base.grid.generation.failureModelNotConfiguredImage': '未配置图片生成模型',
  'base.grid.generation.failureCancelled': '已取消生成',
  'base.grid.generation.failureNetwork': '网络连接失败。请稍后重试。',
  'base.grid.generation.failureProviderRejected': '模型服务拒绝了本次请求',
  'base.grid.generation.failureInvalidResponse': '模型返回格式异常',
  'base.grid.generation.failureWritebackFailed': '未能将生成结果保存至表格。',
  'base.grid.generation.failureInvalidRequest': '无法生成。请检查此列的生成设置。',
  'base.grid.generation.failureUserInterfaceRequired': '请在当前界面中发起生成',
  'base.grid.generation.failureUnknownTooltip': '错误代码：{code}',
  'base.grid.generation.failureSeeDiagnosticLog': '原因见诊断日志',
  'base.grid.generation.barNothingToGenerate':
    '「{column}」在所选范围内无可生成的记录（已跳过 {skipped} 条）。',
  'base.grid.generation.barOpenRollout': '生成其余记录…',
  'base.grid.generation.barStop': '停止',
  'base.grid.generation.barRetryFailed': '重试失败项（{count}）',
  'base.grid.generation.cellQueued': '排队中',
  'base.grid.generation.cellRunning': '生成中…',
  'base.grid.generation.cellFailed': '生成失败',
  'base.grid.generation.cellRetry': '重试',
  'base.grid.generation.cellStaleInputs': '依据列已更改，需要重新生成。',
  'base.grid.generation.cellStaleSettings': '生成设置已更改，需要重新生成。',
  'base.grid.generation.cellManualOverride': '已手动修改',
  'base.grid.generation.cellManualOverrideHint': '该单元格已手动修改，批量生成时将跳过。',
  'base.grid.generation.cellRegenerateAria': '重新生成该单元格',
} as const;

export type GenerationMessageKey = keyof typeof GENERATION_MESSAGES_ZH;

export const GENERATION_MESSAGES_EN: Readonly<Record<GenerationMessageKey, string>> = {
  'base.grid.generation.menuSection': 'Generate from column',
  'base.grid.generation.menuCreateTextShort': 'Text',
  'base.grid.generation.menuCreateImageShort': 'Image',
  'base.grid.generation.menuCreateImageFromImage': 'Generate image',
  'base.grid.generation.menuRun': 'Generate records…',
  'base.grid.generation.menuConfigure': 'Edit generation settings…',
  'base.grid.generation.menuStop': 'Stop generation',
  'base.grid.generation.menuRetryFailed': 'Retry failed ({count})',
  'base.grid.generation.createTitle': 'Generate column from “{column}”',
  'base.grid.generation.runTitle': 'Record generation · {column}',
  'base.grid.generation.configureTitle': 'Generation settings · {column}',
  'base.grid.generation.kindLabel': 'Output type',
  'base.grid.generation.kindText': 'Text',
  'base.grid.generation.kindImage': 'Image',
  'base.grid.generation.columnNameLabel': 'New column name',
  'base.grid.generation.columnNamePlaceholder': 'Enter column name',
  'base.grid.generation.defaultTextName': '{column} · Text',
  'base.grid.generation.defaultImageName': '{column} · Image',
  'base.grid.generation.generatedTextName': 'Generated text',
  'base.grid.generation.generatedImageName': 'Generated image',
  'base.grid.generation.numberedTextName': 'T{number}',
  'base.grid.generation.numberedImageName': 'I{number}',
  'base.grid.generation.columnNameLoading': 'Checking available column names…',
  'base.grid.generation.inputColumnsLabel': 'Input columns',
  'base.grid.generation.promptLabel': 'Prompt',
  'base.grid.generation.promptPlaceholder':
    'Enter generation instructions or select a column above to insert a reference.',
  'base.grid.generation.promptInsertHint': 'Select a column to insert a prompt reference.',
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
  'base.grid.generation.imageCountLabel': 'Images per record',
  'base.grid.generation.referenceColumnLabel': 'Reference image column (optional)',
  'base.grid.generation.referenceColumnNone': 'No reference image',
  'base.grid.generation.relatedImageColumnLabel': 'Image column in the linked table',
  'base.grid.generation.relatedImageColumnPlaceholder': 'Select an image column',
  'base.grid.generation.relatedImageColumnsLoading': 'Loading image columns from the linked table…',
  'base.grid.generation.relatedImageColumnsEmpty': 'The linked table has no image columns.',
  'base.grid.generation.relatedImageColumnsError':
    'Could not load image columns from the linked table.',
  'base.grid.generation.sampleSectionLabel': 'Initial generation',
  'base.grid.generation.sampleCount': 'First {count} records',
  'base.grid.generation.sampleOne': 'First record',
  'base.grid.generation.createColumn': 'Create column',
  'base.grid.generation.createdSampleTitle': 'Initial generation · {column}',
  'base.grid.generation.createdSampleHint':
    'Generate the first batch and review the results before generating the remaining records.',
  'base.grid.generation.sampleLater': 'Defer generation',
  'base.grid.generation.startSample': 'Generate initial records',
  'base.grid.generation.saveSettings': 'Save settings',
  'base.grid.generation.samplePreviewTitle': 'Initial generation results ({done}/{total})',
  'base.grid.generation.samplePreviewHint':
    'After reviewing the initial results, select a generation scope for the remaining records.',
  'base.grid.generation.scopeLabel': 'Records to generate',
  'base.grid.generation.scopeEmpty': 'Empty cells',
  'base.grid.generation.scopeSelected': 'Selected records ({count})',
  'base.grid.generation.scopeAll': 'All records in this view',
  'base.grid.generation.scopeStale': 'Needs regeneration ({count} records)',
  'base.grid.generation.estimatedRows': 'This will generate {count} records',
  'base.grid.generation.overBatchLimitNotice':
    'The selection contains {count} records. Up to {limit} can be generated at a time, and each batch is confirmed separately.',
  'base.grid.generation.startRollout': 'Generate {count} records',
  'base.grid.generation.startRolloutCapped': 'Generate records (up to {limit} in this batch)',
  'base.grid.generation.openModelSettings': 'Configure model',
  'base.grid.generation.validationEmptyName': 'Enter a column name.',
  'base.grid.generation.validationSimilarName':
    'The column name is similar to an existing field name. Please choose a different name.',
  'base.grid.generation.validationEmptyPrompt': 'Enter a prompt.',
  'base.grid.generation.validationNoInputs': 'Select at least one input column.',
  'base.grid.generation.validationNoInputsOrReference': 'Select at least one input column or a reference image column.',
  'base.grid.generation.validationInvalidImageSize':
    'Enter a positive integer pixel size in WxH format, e.g. 1024x1024.',
  'base.grid.generation.validationMissingImageShape':
    'No image size format is available from the current model. Configure an image model first.',
  'base.grid.generation.headerProgress': '{done}/{total}',
  'base.grid.generation.headerFailed': '{count} failed',
  'base.grid.generation.headerStale': '{count} need regeneration',
  'base.grid.generation.headerStopAria': 'Stop "{column}" generation',
  'base.grid.generation.headerStaleAria': '“{column}” has {count} cells that need regeneration',
  'base.grid.generation.headerFailedAria': '"{column}" has {count} failed cell(s)',
  'base.grid.generation.barRunning': 'Generating "{column}" · {done}/{total} done',
  'base.grid.generation.barStopping':
    'Generation is stopping. {count} items are still being processed.',
  'base.grid.generation.barFinished': '"{column}" finished · {done}/{total} done',
  'base.grid.generation.barStopped': '"{column}" stopped · {done}/{total} done',
  'base.grid.generation.barStoppedDone': '"{column}" · {done}/{total} done',
  'base.grid.generation.barStoppedRemaining': 'Stopped, {count} records left',
  'base.grid.generation.barContinueRemaining': 'Continue generating the remaining {count} records',
  'base.grid.generation.barConsecutiveFailures':
    '"{column}" paused after consecutive failures · {done}/{total} done',
  'base.grid.generation.barFailedCount': '{count} records failed',
  'base.grid.generation.barSkippedCount': 'Skipped {count} records',
  'base.grid.generation.failureModelNotConfiguredText': 'Text generation model is not configured',
  'base.grid.generation.failureModelNotConfiguredImage': 'Image generation model is not configured',
  'base.grid.generation.failureCancelled': 'Generation cancelled',
  'base.grid.generation.failureNetwork': 'The network connection failed. Retry later.',
  'base.grid.generation.failureProviderRejected': 'Model provider rejected the request',
  'base.grid.generation.failureInvalidResponse': 'Model returned an invalid response',
  'base.grid.generation.failureWritebackFailed':
    'The generated result could not be saved to the table.',
  'base.grid.generation.failureInvalidRequest':
    'Generation could not start. Review the column’s generation settings.',
  'base.grid.generation.failureUserInterfaceRequired':
    'User interaction is required to start generation',
  'base.grid.generation.failureUnknownTooltip': 'Error code: {code}',
  'base.grid.generation.failureSeeDiagnosticLog': 'See the diagnostic log for the reason.',
  'base.grid.generation.barNothingToGenerate':
    'No records to generate for “{column}” in this range ({skipped} skipped).',
  'base.grid.generation.barOpenRollout': 'Generate remaining records…',
  'base.grid.generation.barStop': 'Stop',
  'base.grid.generation.barRetryFailed': 'Retry failed ({count})',
  'base.grid.generation.cellQueued': 'Queued',
  'base.grid.generation.cellRunning': 'Generating…',
  'base.grid.generation.cellFailed': 'Failed',
  'base.grid.generation.cellRetry': 'Retry',
  'base.grid.generation.cellStaleInputs': 'The inputs have changed and require regeneration.',
  'base.grid.generation.cellStaleSettings': 'The settings have changed and require regeneration.',
  'base.grid.generation.cellManualOverride': 'Manual edit',
  'base.grid.generation.cellManualOverrideHint':
    'This cell was edited manually and is skipped by batch generation.',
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
