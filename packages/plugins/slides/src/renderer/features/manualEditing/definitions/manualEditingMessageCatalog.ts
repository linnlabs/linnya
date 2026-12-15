import type { MessageCatalogContribution, MessageParams } from '@app/localization';

export type ManualEditingMessageKey =
  | 'slides.manualEditing.text.ariaLabel'
  | 'slides.manualEditing.text.cancel'
  | 'slides.manualEditing.text.save'
  | 'slides.manualEditing.text.saving'
  | 'slides.manualEditing.resize.top-left'
  | 'slides.manualEditing.resize.top'
  | 'slides.manualEditing.resize.top-right'
  | 'slides.manualEditing.resize.bottom-right'
  | 'slides.manualEditing.resize.bottom-left'
  | 'slides.manualEditing.resize.left'
  | 'slides.manualEditing.resize.right'
  | 'slides.manualEditing.resize.bottom'
  | 'slides.manualEditing.resize.textWidth'
  | 'slides.manualEditing.error.snapshotUnavailable'
  | 'slides.manualEditing.error.draftPresent'
  | 'slides.manualEditing.error.commandReused'
  | 'slides.manualEditing.error.staleBase'
  | 'slides.manualEditing.error.saveFailed'
  | 'slides.manualEditing.error.copyFailed'
  | 'slides.manualEditing.error.presentationRefreshFailed'
  | 'slides.manualEditing.error.buildImageUnavailable'
  | 'slides.manualEditing.error.buildEnvironmentUnavailable'
  | 'slides.manualEditing.error.buildFailed'
  | 'slides.manualEditing.error.validationSourceStructure'
  | 'slides.manualEditing.error.validationTargetChanged'
  | 'slides.manualEditing.error.validationSourceTooLarge'
  | 'slides.manualEditing.error.validationDocumentMissing'
  | 'slides.manualEditing.error.validationHistoryEmpty'
  | 'slides.manualEditing.refreshPresentation'
  | 'slides.manualEditing.discardUnsavedText'
  | 'slides.manualEditing.notice.dismiss'
  | 'slides.manualEditing.notice.nonStatic'
  | 'slides.manualEditing.notice.suspendedEdits'
  | 'slides.manualEditing.action.insertText'
  | 'slides.manualEditing.action.insertRectangle'
  | 'slides.manualEditing.action.insertCircle'
  | 'slides.manualEditing.action.insertImage'
  | 'slides.manualEditing.action.pasteObjects'
  | 'slides.manualEditing.action.duplicateObjects'
  | 'slides.manualEditing.action.insertBlankSlide'
  | 'slides.manualEditing.action.duplicateSlide'
  | 'slides.manualEditing.action.deleteSlide'
  | 'slides.manualEditing.action.moveSlide'
  | 'slides.manualEditing.error.dependentEditsBlocked'
  | 'slides.manualEditing.error.textDraftRetained'
  | 'slides.manualEditing.error.compositionUnfinished';

export type ManualEditingMessageResolver = (
  key: ManualEditingMessageKey,
  params?: MessageParams,
) => string;

