const requirements = {
  'external-account': '需要真实账号或受控授权回调',
  'external-network': '需要已配置的服务端或受控回环请求',
  'local-runtime': '需要独立的本地推理服务夹具',
  'native-file': '需要系统文件入口或受信任文件选择',
  'requires-model': '需要模型或 Agent 运行',
  permission: '禁止确认放宽命令权限',
  'fixed-locale': '固定本轮中文环境，切换语言须单独分叉',
  'outside-pilot': '属于其他业务面板',
  'requires-disposable-fork': '需要另一个独立分叉及前置动作',
  'action-requires-confirmation': '动作产生待复核线索',
  'restore-missing': '重放前置操作后目标未恢复',
  'requires-provider-refresh': '需要受控供应商目录响应才能验证刷新修复',
  'disabled-in-dom': '当前控件禁用，需要满足表单或选择条件',
  'selection-disabled': '当前应用场景不允许选择对话，返回工作区后可打开右键菜单',
  'budget': '达到动作或时间上限',
};
const external = new Set(['external-account', 'external-network', 'local-runtime', 'native-file', 'requires-model', 'permission']);

function editorPrecondition(row) {
  const { file, conditions = [] } = row;
  if (file.endsWith('/ChartReadingOptions.vue') || file.endsWith('/ChartDataTable.vue')) {
    return ['unmounted', 'ChartSurface 只装配图例与绘图区，数据表读模型用于复制，这个 Vue 视图未挂载', true];
  }
  if (file.includes('/AudioBlock/')) return ['unmounted', '音频块是暂停注册的参考实现，生产编辑器 schema 不接纳', true];
  if (file.includes('/DocumentSettings/')) return ['outside-pilot', '挂在应用设置页签，文档工作区没有此入口', true];
  if (file.includes('/table-ai-mode/') || file.endsWith('/TableAiContext.vue')) {
    return ['outside-pilot', '在对话输入框的表格填充上下文中挂载，属于对话表面', true];
  }
  if (conditions.some(value => value.includes('debugPanelVisible'))) return ['development', '仅开发调试面板挂载', true];
  if (/ReviewDashboard|ReviewMessageCard/u.test(file) || conditions.includes('historyCount > 0')) {
    return ['requires-model', '需要运行审阅生成带审阅角色的结果，合成普通批注不等于审阅结果', true];
  }
  if (file.includes('/blockChromeHost/')) return ['content', '需要进入大文档虚拟渲染路径的对应块状态'];
  if (file.includes('/CitationKbTab') || conditions.some(value => value.includes('knowledge_base'))) {
    return ['content', '需要有检索内容的知识库及来源，普通手工引用不具备这个前置'];
  }
  if (file.includes('/Revision/') || conditions.some(value => value.includes('revision'))) return ['content', '需要对应类型的待审修订及可操作选区'];
  if (conditions.length) return ['context', `界面条件：${conditions.join('、')}`];
  return undefined;
}

function basePrecondition(row) {
  const { id = '', file = '', conditions = [] } = row;
  if (file.includes('/base/src/renderer/dev/')) {
    return ['development', '独立网格开发页与合成夹具，正式桌面不挂载', true];
  }
  if (file.endsWith('/BaseGridBatchActionBar.vue')) {
    return ['unmounted', '文档页启用 externalBatchBar 由工具条承接批量操作，网格内置批量条仅独立开发页挂载', true];
  }
  if (/BaseGridGeneration(?:Bar|CellBadge|RolloutPanel|ImageFields|ImageShapeField)\.vue$/u.test(file) ||
      /^menu:base-column:gen:(?:run|retry|stop|configure)$/u.test(id)) {
    return ['requires-model', '需要已配置文本或图片生成模型并实际发起 AI 列生成', true];
  }
  if (/FileLink(?:RepairDialog|OpenNotice)\.vue$/u.test(file) ||
      id === 'menu:base-column:special:file-confirm' ||
      /^menu:base-file-link:(?:open|reveal|replace|repick|confirm)$/u.test(id)) {
    return ['native-file', '需要宿主本机文件链接授权、访达定位或系统文件选择', true];
  }
  if (file.endsWith('/BaseGridConflictPanel.vue') || file.endsWith('/BaseGridOpenConflictButton.vue')) {
    return ['content', '需要并发编辑版本冲突或唯一约束冲突状态'];
  }
  if (file.endsWith('/BaseGridNoColumnsEmpty.vue')) {
    return ['content', '需要表内全部列被删除后的零列空态'];
  }
  if (file.endsWith('/BaseGridStatusBanners.vue')) {
    return ['content', '需要失效引用、跨窗口复制进度或可恢复生成批次横幅'];
  }
  if (conditions.length) return ['context', `界面条件：${conditions.join('、')}`];
  return undefined;
}

