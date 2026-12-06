module.exports = {
  extends: ['stylelint-config-standard'],
  plugins: [
    'stylelint-declaration-strict-value',
    './scripts/stylelint/no-legacy-style-tokens.cjs',
  ],
  defaultSeverity: 'warning',
  ignoreFiles: ['**/node_modules/**', '**/dist/**', '**/dist_build/**', 'packages/plugins/mindmap/**'],
  overrides: [
    {
      files: ['**/*.vue'],
      customSyntax: 'postcss-html',
    },
    {
      files: [
        'apps/renderer/app/styles/tokens/base.css',
        'apps/renderer/app/styles/themes/light.css',
        'apps/renderer/app/styles/themes/dark.css',
      ],
      rules: {
        'scale-unlimited/declaration-strict-value': null,
      },
    },
    {
      // Markdown 命令条收起后的胶囊与命令条之间有变形动画，两种形态的底色和阴影必须是同一份，才不会在过渡中跳一下；
      // 胶囊是 IconButton 不是 CommandBar，所以只这一个文件按文件豁免下面的命令条阴影规则。
      files: ['apps/renderer/domains/editor/styles/components/EditorCommandBar.css'],
      rules: {
        'declaration-property-value-disallowed-list': null,
      },
    },
  ],
  rules: {
    'alpha-value-notation': null,
    'at-rule-empty-line-before': null,
    'at-rule-no-unknown': [true, { ignoreAtRules: ['tailwind'] }],
    'color-function-notation': null,
    'color-function-alias-notation': null,
    'color-hex-length': null,
    'comment-empty-line-before': null,
    'custom-property-empty-line-before': null,
    'custom-property-pattern': null,
    'declaration-property-value-keyword-no-deprecated': null,
    'declaration-block-no-redundant-longhand-properties': null,
    'font-family-name-quotes': null,
    'function-url-quotes': null,
    'import-notation': null,
    'keyframes-name-pattern': null,
    'length-zero-no-unit': null,
    'media-feature-range-notation': null,
    'no-descending-specificity': null,
    'property-no-vendor-prefix': null,
    'rule-empty-line-before': null,
    'selector-class-pattern': null,
    'selector-id-pattern': null,
    'selector-no-vendor-prefix': null,
    'selector-pseudo-class-no-unknown': null,
    'selector-pseudo-element-colon-notation': null,
    'shorthand-property-no-redundant-values': null,
    'value-keyword-case': null,
    'value-no-vendor-prefix': null,
    'linnya/no-legacy-style-tokens': true,
    // 以 html/body/:root 为锚点的 :has 会让页面里任何一次节点增删都重算所有 :has 规则涉及的后代样式，
    // 长文档下每次几十毫秒。全局状态用根元素上的类名或属性表达。
    'selector-disallowed-list': [
      [/^\s*(?:html\s+)?(?:html|body|:root)(?![\w-])[^\s>+~]*:has\(/],
      {
        splitList: true,
        severity: 'error',
        message:
          '不要在 html/body/:root 上使用 :has()：任何节点增删都会触发整页相关样式重算；改用根元素上的类名或属性',
      },
    ],
    // 命令条表面（底色、圆角、--shadow-command-bar）只归 renderer-ui CommandBar 所有（该包不在 lint:style 范围内）。
    // 业务样式抄一份表面，看起来一样、测试也测不出，共享组件一改就会掉队；画布右下角缩放条与审阅条曾这样漏掉。
    // 工具条用 CommandBar，叠在条上的面板用 --shadow-floating-panel。
    'declaration-property-value-disallowed-list': [
      { '/.+/': ['/--shadow-command-bar/'] },
      {
        severity: 'error',
        message:
          '业务样式不要引用 --shadow-command-bar：工具条请用 @linnya/renderer-ui 的 CommandBar，叠在条上的面板用 --shadow-floating-panel',
      },
    ],
    'scale-unlimited/declaration-strict-value': [
      [
        'color',
        'background-color',
        'border-color',
        'border-top-color',
        'border-right-color',
        'border-bottom-color',
        'border-left-color',
        'outline-color',
        'text-decoration-color',
      ],
      {
        ignoreFunctions: true,
        ignoreValues: {
          '': ['transparent', 'currentColor', 'inherit', 'initial', 'unset', 'none'],
        },
      },
    ],
  },
};