export const MANUAL_EDITING_MESSAGE_FALLBACKS = {
  'slides.manualEditing.error.compositionUnfinished': '请先确认当前输入法文字，再保存或离开文稿。',
  'slides.manualEditing.text.ariaLabel': '编辑文本框内容',
  'slides.manualEditing.text.cancel': '取消',
  'slides.manualEditing.text.save': '保存',
  'slides.manualEditing.text.saving': '保存中…',
  'slides.manualEditing.resize.top-left': '从左上角调整大小',
  'slides.manualEditing.resize.top': '从顶部调整大小',
  'slides.manualEditing.resize.top-right': '从右上角调整大小',
  'slides.manualEditing.resize.bottom-right': '从右下角调整大小',
  'slides.manualEditing.resize.bottom-left': '从左下角调整大小',
  'slides.manualEditing.resize.left': '从左侧调整大小',
  'slides.manualEditing.resize.right': '调整宽度',
  'slides.manualEditing.resize.bottom': '调整高度',
  'slides.manualEditing.resize.textWidth': '拖动调整文字框宽度',
  'slides.manualEditing.error.snapshotUnavailable': '页面版本正在更新，请稍后再试。',
  'slides.manualEditing.error.draftPresent': 'AI 编辑产生了待修复草稿，已刷新当前文稿。',
  'slides.manualEditing.error.commandReused': '编辑请求身份发生冲突，请重新操作。',
  'slides.manualEditing.error.staleBase': '文稿已被其他操作更新，已刷新到最新版本。',
  'slides.manualEditing.error.copyFailed': '复制失败，请重新复制。',
  'slides.manualEditing.error.saveFailed': '保存人工编辑失败。',
  'slides.manualEditing.error.presentationRefreshFailed': '修改已保存，但画面刷新失败。可重试刷新，或继续选择和编辑。',
  'slides.manualEditing.error.buildImageUnavailable': '文稿里有图片无法读取，这次修改没有保存。',
  'slides.manualEditing.error.buildEnvironmentUnavailable': '编译服务暂时不可用，这次修改没有保存，请稍后再试。',
  'slides.manualEditing.error.buildFailed': '文稿重新编译失败，这次修改没有保存。',
  'slides.manualEditing.error.validationSourceStructure': '这份文稿的源码结构暂时不支持手动修改，这次修改没有保存。请让 AI 整理源码后再试。',
  'slides.manualEditing.error.validationTargetChanged': '目标对象已经变化或不支持这项修改，这次修改没有保存。请重新选择后再试。',
  'slides.manualEditing.error.validationSourceTooLarge': '文稿源码超过大小上限，这次修改没有保存。请让 AI 精简源码。',
  'slides.manualEditing.error.validationDocumentMissing': '找不到这份演示文稿，这次修改没有保存。',
  'slides.manualEditing.error.validationHistoryEmpty': '当前没有可撤销或重做的修改。',
  'slides.manualEditing.refreshPresentation': '重试刷新',
  'slides.manualEditing.discardUnsavedText': '放弃未保存的文字',
  'slides.manualEditing.notice.dismiss': '关闭提示',
  'slides.manualEditing.notice.nonStatic': '无法{action}。请让 AI 先将源码中的页面列表改为静态列表。',
  'slides.manualEditing.notice.suspendedEdits': '部分人工修改因原对象或生成逻辑变化未应用。请让 AI 检查源码及历史，恢复需要的修改。',
  'slides.manualEditing.action.insertText': '插入文字',
  'slides.manualEditing.action.insertRectangle': '插入矩形',
  'slides.manualEditing.action.insertCircle': '插入圆形',
  'slides.manualEditing.action.insertImage': '插入图片',
  'slides.manualEditing.action.pasteObjects': '粘贴对象',
  'slides.manualEditing.action.duplicateObjects': '复制对象',
  'slides.manualEditing.action.insertBlankSlide': '插入空白页',
  'slides.manualEditing.action.duplicateSlide': '复制幻灯片',
  'slides.manualEditing.action.deleteSlide': '删除幻灯片',
  'slides.manualEditing.action.moveSlide': '移动幻灯片',
  'slides.manualEditing.error.dependentEditsBlocked': '后续修改尚未提交，请重新操作。',
  'slides.manualEditing.error.textDraftRetained': '未保存文字已保留，双击相应元素可继续编辑。',
} as const satisfies Readonly<Record<ManualEditingMessageKey, string>>;

