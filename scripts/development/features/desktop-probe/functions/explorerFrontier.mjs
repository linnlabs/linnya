import { coverageIds } from './probeCoverage.mjs';

const settingsTabs = new Set([
  'appearance', 'storage-space', 'chat-models', 'image-generation', 'knowledge-retrieval', 'file-recognition',
  'ai-features', 'web-search', 'command-permission', 'external-agents', 'kit-gallery',
]);

export function entryRestriction(entry, scope) {
  const { context, name, menuValue } = entry;
  const owners = [...entry.sourceIds, ...context.owners].join(' ');
  if (scope === 'editor') {
    if (context.editorIntent === 'model' || ['ai-fill', 'aiFill', 'aiAnalyze'].includes(menuValue) || /开始审阅|发送给|提交给|询问 AI|AI 填充|AI 分析/u.test(name)) return 'requires-model';
    if (/CitationKbTab/u.test(owners) && entry.role === 'button' && /搜索|插入引用/u.test(name)) return 'requires-library';
  }
  if (scope === 'slides' && context.slidesIntent === 'model') return 'requires-model';
  if (scope === 'base' && context.baseIntent === 'model') return 'requires-model';
  if (scope === 'settings') {
    if (context.tab && !settingsTabs.has(context.tab)) return 'outside-pilot';
    if (/接受风险|确认开启|关闭保护|允许所有/u.test(name)) return 'permission';
    if (context.kind === 'provider-account' || /登录|授权登录|连接账户|授权并|退出登录|OAuth|sign in/iu.test(name) ||
      /ProviderAccountModelRegistrationForm/u.test(owners)) return 'external-account';
    // 本地连接表单一挂载就会读取目录，还可从云端供应商的连接方式单选组进入。
    if (/^Ollama(?:\s+本地|$)/iu.test(name) || menuValue === 'ollama' || context.kind === 'ollama') return 'local-runtime';
    if (menuValue === 'en' || /^English$/u.test(name)) return 'fixed-locale';
    if (name === '刷新修复' || name === '获取新模型') return 'requires-provider-refresh';
    if (context.registrationRequest || /测试|检测连接|获取可用模型|刷新模型|检查更新|同步模型|验证连接|Test connection/iu.test(name) ||
      /DirectProviderOnboardingForm|DirectProviderCredentialModal|CustomCapabilityModelRegistrationForm/u.test(owners) &&
        entry.role === 'button' && /^(添加|测试|保存|验证|连接|注册)/u.test(name)) return 'external-network';
    if (/上传|选择文件|导入文件/u.test(name)) return 'native-file';
  }
  // 演示稿浮条的“让 AI 修改”只展开输入框，真正启动模型的是输入框的提交键，已在上面按 slidesIntent 单独判定。
  const slidesPrompt = scope === 'slides' && name.startsWith('让 AI 修改');
  if (!slidesPrompt && /AI 辅助|AI 创建|AI 初始化|用 AI|让 AI|交给 AI|AI 帮我|智能创建|添加到知识库/u.test(name)) return 'requires-model';
  if (context.inputType === 'file') return 'native-file';
  return undefined;
}

function operations(entry) {
  const { context, role, listeners } = entry;
  if (context.chatHover) return ['hover'];
  if (context.editorDrag || context.slidesDrag) return ['drag'];
  if (context.divider) return ['drag'];
  if (context.row && context.inlineEditing) return [];
  if (context.inputType && !['radio', 'checkbox', 'button', 'submit'].includes(context.inputType)) {
    return context.readOnly ? [] : ['fill'];
  }
  const result = [];
  if (context.editorHover || context.row || entry.opensSubmenu || context.boardCard && listeners.includes('dblclick')) result.push('hover');
  // 筛选栏在容器上委托右键，只有固定筛选标签有菜单。点容器中心可能命中空白处。
  const delegatedFilterMenu = entry.sourceIds.some(id => id.includes('ProjectSavedFiltersBar.vue'));
  const savedFilter = role === 'tab' && context.owners.some(id => id.includes('ProjectSavedFiltersBar.vue')) &&
    !/^(全部文件|All files|(?:更多|More) \d+)$/u.test(entry.name);
  if (listeners.includes('contextmenu') && !delegatedFilterMenu || savedFilter) {
    result.push('contextmenu');
  }
  if (entry.opensSubmenu) return result;
  if (context.editorTarget && listeners.includes('click') && role === 'generic' && entry.sourceIds.some(id => /OutlineItem|AnnotationHandle|TableSizeSelector|LatexBlockPreview|ImageBlockView|HistoryTimeline|CodeBlockView|FigureCaptionField/u.test(id))) result.push('click');
  else if (entry.nativeControl || listeners.includes('click') && role !== 'generic' ||
    context.row || context.boardCard && listeners.includes('click') || entry.menuValue !== null ||
    listeners.includes('click') && entry.tag === 'span' && entry.name) result.push('click');
  else if (listeners.includes('dblclick')) result.push('dblclick');
  else if (listeners.includes('scroll') && entry.sourceIds.some(id => id.includes('SidebarContent.vue'))) result.push('scroll');
  return result;
}

