import { builtinRules } from 'eslint/use-at-your-own-risk';
import vuePlugin from 'eslint-plugin-vue';

const coreRestrictedSyntaxRule = builtinRules.get('no-restricted-syntax');
const vueRestrictedHtmlElementsRule = vuePlugin.rules['no-restricted-html-elements'];
const vueRestrictedStaticAttributeRule = vuePlugin.rules['no-restricted-static-attribute'];
const vueRestrictedSyntaxRule = vuePlugin.rules['no-restricted-syntax'];

if (!coreRestrictedSyntaxRule) {
  throw new Error('ESLint core rule "no-restricted-syntax" is unavailable.');
}

/**
 * 前端共享组件防绕行插件。
 *
 * 每类绕行使用独立的 rule id，避免聚合规则（如 no-restricted-syntax）把不同语义混入同一个
 * eslint-suppressions.json 计数桶，也避免覆盖核心 no-restricted-imports 的进程边界检查。
 *
 * 第一天启用五条阻断规则，此后按实际绕行补充（工具条下拉箭头、菜单自写动效与手写浮层定位）；前两周仅报告的候选规则同样登记在本插件内，待双周审计验证误报率和组件出口后，
 * 可直接移入 eslint.config.js 升级为阻断，无需重写选择器逻辑。
 */
export const linnyaReusePlugin = Object.freeze({
  meta: {
    name: 'linnya-reuse',
    version: '1.0.0',
  },
  rules: Object.freeze({
    // 第一天阻断规则（进入 lint:code）
    'no-tippy-import': coreRestrictedSyntaxRule,
    'no-floating-ui-import': coreRestrictedSyntaxRule,
    'no-script-menu-roles': coreRestrictedSyntaxRule,
    'no-compute-anchored-position': coreRestrictedSyntaxRule,
    'no-native-select': vueRestrictedHtmlElementsRule,
    'no-toolbar-menu-chevron': vueRestrictedSyntaxRule,
    'no-custom-menu-transition': vueRestrictedSyntaxRule,
    // 脚本与模板分开两条：core 规则只看脚本，vue 包装的规则只看模板。
    'no-manual-popup-position': coreRestrictedSyntaxRule,
    'no-manual-popup-position-in-template': vueRestrictedSyntaxRule,

    // 观察期候选规则（仅在候选诊断或独立回归中按需启用，暂不进入 lint:code）
    'candidate-native-button': vueRestrictedHtmlElementsRule,
    'candidate-native-input': vueRestrictedSyntaxRule,
    'candidate-native-textarea': vueRestrictedHtmlElementsRule,
    'candidate-static-aria-role': vueRestrictedStaticAttributeRule,
    'candidate-teleport': vueRestrictedSyntaxRule,
    'candidate-inline-svg': vueRestrictedHtmlElementsRule,
    'candidate-viewport-size': coreRestrictedSyntaxRule,
    'candidate-global-input-listener': coreRestrictedSyntaxRule,
  }),
});

export const TIPPY_IMPORT_MESSAGE = [
  '界面代码禁止导入 tippy.js：',
  '贴着锚点弹出的浮层请改用 @linnya/renderer-ui 的 useAnchoredPosition；',
  '编辑器与对话输入框里随光标弹出的建议菜单请复用 SuggestionPopup 组合 CustomSelect。',
].join('');

export const FLOATING_UI_IMPORT_MESSAGE = [
  '组件库之外禁止直接导入 @floating-ui/*：',
  '请改用 @linnya/renderer-ui 的 useAnchoredPosition（右键坐标等虚拟锚点配合 createPointAnchor）。',
].join('');

export const SCRIPT_MENU_ROLES_MESSAGE = [
  '禁止在脚本中为 DOM 节点手写 listbox / option / menu / menuitem 角色：',
  '选项列表与动作菜单请复用 @linnya/renderer-ui 的 CustomSelect（编辑器建议菜单配合 SuggestionPopup），',
  '自定义表单下拉表面请使用 DropdownPanel。',
].join('');

export const COMPUTE_ANCHORED_POSITION_MESSAGE = [
  '组件库之外禁止直接使用底层 computeAnchoredPosition：',
  '请改用 @linnya/renderer-ui 的 useAnchoredPosition（自动跟随滚动、窗口缩放并保持退场位置；编辑器建议菜单配合 SuggestionPopup）。',
].join('');

export const NATIVE_SELECT_MESSAGE =
  '模板中禁止使用原生 <select>：请改用 @linnya/renderer-ui 的 CustomSelect。';

export const TOOLBAR_MENU_CHEVRON_MESSAGE = [
  '工具条按钮里不要手写向下箭头拼下拉：请改用 @linnya/renderer-ui 的 ToolbarMenuButton，',
  '箭头展开时的旋转、菜单弹出位置与翻转、Esc 和点外面关闭都由它统一。',
].join('');