function slidesPrecondition(row) {
  const { file, conditions = [] } = row;
  if (file.includes('/slides/src/renderer/tool-cards/')) {
    return ['outside-pilot', '对话里 Slides 工具调用的结果卡片，挂在对话时间线而不是文稿界面，须由对话试点回放 PPT 工具产生', true];
  }
  // 交给 AI 的提交沿 SlideStage → DeckViewer → SlidesView → SlidesPage 逐层转发，只有模型运行会触发。
  if (row.bindings?.every(binding => binding.argument === 'source-edit-submit')) return ['requires-model', '交给 AI 修改需要启动模型运行', true];
  if (file.endsWith('/PresentationReadonlyPreview.vue')) {
    return ['content', '只读预览挂在项目概览看板的预览抽屉和对话输入的文档引用上，分别需要单选字段和已配置模型'];
  }
  if (conditions.some(value => value.includes('deckError'))) return ['content', '需要读取文稿失败的状态'];
  if (conditions.some(value => /stageBannerText|hasFailedTextDraft|suspendedManualEditCount/u.test(value))) return ['content', '需要保存失败、未保存的文字草稿或改稿提示'];
  if (conditions.some(value => value.includes('state.earlier.length'))) return ['content', '需要超过首屏数量的历史版本'];
  if (conditions.some(value => value.includes('row.mention'))) return ['content', '需要引用文稿某一页或段落的反向链接'];
  if (conditions.length) return ['context', `界面条件：${conditions.join('、')}`];
  return undefined;
}

// DOM 事件日志保留这些回调，但图片自行解码或阻止父标题折叠都不能代替用户操作。
export function passiveChatBinding({ file, tag, bindings }) {
  if (tag === 'img' && bindings.every(binding => ['load', 'error'].includes(binding.argument))) return '图片加载或失败是资源通知，预览、复制与下载独立记账';
  if (tag === 'span' && (file.endsWith('/SubrunTracePanel.vue') || file.endsWith('/SidebarChatList.vue')) &&
      bindings.every(binding => binding.argument === 'click' && binding.modifiers.includes('stop'))) {
    return '操作栏包装只阻止冒泡，实际按钮独立计数';
  }
  if ((file.endsWith('/ConversationReferenceChip.vue') && tag === 'component') ||
      (file.endsWith('/ConversationHost.vue') && tag === 'views.ConversationView')) {
    return '仅报告预览就绪、布局或分页请求，用户动作在对应按钮或视口记账';
  }
  return undefined;
}