function identity(entry, scope, operation, owned) {
  const { context, role, menuValue } = entry;
  // 同一模板可生成数百个同类项目。空项目和有内容项目、文件和目录，以及能解锁不同条件的选项须分别试。
  const instance = context.project ? (context.project.endsWith('001') ? 'populated' : 'empty') : context.tree;
  // 代码语言和图表网格从动态内容生成，按同一处模板的代表项探索，避免按数据规模扩张。
  if (scope === 'editor' && context.editorField) return JSON.stringify([operation, context.editorField, role, context.selected]);
  // 字号列表三十多档走同一个提交路径，只试一个代表档；逐档点到 400 磅还会把标题撑出页面，挡住后续入口。
  if (scope === 'slides' && context.slidesProperty === 'fontSize-option') return JSON.stringify([operation, 'slides-font-size-option']);
  // 多维表格重复单元格按“列类型 × 状态”归类，不按行数或当前 DOM 格数扩张。
  if (scope === 'base' && context.baseCell) return JSON.stringify([operation, 'base-cell', context.baseCell, owned.slice(0, 2), role]);
  const choice = context.slidesProperty || context.tab || context.selectTrigger || (menuValue !== null ? [context.menuTrigger, coverageIds(entry, scope)[0],
    /^[\da-f-]{36}$/iu.test(menuValue) && context.selected] :
    ['tab', 'radio', 'option'].includes(role) || entry.sourceIds.some(id => id.includes('ChatProviderConnectionView.vue'))
      ? entry.name : undefined);
  return JSON.stringify([operation, owned.slice(0, 3), role, instance, choice, context.kind, context.layer,
    owned.length ? entry.testId : coverageIds(entry, scope)[0]]);
}

export function frontierCandidates(scene, scope, inventory) {
  const result = new Map();
  for (const entry of scene.entries) {
    const { context } = entry;
    if (!entry.visible || !context) continue;
    if (scope === 'chat' && !context.chatTarget) continue;
    if (scope === 'editor' && (!context.editorTarget || context.editorEventBoundary || entry.tag === 'a' || entry.tag === 'div' && entry.nativeControl)) continue;
    if (scope === 'slides' && !context.slidesTarget) continue;
    if (context.project && !/^Probe Explore 00[12]$/u.test(context.project)) continue;
    const owned = [...entry.sourceIds, ...context.owners].filter(id => inventory.has(id));
    if (!context.chatTarget && !context.editorTarget && !context.slidesTarget && !context.baseCell && !owned.length && !context.layer && entry.menuValue === null && !context.divider && !entry.nativeControl) continue;
    const restriction = entryRestriction(entry, scope);
    const ids = coverageIds(entry, scope);
    const destructive = context.danger || ids.some(id => inventory.get(id)?.destructive) ||
      /删除(?!线)|移除|清空|退出登录|重置设置|注销|彻底清除/u.test(entry.name) || entry.menuValue === 'remove';
    for (const operation of operations(entry)) {
      const key = identity(entry, scope, operation, owned);
      const disabled = entry.disabled ? 'disabled-in-dom' :
        operation === 'contextmenu' && context.chatSelectionDisabled ? 'selection-disabled' : undefined;
      const blocked = restriction ?? disabled;
      const candidate = { key, entry, operation, ids, blocked, destructive };
      const previous = result.get(key);
      if (!previous || previous.blocked && !blocked || !previous.entry.at && entry.at && !blocked) result.set(key, candidate);
    }
  }
  return result;
}

export function sampleInput(entry) {
  const { inputType, placeholder } = entry.context;
  if (entry.context.editorInput === 'formula') return 'x^2';
  if (entry.context.editorTarget && inputType === 'number') return '240';
  // 演示稿的字号、宽高和颜色数值用页面上合理的量，避免 2048 磅文字撑出页面。
  if (entry.context.slidesTarget && inputType === 'number') return '24';
  if (inputType === 'password') return 'synthetic-only';
  if (inputType === 'number' || /token|上下文|输出上限/iu.test(entry.name)) return '2048';
  if (inputType === 'url' || /https?:|地址|URL/iu.test(entry.name + placeholder)) return 'http://127.0.0.1:1/v1';
  if (inputType === 'search') return '未命中的合成搜索';
  return '探针样例';
}

export function frontierPriority({ entry, operation }) {
  if (entry.context.editorTarget) {
    if (entry.context.editorSubmenu || entry.opensSubmenu) return -2;
    if (entry.menuValue === 'add-annotation' || entry.menuValue === 'extract-to-note') return 6;
    if (entry.context.inputType && operation === 'fill') return 0;
    if (/关闭|返回|取消|退出/u.test(entry.name)) return 9;
  }
  if (entry.menuValue !== null) return entry.context.selected ? 3 : 0;
  if (entry.name === '卡片操作' || entry.name === '清除全部条件') return 0;
  if (entry.role === 'tab' && entry.context.owners.some(id => id.includes('ProjectSavedFiltersBar.vue'))) {
    return operation === 'click' ? 1 : 2;
  }
  if (entry.name === '打开完整编辑' || entry.name === '关闭预览' || entry.name === '回到表格') return 7;
  if (entry.name === '固定' || entry.name.startsWith('合成建议')) return 1;
  if (entry.context.project && entry.name === '更多选项') return 0;
  if (entry.context.emptyProject) return entry.name.startsWith('更多类型') ? 0 : 1;
  if (entry.name === '新对话') return 2;
  if (entry.context.layer === 'panel') return 1;
  if (entry.context.boardCard) return operation === 'hover' ? 0 : 1;
  if (/^模型类型|^自定义 API|^清除|^更多操作/u.test(entry.name)) return 1;
  if (entry.context.tab) return 8;
  if (/^返回供应商|^选择模型供应商/u.test(entry.name)) return 7;
  if (operation === 'fill' || operation === 'hover' || operation === 'contextmenu') return 2;
  if (/关闭|返回|取消/u.test(entry.name)) return 9;
  if (entry.role === 'tab') return 6;
  return 4;
}