export const CUSTOM_MENU_TRANSITION_MESSAGE = [
  '菜单和下拉面板不要自己写 <Transition>：工具条按钮请用 ToolbarMenuButton；',
  '自己管开关的菜单层请用 @linnya/renderer-ui 的 DropdownTransition（里面是自带入场的 CustomSelect / DropdownPanel 时加 leave-only），',
  '位置交给 useAnchoredPosition，进退场就会按实际落点从对应的角长出来、收回去。',
].join('');

export const MANUAL_POPUP_POSITION_MESSAGE = [
  '不要手写 position: fixed 摆放浮层：贴着按钮、光标或坐标弹出的菜单与面板请用 @linnya/renderer-ui 的 useAnchoredPosition',
  '（自动翻转、收边、跟随滚动，并给出进场动效的方向变量）。',
].join('');

/**
 * 拦住一个模块的全部引入方式：静态导入（含 type-only）、再导出、动态 import()、require() 与 import = require()。
 * no-restricted-imports 不看动态 import()，懒加载就能绕开，所以按语法节点匹配模块来源。
 *
 * @param {string} sourcePattern 模块来源的正则；esquery 的正则字面量里不能出现斜杠，路径分隔符写成 \x2F。
 * @param {string} message
 */
function restrictedModuleSource(sourcePattern, message) {
  const source = `/${sourcePattern}/`;
  return [
    {
      selector: `:matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source.value=${source}]`,
      message,
    },
    {
      selector: `CallExpression[callee.name='require'][arguments.0.value=${source}]`,
      message,
    },
    {
      selector: `TSExternalModuleReference[expression.value=${source}]`,
      message,
    },
  ];
}

export const FRONTEND_BLOCKING_SCRIPT_RULES = Object.freeze({
  'linnya-reuse/no-tippy-import': [
    'error',
    ...restrictedModuleSource('^tippy\\.js(\\x2F|$)', TIPPY_IMPORT_MESSAGE),
  ],
  'linnya-reuse/no-script-menu-roles': [
    'error',
    {
      selector:
        "CallExpression[callee.property.name='setAttribute'][arguments.0.value='role'][arguments.1.value=/^(listbox|option|menu|menuitem)$/]",
      message: SCRIPT_MENU_ROLES_MESSAGE,
    },
    {
      selector:
        "AssignmentExpression[left.type='MemberExpression'][left.property.name='role'][right.value=/^(listbox|option|menu|menuitem)$/]",
      message: SCRIPT_MENU_ROLES_MESSAGE,
    },
  ],
  'linnya-reuse/no-compute-anchored-position': [
    'error',
    {
      selector:
        "ImportSpecifier[imported.name='computeAnchoredPosition'], ImportSpecifier[imported.value='computeAnchoredPosition']",
      message: COMPUTE_ANCHORED_POSITION_MESSAGE,
    },
    {
      selector:
        "CallExpression[callee.name='computeAnchoredPosition'], CallExpression[callee.property.name='computeAnchoredPosition']",
      message: COMPUTE_ANCHORED_POSITION_MESSAGE,
    },
  ],
});

// 与 Floating UI 规则同一组豁免：豁免的两处正是用 Floating UI 算坐标后自己写 fixed 定位。
export const FRONTEND_BLOCKING_POSITION_RULES = Object.freeze({
  // 手写定位的典型写法：量完按钮矩形后拼一个 { position: 'fixed', top, left } 样式对象，或直接改元素的 style.position。
  'linnya-reuse/no-manual-popup-position': [
    'error',
    {
      selector: "Property[key.name='position'][value.value='fixed']",
      message: MANUAL_POPUP_POSITION_MESSAGE,
    },
    {
      selector: "AssignmentExpression[left.property.name='position'][right.value='fixed']",
      message: MANUAL_POPUP_POSITION_MESSAGE,
    },
  ],
});

export const FRONTEND_BLOCKING_FLOATING_UI_RULES = Object.freeze({
  'linnya-reuse/no-floating-ui-import': [
    'error',
    ...restrictedModuleSource('^@floating-ui\\x2F', FLOATING_UI_IMPORT_MESSAGE),
  ],
});