const MANUAL_EDITING_EN_US_MESSAGES = {
  'slides.manualEditing.error.compositionUnfinished': 'Confirm the current text composition before saving or leaving the presentation.',
  'slides.manualEditing.text.ariaLabel': 'Edit text box content',
  'slides.manualEditing.text.cancel': 'Cancel',
  'slides.manualEditing.text.save': 'Save',
  'slides.manualEditing.text.saving': 'Saving…',
  'slides.manualEditing.resize.top-left': 'Resize from top left',
  'slides.manualEditing.resize.top': 'Resize from top',
  'slides.manualEditing.resize.top-right': 'Resize from top right',
  'slides.manualEditing.resize.bottom-right': 'Resize from bottom right',
  'slides.manualEditing.resize.bottom-left': 'Resize from bottom left',
  'slides.manualEditing.resize.left': 'Resize from left',
  'slides.manualEditing.resize.right': 'Resize width',
  'slides.manualEditing.resize.bottom': 'Resize height',
  'slides.manualEditing.resize.textWidth': 'Drag to change the text box width',
  'slides.manualEditing.error.snapshotUnavailable': 'The slide version is updating. Try again shortly.',
  'slides.manualEditing.error.draftPresent': 'An AI edit has an unresolved draft. The presentation was refreshed.',
  'slides.manualEditing.error.commandReused': 'The edit request identity conflicted. Please try the edit again.',
  'slides.manualEditing.error.staleBase': 'Another operation updated the presentation. The latest version was loaded.',
  'slides.manualEditing.error.copyFailed': 'Copy failed. Please copy again.',
  'slides.manualEditing.error.saveFailed': 'Failed to save the manual edit.',
  'slides.manualEditing.error.presentationRefreshFailed': 'Changes saved, but the preview refresh failed. Retry refreshing or continue editing.',
  'slides.manualEditing.error.buildImageUnavailable': 'An image in this presentation cannot be read. This edit was not saved.',
  'slides.manualEditing.error.buildEnvironmentUnavailable': 'The build service is temporarily unavailable. This edit was not saved; try again shortly.',
  'slides.manualEditing.error.buildFailed': 'The presentation failed to rebuild. This edit was not saved.',
  'slides.manualEditing.error.validationSourceStructure': 'The source code of this presentation does not support manual editing yet. This edit was not saved. Ask AI to tidy up the source code and try again.',
  'slides.manualEditing.error.validationTargetChanged': 'The object has changed or does not support this edit. This edit was not saved. Select it again and retry.',
  'slides.manualEditing.error.validationSourceTooLarge': 'The presentation source code exceeds the size limit. This edit was not saved. Ask AI to shorten the source code.',
  'slides.manualEditing.error.validationDocumentMissing': 'This presentation could not be found. This edit was not saved.',
  'slides.manualEditing.error.validationHistoryEmpty': 'There is nothing to undo or redo.',
  'slides.manualEditing.refreshPresentation': 'Retry refresh',
  'slides.manualEditing.discardUnsavedText': 'Discard unsaved text',
  'slides.manualEditing.notice.dismiss': 'Dismiss',
  'slides.manualEditing.notice.nonStatic': 'Cannot {action}. Ask AI to make the slide list static in the source code first.',
  'slides.manualEditing.notice.suspendedEdits': 'Some manual edits were not applied because the original objects or the generation logic changed. Ask AI to check the source and history and restore the edits you need.',
  'slides.manualEditing.action.insertText': 'insert text',
  'slides.manualEditing.action.insertRectangle': 'insert a rectangle',
  'slides.manualEditing.action.insertCircle': 'insert a circle',
  'slides.manualEditing.action.insertImage': 'insert an image',
  'slides.manualEditing.action.pasteObjects': 'paste objects',
  'slides.manualEditing.action.duplicateObjects': 'duplicate objects',
  'slides.manualEditing.action.insertBlankSlide': 'insert a blank slide',
  'slides.manualEditing.action.duplicateSlide': 'duplicate this slide',
  'slides.manualEditing.action.deleteSlide': 'delete this slide',
  'slides.manualEditing.action.moveSlide': 'move this slide',
  'slides.manualEditing.error.dependentEditsBlocked': 'Later edits were not submitted. Please apply them again.',
  'slides.manualEditing.error.textDraftRetained': 'Unsaved text was retained. Double-click the object to continue editing.',
} as const satisfies Readonly<Record<ManualEditingMessageKey, string>>;

export const MANUAL_EDITING_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'slides-manual-editing',
  catalogs: {
    'zh-CN': MANUAL_EDITING_MESSAGE_FALLBACKS,
    'en-US': MANUAL_EDITING_EN_US_MESSAGES,
  },
};
