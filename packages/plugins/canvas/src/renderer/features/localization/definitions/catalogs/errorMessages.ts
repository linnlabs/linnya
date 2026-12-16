import { defineCanvasMessages } from '../../functions/defineCanvasMessages';

/** 界面操作被拒绝或失败时的原因，以及渲染状态提示。 */
export const ERROR_MESSAGES = defineCanvasMessages(
  {
    'canvas.error.projectMissing': '没有当前项目',
    'canvas.error.projectMissingForIdentity': '没有当前项目，无法读取文档身份',
    'canvas.error.projectMissingForCards': '没有当前项目，无法读取文档卡片',
    'canvas.error.projectInaccessible': '当前画布没有可访问的项目',
    'canvas.error.referenceOutsideProject': '引用不在当前项目，无法打开',
    'canvas.error.projectSwitched': '项目已切换，请重新打开引用',
    'canvas.error.receiptUnverified': '提交回执无法验证，请用原请求确认结果',
    'canvas.error.deliveryUnknown': '未能确认本次操作是否生效，请查看画布后再决定是否重试',
    'canvas.error.drawingUnavailable':
      '画布无法绘制：系统没有提供绘图能力。请重启 Linnya；仍然失败时更新显卡驱动或系统后再试。',
    'canvas.error.htmlDrawingUnavailable':
      '卡片内容无法按原样绘制：当前运行环境缺少所需的绘制功能。请更新 Linnya 后再试。',
    'canvas.error.graphicsContextLost': '显卡绘图暂时中断，画布正在恢复，请稍后再试。',
    'canvas.error.notOpen': '画布尚未打开',
    'canvas.error.readOnlyFormat': '此画布包含当前版本无法完整处理的内容，已进入只读模式',
    'canvas.error.unsyncedAfterCommit':
      '修改已提交，但显示尚未同步。请重试确认；后续操作正在等待。',
    'canvas.error.unconfirmedCommit':
      '尚不能确认本次修改是否已提交。请重试确认，避免重复创建；后续操作正在等待。',
    'canvas.error.commitPartial': '已提交 {applied} 项，另有 {skipped} 项跳过',
    'canvas.error.commitNone': '本次修改未提交',
    'canvas.error.contentChanged': '内容已变化，请重试',
    'canvas.error.cardNotEditable': '该卡片不支持文字编辑',
    'canvas.error.cardLocked': '请先解锁该卡片',
    'canvas.error.draftUnsaved': '当前文字草稿尚未保存',
    'canvas.error.textCardRemoved': '文字卡已被移除，草稿仍保留',
    'canvas.error.textNotCommitted': '文字修改未提交，请重试',
    'canvas.error.edgeLocked': '请先解锁该连线',
    'canvas.error.pickCards': '请先选择卡片',
    'canvas.error.finishInput': '请先完成当前正文输入',
    'canvas.error.noComposer': '当前没有可聚焦的对话输入框',
    'canvas.error.referenceUnsaved': '画布正文尚未保存，引用未发送',
    'canvas.error.chatNoProject': '当前对话没有项目，无法发送画布引用',
    'canvas.error.locateNotReady': '画布尚未准备好，请重试定位',
    'canvas.error.pluginDisabled': '画布插件已停用',
    'canvas.error.pickTwoCards': '请选择两张卡片再连线',
    'canvas.error.imageCardGone': '图片卡片已删除或不可编辑',
    'canvas.error.imageCardLocked': '请先解锁图片卡片',
    'canvas.error.unknownLayout': '未知排布方式',
    'canvas.error.treeNeedsOne': '树状键盘操作需要选中一张卡',
    'canvas.error.selectedGone': '所选卡已被删除',
    'canvas.error.selectedLocked': '请先解锁所选卡',
    'canvas.error.multipleParents': '该卡片存在多个上级，请先选择一个上级，再按 Tab 创建子卡',
    'canvas.error.layoutBusy': '排布正在进行，请稍候或先取消',
    'canvas.error.layoutCancelled': '排布已取消',
    'canvas.error.waitBeforeDiscard': '请先等待保存或确认结果，再使用已保存内容',
    'canvas.error.unknownMenuAction': '未知画布菜单动作',
    'canvas.error.noLayoutPort': '当前表面未配置自动排布',
    'canvas.error.documentNotOpenable': '文档不可打开',
    'canvas.error.documentUnavailable': '文档当前不可访问',
    'canvas.error.noDocumentToOpen': '没有可打开的画布文档',
    'canvas.render.restoring': '图形渲染正在恢复，内容已保留',
    'canvas.render.titlesLimited':
      '当前视图的卡片标题暂时无法全部显示，请放大或移动画布后重试；文档仍可编辑和保存。',
    'canvas.render.software': '当前使用软件绘图，性能受限',
    'canvas.render.previewUnavailable': '当前无法生成精确预览，已继续使用正文编辑器。',
    'canvas.surface.label': '自由画布，按空格拖动平移，使用工具栏编辑所选卡片',
    'canvas.card.image': '图片',
    'canvas.card.blank': '空白卡片',
    'canvas.card.section': '未命名分区',
    'canvas.card.blankText': '空白文字卡',
    'canvas.card.emptyHint': '输入文字…',
    'canvas.card.document': '文档',
    'canvas.list.separator': '；',
    'canvas.list.comma': '、',
  },
  {
    'canvas.error.projectMissing': 'There is no current project.',
    'canvas.error.projectMissingForIdentity':
      'There is no current project, so the document identity cannot be read.',
    'canvas.error.projectMissingForCards':
      'There is no current project, so the document cards cannot be read.',
    'canvas.error.projectInaccessible': 'This canvas has no accessible project.',
    'canvas.error.referenceOutsideProject':
      'This reference is not in the current project and cannot be opened.',
    'canvas.error.projectSwitched': 'The project changed. Open the reference again.',
    'canvas.error.receiptUnverified':
      'The commit receipt could not be verified. Retry the original request to confirm the result.',
    'canvas.error.deliveryUnknown':
      'Could not confirm whether this action took effect. Check the canvas before retrying.',
    'canvas.error.drawingUnavailable':
      'The canvas cannot render because the system did not provide graphics support. Restart Linnya; if the failure persists, update your graphics driver or system and try again.',
    'canvas.error.htmlDrawingUnavailable':
      'Card content cannot be rendered accurately because this environment lacks a required drawing feature. Update Linnya and try again.',
    'canvas.error.graphicsContextLost':
      'Graphics drawing was interrupted. The canvas is recovering; try again in a moment.',
    'canvas.error.notOpen': 'The canvas is not open yet.',
    'canvas.error.readOnlyFormat':
      'This canvas contains content this version cannot fully handle, so it is read-only.',
    'canvas.error.unsyncedAfterCommit':
      'The change was committed, but the view has not synced yet. Retry to confirm; later actions are waiting.',
    'canvas.error.unconfirmedCommit':
      'It is not confirmed whether this change was committed. Retry to confirm and avoid creating duplicates; later actions are waiting.',
    'canvas.error.commitPartial': 'Committed {applied}; {skipped} skipped',
    'canvas.error.commitNone': 'This change was not committed',
    'canvas.error.contentChanged': 'The content changed. Try again.',
    'canvas.error.cardNotEditable': 'This card cannot be edited as text.',
    'canvas.error.cardLocked': 'Unlock this card first.',
    'canvas.error.draftUnsaved': 'The current text draft is not saved yet.',
    'canvas.error.textCardRemoved': 'The text card was removed. The draft is kept.',
    'canvas.error.textNotCommitted': 'The text change was not committed. Try again.',
    'canvas.error.edgeLocked': 'Unlock this connection first.',
    'canvas.error.pickCards': 'Select cards first.',
    'canvas.error.finishInput': 'Finish the current text input first.',
    'canvas.error.noComposer': 'There is no conversation input to focus.',
    'canvas.error.referenceUnsaved': 'The canvas text is not saved, so the reference was not sent.',
    'canvas.error.chatNoProject':
      'This conversation has no project, so the canvas reference cannot be sent.',
    'canvas.error.locateNotReady': 'The canvas is not ready. Try locating again.',
    'canvas.error.pluginDisabled': 'The Canvas plugin is disabled.',
    'canvas.error.pickTwoCards': 'Select two cards to connect.',
    'canvas.error.imageCardGone': 'The image card was deleted or cannot be edited.',
    'canvas.error.imageCardLocked': 'Unlock the image card first.',
    'canvas.error.unknownLayout': 'Unknown layout.',
    'canvas.error.treeNeedsOne': 'Tree keyboard actions need exactly one selected card.',
    'canvas.error.selectedGone': 'The selected card was deleted.',
    'canvas.error.selectedLocked': 'Unlock the selected card first.',
    'canvas.error.multipleParents':
      'This card has several parents. Select one parent, then press Tab to create a child card.',
    'canvas.error.layoutBusy': 'Layout is running. Wait or cancel it first.',
    'canvas.error.layoutCancelled': 'Layout cancelled.',
    'canvas.error.waitBeforeDiscard':
      'Wait for saving or confirm the result before using the saved content.',
    'canvas.error.unknownMenuAction': 'Unknown canvas menu action.',
    'canvas.error.noLayoutPort': 'This surface is not set up for auto layout.',
    'canvas.error.documentNotOpenable': 'The document cannot be opened.',
    'canvas.error.documentUnavailable': 'The document is currently unavailable.',
    'canvas.error.noDocumentToOpen': 'There is no canvas document to open.',
    'canvas.render.restoring': 'Graphics are recovering. Your content is kept.',
    'canvas.render.titlesLimited':
      'Not all card titles can be shown in this view at the moment. Zoom in or move the canvas and try again; the document can still be edited and saved.',
    'canvas.render.software': 'Software rendering is in use, so performance is limited.',
    'canvas.render.previewUnavailable':
      'An exact preview cannot be generated at the moment, so the text editor remains active.',
    'canvas.surface.label':
      'Free canvas. Hold Space and drag to pan; use the toolbar to edit the selected cards.',
    'canvas.card.image': 'Image',
    'canvas.card.blank': 'Blank card',
    'canvas.card.section': 'Untitled section',
    'canvas.card.blankText': 'Blank text card',
    'canvas.card.emptyHint': 'Enter text…',
    'canvas.card.document': 'Document',
    'canvas.list.separator': '; ',
    'canvas.list.comma': ', ',
  }
);