export const FRONTEND_BLOCKING_TEMPLATE_RULES = Object.freeze({
  'linnya-reuse/no-native-select': [
    'error',
    {
      element: 'select',
      message: NATIVE_SELECT_MESSAGE,
    },
  ],
  // 只认静态 direction="down"：左右箭头是“上一个 / 下一个”导航，按展开状态切换方向的是折叠开关，都不是下拉。
  // 带输入框的组合框（按钮标 aria-haspopup="listbox"，如 Slides 字号）展开的是输入框的候选列表，不是按钮自己的菜单，
  // ToolbarMenuButton 只管按钮加菜单，接不住“输入框 + 按钮”一起当锚点，所以放过。
  // 模板里的 esquery 不认 :has(> …) 这种相对写法，只能用后代 :has；按钮里不会再套带 listbox 的子元素，等价。
  'linnya-reuse/no-toolbar-menu-chevron': [
    'error',
    {
      selector:
        "VElement[rawName=/^(ToolbarButton|ToolbarColorButton)$/]:not(:has(VAttribute[directive=false][key.name='aria-haspopup'][value.value='listbox'])) VElement[rawName='ChevronIcon'] > VStartTag > VAttribute[directive=false][key.name='direction'][value.value='down']",
      message: TOOLBAR_MENU_CHEVRON_MESSAGE,
    },
  ],
  // 在 Transition 本身上报一次：里面有共享菜单组件、菜单 / 列表角色或下拉表面类，就是在给菜单另写进退场。
  'linnya-reuse/no-custom-menu-transition': [
    'error',
    {
      selector:
        "VElement[rawName=/^(Transition|transition)$/]:has(VElement[rawName=/^(CustomSelect|DropdownPanel)$/], VAttribute[directive=false][key.name='role'][value.value=/^(menu|listbox)$/], Identifier[name='DROPDOWN_SURFACE_CLASSES'])",
      message: CUSTOM_MENU_TRANSITION_MESSAGE,
    },
  ],
  'linnya-reuse/no-manual-popup-position-in-template': [
    'error',
    {
      selector: "VAttribute[directive=true][key.argument.name='style'] Property[key.name='position'][value.value='fixed']",
      message: MANUAL_POPUP_POSITION_MESSAGE,
    },
  ],
});

export const NATIVE_ACTIONABLE_INPUT_SELECTOR =
  "VElement[rawName='input'] > VStartTag:not(:has(VAttribute[directive=false][key.name='type'][value.value=/^(file|hidden)$/]))";

export const CANDIDATE_ARIA_ROLES = Object.freeze([
  'menu',
  'listbox',
  'option',
  'menuitem',
  'dialog',
  'alertdialog',
  'tooltip',
  'switch',
  'checkbox',
  'radio',
  'tablist',
  'tab',
]);

export const FRONTEND_CANDIDATE_TEMPLATE_RULES = Object.freeze({
  'linnya-reuse/candidate-native-button': [
    'error',
    {
      element: 'button',
      message:
        '请核对是否可改用 @linnya/renderer-ui 的 BaseButton、IconButton 或 ToolbarButton。',
    },
  ],
  'linnya-reuse/candidate-native-input': [
    'error',
    {
      selector: NATIVE_ACTIONABLE_INPUT_SELECTOR,
      message:
        '请核对是否可改用 @linnya/renderer-ui 的 CustomTextInput、InlineTextInput、SecretInput、CustomNumberInput、CustomSlider、CustomCheckbox、CustomRadio 或 Switch。',
    },
  ],
  'linnya-reuse/candidate-native-textarea': [
    'error',
    {
      element: 'textarea',
      message:
        '请核对是否可改用 @linnya/renderer-ui 的 CustomTextarea（确需原生 textarea 时复用 applyTextareaAutoResize）。',
    },
  ],
  'linnya-reuse/candidate-static-aria-role': [
    'error',
    {
      key: 'role',
      value: `/^(${CANDIDATE_ARIA_ROLES.join('|')})$/`,
      message:
        '请核对静态 ARIA role 是否对应 @linnya/renderer-ui 已有组件（CustomSelect、Modal、AlertDialog、HoverTooltip、Switch、CustomCheckbox、CustomRadio、SegmentedTabs）。',
    },
  ],
  'linnya-reuse/candidate-teleport': [
    'error',
    {
      selector: "VElement[rawName='Teleport'], VElement[rawName='teleport']",
      message:
        '请核对 Teleport 浮层是否已纳入 @linnya/renderer-ui 浮层栈（Modal、CustomSelect、useModalOverlay、useEscapeLayer、useAnchoredPosition）。',
    },
  ],
  'linnya-reuse/candidate-inline-svg': [
    'error',
    {
      element: 'svg',
      message:
        '通用平台图标请优先从 @linnya/renderer-ui/icons 引入，不在业务按钮或面板中重复手写 SVG。',
    },
  ],
});

export const FRONTEND_CANDIDATE_SCRIPT_RULES = Object.freeze({
  'linnya-reuse/candidate-viewport-size': [
    'error',
    {
      selector:
        "MemberExpression[object.name=/^(window|globalThis)$/][property.name=/^(innerHeight|innerWidth)$/]",
      message:
        '请核对视口尺寸读取是否在手写浮层翻转或边界定位；锚定浮层定位应复用 @linnya/renderer-ui 的 useAnchoredPosition。',
    },
  ],
  'linnya-reuse/candidate-global-input-listener': [
    'error',
    {
      selector:
        "CallExpression[callee.type='MemberExpression'][callee.object.name=/^(window|document)$/][callee.property.name='addEventListener'][arguments.0.value=/^(keydown|keyup|pointerdown|pointerup|mousedown|mouseup|click)$/]",
      message:
        '请核对全局键盘或指针监听是否可由 @linnya/renderer-ui 的 useModalOverlay、useEscapeLayer、BaseDropdown 或 CustomSelect 承接。',
    },
  ],
});
