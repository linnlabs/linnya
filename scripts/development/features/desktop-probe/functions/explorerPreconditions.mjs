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

function precondition(row, limits) {
  const reason = row.reason;
  const file = row.file ?? '';
  const conditions = row.conditions ?? [];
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
  if (/ProjectListView\.vue/u.test(file)) return ['unmounted', '当前侧栏使用 SidebarProjectList，旧列表没有挂载点', true];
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