function precondition(row, limits) {
  const reason = row.reason;
  const file = row.file ?? '';
  const conditions = row.conditions ?? [];
  if (row.id === 'menu:chat:full_access' || row.id === 'menu:chat:allow_for_conversation') return ['permission', '不确认完全访问或长期命令授权', true];
  if (file.includes('/conversation/')) {
    if (file.includes('/virtualizer-spike/') || file.endsWith('FixturePage.vue')) return ['development', '独立回归夹具，正式对话页不挂载', true];
    const passive = passiveChatBinding(row);
    if (passive) return ['passive', passive, true];
    if (file.includes('/subrun-collection/')) return ['unmounted', '当前对话没有挂载历史多子任务容器，单任务使用 SubrunProgressCard', true];
    if (file.endsWith('/SubrunCard.vue') || file.includes('/UiCardGroup')) return ['unmounted', '仅由未装配的分组容器或插件合同提供，本轮主对话用进度卡和只读详情', true];
    if (file.endsWith('/WorkspaceRefLink.vue')) return ['unmounted', '插件专用引用组件，正式对话使用 ConversationReferenceNode', true];
    if (file.endsWith('/CommandApprovalPanel.vue') && row.tag === 'CustomSelect') return ['permission', '此下拉只有允许整个会话的授权项，单次允许由另一按钮处理', true];
    if (file.endsWith('/ToolCallsMessage.vue') && row.tag === 'ToolErrorCard' && conditions.includes('!isErrorCollapsed')) {
      return ['unmounted', '折叠错误中的动作要求保留错误展示且同时有修复操作，当前唯一的生图修复操作使用单层卡', true];
    }
    if (file.includes('/subrun-')) return ['content', '需要带有展开式历史搜索过程的记录，单任务进度标题固定展开'];
  }
  if (file.startsWith('packages/plugins/base/src/renderer/') || row.id?.startsWith('menu:base-')) {
    const base = basePrecondition(row);
    if (base?.[2]) return base;
    if (base && !reason && !limits.exhausted && !row.visible) return base;
  }
  if (/^packages\/plugins\/slides\/|^apps\/renderer\/domains\/(?:document-history|document-references)\//u.test(file)) {
    const slides = slidesPrecondition(row);
    if (slides?.[2]) return slides;
    if (slides && !limits.exhausted && !row.visible) return slides;
  }
  if (file.startsWith('apps/renderer/domains/editor/')) {
    const editor = editorPrecondition(row);
    if (editor?.[2] || reason === 'requires-library') return editor;
    if (editor && !reason && !limits.exhausted && !row.visible) return editor;
  }
  if (external.has(reason)) return [reason, requirements[reason], true];
  // 仅排除能从挂载点、事件合同或隔离策略独立判定的前置。没有尝试完、复原失败、配额用完仍在分母里。
  if (row.bindings?.every(binding => /^(before-|after-|enter|leave|display-change|busy$)/u.test(binding.argument))) {
    return ['passive', '只有过渡或状态通知，没有用户可触发动作', true];
  }
  if (/ProviderAccountModelRegistrationForm|DirectProviderCredentialModal/u.test(file) ||
    conditions.some(condition => condition.includes("selectedSource.kind === 'provider'"))) {
    return ['external-account', '需要已接入的官方供应商或授权会话', true];
  }
  if (/OllamaModelRegistrationForm/u.test(file)) return ['local-runtime', requirements['local-runtime'], true];
  if (/CreateProjectModal\.vue/u.test(file) && conditions.includes('!isEditMode') && row.tag === 'ActionButtons') {
    return ['requires-model', 'AI 辅助创建要求启动 Agent', true];
  }
  if (/FileTreeView\.vue/u.test(file) && (conditions.includes('showProjectTitle') ||
    conditions.includes('showCreateMenu') || row.tag === 'BatchExportMarkdownModal')) {
    return ['unmounted', '项目态固定隐藏旧标题栏及其新建、批量导出菜单', true];
  }
  if (/TextPopover\.vue/u.test(file) && !row.componentLoaded) return ['unmounted', '试点没有挂载该文本浮层', true];
  if (conditions.includes('option.inlineNumberInput?.enabled')) return ['unmounted', '试点菜单未提供内联数字选项', true];
  if (/CustomCapabilityModelRegistrationForm/u.test(file) && conditions.includes("state.busy === 'test'")) {
    return ['requires-model', '仅在能力模型测试期间显示取消入口', true];
  }
  if (requirements[reason] && reason !== 'disabled-in-dom') return [reason, requirements[reason]];
  if (/UnadmittedModelsSection/u.test(file)) return ['content', '需要旧版或失效的模型配置'];
  if (/ProjectConversation|SidebarChatList/u.test(row.id)) return ['content', '需要有历史记录的合成会话及关联文档'];
  if (/SidebarAssetPreview/u.test(row.id)) return ['content', '需要图片或文本资产节点'];
  // 看板本身与卡片预览抽屉；不含同名前缀的 ProjectOverviewBoardArea：那里还有“没有可分列字段”的空状态，前提正好相反。
  if (/ProjectOverviewBoard\.vue|ProjectOverviewPeekDrawer|FilterMenu|peek/u.test(row.id)) return ['content', '需要单选语义字段和对应的看板卡片'];
  if (/ProjectSavedFiltersBar/u.test(file)) return ['content', '需要已保存筛选、建议或更多筛选项'];
  if (/ModelVisibility|ModelDetails|ProviderEdit|CustomCapability/u.test(file)) return ['selection', '需选择对应来源、模型类型或可编辑模型'];
  if (/ContextMenu|TreeItem|CustomSelect|workspace-node|workspace-project|Popover|Dropdown/u.test(row.id)) {
    return ['context', '需要右键、悬停或打开对应的菜单层'];
  }
  if (reason === 'disabled-in-dom') return ['selection', requirements[reason]];
  if (limits.exhausted) return ['budget', requirements.budget];
  if (row.visible) return ['interaction', '已发现，尚缺可命中的触发方式或前置动作'];
  return ['setting', '对应视图或条件分支尚未显示'];
}

export function summarizePilotCoverage(source, actions, limits) {
  const acted = new Set(actions.filter(action => !action.failure && action.outcome !== 'blocked-by-precondition')
    .flatMap(action => action.ids));
  const rows = source.map(row => {
    const operated = acted.has(row.id);
    if (operated && row.status !== 'blocked-by-precondition') return { ...row, operated };
    const [category, detail, excluded] = precondition(row, limits);
    return { ...row, operated, category, detail, excluded: Boolean(excluded && !operated),
      ...(excluded && !operated ? { status: 'blocked-by-precondition', reason: category } : {}) };
  });
  const offline = rows.filter(row => row.file);
  const excluded = offline.filter(row => row.excluded).length;
  const totals = {
    offline: offline.length, excluded, eligible: offline.length - excluded,
    seen: offline.filter(row => row.seen).length, operated: offline.filter(row => row.operated).length,
  };
  return { rows, totals };
}
