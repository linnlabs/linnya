import js from '@eslint/js';
import typescriptEslint from '@typescript-eslint/eslint-plugin';
import typescriptParser from '@typescript-eslint/parser';
import vuePlugin from 'eslint-plugin-vue';
import vueParser from 'vue-eslint-parser';
import globals from 'globals';
import {
  FRONTEND_BLOCKING_FLOATING_UI_RULES,
  FRONTEND_BLOCKING_POSITION_RULES,
  FRONTEND_BLOCKING_SCRIPT_RULES,
  FRONTEND_BLOCKING_TEMPLATE_RULES,
  linnyaReusePlugin,
} from './scripts/eslint/linnyaReusePlugin.mjs';

const nodeGlobals = {
  ...globals.node,
  TextDecoder: 'readonly',
  TextEncoder: 'readonly',
};

// 渲染端的定时器和帧回调只能经 @linnya/renderer-ui 的调度函数使用：它们随组件卸载自动取消，
// 名字说明意图；直接调用常被拿来“推迟一下”掩盖时序问题。
const RAW_RENDERER_SCHEDULERS = [
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'requestIdleCallback',
  'queueMicrotask',
];
const RAW_RENDERER_SCHEDULER_MESSAGE = [
  '渲染端不直接调用它：组件卸载后它照样执行，也常被拿来掩盖时序问题。',
  '改用 @linnya/renderer-ui 的调度函数：延迟、防抖、节流用 Timer；轮询用 RepeatingTimer；',
  '滚动和拖拽合并到每帧一次用 FrameBatch；动画用 FrameLoop。',
  '组件 setup 里用 useTimer / useRepeatingTimer / useFrameBatch / useFrameLoop，卸载时自动取消；',
  '组件外用对应的 create… 版本，并在自己的收尾里 cancel / stop。',
  '读布局或开始过渡用 onNextFrame / onNextPaint（返回取消函数；await 用 nextFrame / nextPaint）。',
  '等若干毫秒用 @linnya/foundation 的 sleep。',
  '如果只是想推迟一下等某个状态生效，先找到它真正就绪的信号。',
].join('');

const GIT_LS_FILES_MESSAGE = [
  '列 Git 文件用 scripts/source-analysis/listGitFiles.mjs 的 listGitFiles：',
  '它统一加 -z（不加时中文路径会被转义，existsSync 等判断悄悄失败）并放宽输出上限（清单超过 1 MiB 时 execFileSync 直接抛错）。',
  '只要工作区实际存在的自有文件时用 listWorkingTreePaths。',
].join('');

// 只读快照显式选 deferred。插件历史窄端口只开放 immediate，宿主在实现端统一取得写锁。
const sqliteTransactionCall = 'CallExpression[callee.property.name="transaction"]';
const readSnapshot = ':not(MemberExpression[property.name="deferred"] > CallExpression.object)';
const explicitWrite = ':not(MemberExpression[property.name="immediate"] > CallExpression.object)';
// 连接覆写 transaction 时须把父类工厂原样交还，锁模式由实际执行事务的调用方选择。
const returnParentFactory = ':not(MethodDefinition[key.name="transaction"] ReturnStatement > CallExpression[callee.object.type="Super"])';
const transactionTestFiles = ['**/__tests__/**', '**/testkit/**', '**/test-utils/**', '**/testing/**', '**/fixtures/**', '**/*.test.*', '**/*.spec.*'];
const sqliteWriteMessage = '工作区写事务使用 createWorkspaceWriteTransaction；只读快照显式使用 deferred。';

// App Server 的 stdout 只承载控制协议帧；Node 默认把 Worker 的 stdout 接到父线程 stdout，
// 线程里打印一行就会让后台按协议错误退出。Host 用 createDiagnosticOutputWorker，插件用 @plugin/backend/workerThread。
const RAW_WORKER_MESSAGE = 'Worker 的输出必须走诊断流：Host 用 src/infra/task-queue/diagnosticOutputWorker 的 createDiagnosticOutputWorker，插件 Backend 用 @plugin/backend/workerThread 的 createPluginWorkerThread（任务队列形态用 @plugin/backend/workerQueue）。';
const RAW_WORKER_IMPORT_PATHS = ['node:worker_threads', 'worker_threads'].map(name => ({
  name,
  importNames: ['Worker'],
  allowTypeImports: true,
  message: RAW_WORKER_MESSAGE,
}));
const rawWorkerSources = ['src/**/*.{cjs,cts,js,mjs,mts,ts}', 'packages/plugins/*/src/backend/**/*.{cjs,cts,js,mjs,mts,ts}'];
const rawWorkerIgnores = [
  'src/infra/task-queue/diagnosticOutputWorker.ts',
  // 测试直接起线程验证 Worker 自身行为，不运行在 App Server 控制通道上。
  '**/__tests__/**', '**/*.test.*', '**/*.spec.*',
];

const rendererReuseConsumerFiles = [
  'apps/renderer/**/*.{cjs,cts,js,mjs,mts,ts,tsx,vue}',
  'packages/plugins/*/src/renderer/**/*.{cjs,cts,js,mjs,mts,ts,tsx,vue}',
];
const rendererReuseTestIgnores = [
  'packages/plugins/mindmap/**',
  '**/__tests__/**',
  '**/__test__/**',
  '**/__test-helpers__/**',
  '**/test-utils/**',
  '**/testkit/**',
  '**/testing/**',
  '**/fixtures/**',
  '**/*.test.*',
  '**/*.spec.*',
];

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist_build/**',
      '**/coverage/**',
      'packages/parser-wasm/pkg*/**',
      'packages/parser-wasm/target/**',
    ],
  },
  {
    // 每条规则只有 error 或 off：警告没人看，只会淹没信号。旧问题记在 eslint-suppressions.json，
    // 见 docs/development/build-and-test.md 的“代码检查基线”。
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  {
    ...js.configs.recommended,
    files: ['**/*.{cjs,js,mjs}'],
    languageOptions: {
      ...js.configs.recommended.languageOptions,
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...nodeGlobals, ...globals.browser },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-console': 'off',
      // 模块里的 /* global */ 注释重复声明 Node 内置全局不会覆盖任何东西，不算重复声明。
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },
  {
    // Slides 示例与内置灵感样张在沙箱里运行，createSlide 等 DSL 全局由 slides-skill 门禁、
    // builtinInspirations 测试按沙箱声明编译检查。
    files: [
      'packages/plugins/slides/resources/skills/slides-design/references/examples/**/*.js',
      'packages/plugins/slides/resources/inspirations/*/sample.js',
    ],
    rules: { 'no-undef': 'off' },
  },
  {
    files: ['**/*.{cts,mts,ts,tsx}'],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
      globals: { ...nodeGlobals, ...globals.browser },
    },
    plugins: { '@typescript-eslint': typescriptEslint },
    rules: {
      ...typescriptEslint.configs.recommended.rules,
      'no-undef': 'off',
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Sandbox 声明提供给独立 deck.js 源码，不能按宿主文件的引用数删掉公开 DSL 类型。
    files: ['packages/plugins/slides/src/backend/sandbox/pptComposeProfile.ambient.d.ts'],
    rules: { '@typescript-eslint/no-unused-vars': 'off' },
  },
  {
    files: rawWorkerSources,
    ignores: rawWorkerIgnores,
    rules: { 'no-restricted-imports': ['error', { paths: RAW_WORKER_IMPORT_PATHS }] },
  },
  {
    // 编辑时就提示构建路径的值导入。其他与 Host 共用的模块由构建门禁按实际 Worker 依赖图检查。
    files: [
      'packages/plugins/slides/src/backend/features/presentationBuildExecution/{functions,infrastructure}/**/*.ts',
      'packages/plugins/slides/src/backend/codegen/compose/**/*.ts',
      'packages/plugins/slides/src/backend/engine/{assets,chart,mathFormula,pptx,shape,svgGraphic,table,visual}/**/*.ts',
      'packages/plugins/slides/src/backend/engine/{*Compiler,PreparedDeckAssembler,text/textLayoutPptxOptions}.ts',
      'packages/plugins/slides/src/backend/sandbox/pptComposeProfile.ts',
    ],
    ignores: ['**/__tests__/**', '**/*.test.ts', '**/*.spec.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{
          name: '@plugin/slides/shared',
          allowTypeImports: true,
          message: '构建 Worker 只能从 @plugin/slides/shared/* 语义子入口导入运行时值，避免加载插件清单和 Agent 身份。',
        }, ...RAW_WORKER_IMPORT_PATHS],
      }],
    },
  },
  // ESLint 不检查排版：Vue 只启用防错规则（essential），再加几条有语义的规则。
  ...vuePlugin.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    rules: {
      'vue/no-v-html': 'error',
      'vue/require-explicit-emits': 'error',
      'vue/no-template-shadow': 'error',
      'vue/no-lone-template': 'error',
      'vue/no-multiple-slot-args': 'error',
      'vue/no-required-prop-with-default': 'error',
    },
  },
  {
    files: ['apps/renderer/**/*.vue', 'packages/**/*.vue', 'scripts/development/features/ui-gallery/**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: typescriptParser,
        ecmaVersion: 'latest',
        sourceType: 'module',
        extraFileExtensions: ['.vue'],
      },
      globals: globals.browser,
    },
  },
  {
    files: ['apps/renderer/**/*.{cjs,js,mjs,ts,tsx,vue}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'child_process',
              message: 'Renderer 只能通过 preload/IPC 使用命令能力。',
            },
            {
              name: 'node:child_process',
              message: 'Renderer 只能通过 preload/IPC 使用命令能力。',
            },
          ],
          patterns: [
            {
              regex: '^(@linnlabs/)?linnkit/runtime-kernel($|/(?!events$).+)',
              message: 'Renderer 只能消费 browser-safe Linnkit 合同或 events 子入口。',
            },
            {
              regex: 'infra/adapters/command-runtime/(macos|windows)',
              message: 'Renderer 不能导入平台命令 adapter。',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'apps/renderer/**/*.{js,mjs,ts,tsx,vue}',
      'packages/renderer-ui/src/**/*.{ts,vue}',
      'packages/plugins/*/src/renderer/**/*.{js,mjs,ts,tsx,vue}',
    ],
    ignores: [
      '**/__tests__/**',
      '**/__test-helpers__/**',
      '**/test-utils/**',
      '**/testkit/**',
      '**/*.test.*',
      '**/*.spec.*',
      'packages/renderer-ui/src/features/scheduling/**',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        ...RAW_RENDERER_SCHEDULERS.map(name => ({ name, message: RAW_RENDERER_SCHEDULER_MESSAGE })),
      ],
      'no-restricted-properties': [
        'error',
        ...['window', 'globalThis', 'self'].flatMap(object => RAW_RENDERER_SCHEDULERS.map(property => ({
          object,
          property,
          message: RAW_RENDERER_SCHEDULER_MESSAGE,
        }))),
      ],
    },
  },
  {
    files: rendererReuseConsumerFiles,
    ignores: rendererReuseTestIgnores,
    plugins: { 'linnya-reuse': linnyaReusePlugin },
    rules: FRONTEND_BLOCKING_SCRIPT_RULES,
  },
  {
    files: rendererReuseConsumerFiles,
    ignores: [
      ...rendererReuseTestIgnores,
      // 带箭头的引用卡片需要 Floating UI arrow 中间件计算的箭头坐标，useAnchoredPosition 不覆盖箭头几何。
      'apps/renderer/domains/conversation/ui/message/components/citation/ConversationCitationPopover.vue',
      // ProseMirror NodeView 内的文档引用预览是命令式 DOM 浮层（不在 Vue 组件 setup 生命周期内），且需按帧读取 size 中间件的可用宽高。
      'apps/renderer/domains/editor/features/document-references/ui/positionDocumentReferencePreview.ts',
    ],
    plugins: { 'linnya-reuse': linnyaReusePlugin },
    rules: { ...FRONTEND_BLOCKING_FLOATING_UI_RULES, ...FRONTEND_BLOCKING_POSITION_RULES },
  },
  {
    files: ['apps/renderer/**/*.vue', 'packages/plugins/*/src/renderer/**/*.vue'],
    ignores: rendererReuseTestIgnores,
    plugins: { 'linnya-reuse': linnyaReusePlugin },
    rules: FRONTEND_BLOCKING_TEMPLATE_RULES,
  },
  {
    files: ['src/domains/**/*.{cjs,cts,js,mjs,mts,ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // 同一规则的后一段配置会整体覆盖前一段，这里要带上 Worker 输出的限制。
          paths: RAW_WORKER_IMPORT_PATHS,
          patterns: [
            {
              regex: '(^|/)src/(app-hosts|electron-main)/',
              message: 'Domain 只能通过 port、contract、event 或 app-level orchestration 协作。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: [...transactionTestFiles, 'src/infra/sqlite/workspaceWriteTransaction.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: sqliteTransactionCall + readSnapshot + returnParentFactory,
        message: sqliteWriteMessage,
      }],
    },
  },
  {
    // 定时任务调用的是领域端口；只有对应的 SQLite adapter 能决定取锁方式。
    files: ['src/app-hosts/linnya/application/scheduled-tasks/orchestration/createScheduledTask{Scheduler,s}.ts'],
    rules: { 'no-restricted-syntax': ['error', {
      selector: sqliteTransactionCall + readSnapshot + ':not([callee.object.name="store"])',
      message: sqliteWriteMessage,
    }] },
  },
  {
    files: ['packages/plugins/*/src/backend/**/*.ts'],
    ignores: transactionTestFiles,
    rules: {
      'no-restricted-syntax': ['error', {
        selector: sqliteTransactionCall + readSnapshot + explicitWrite,
        message: '插件写事务使用宿主写事务入口或公开数据库端口的 immediate；只读快照使用 deferred。',
      }],
    },
  },
  {
    files: ['scripts/**/*.{cjs,cts,js,mjs,mts,ts}'],
    ignores: ['scripts/source-analysis/listGitFiles.mjs', 'scripts/**/__tests__/**', 'scripts/**/*.test.{mjs,ts}'],
    rules: {
      'no-restricted-syntax': ['error', { selector: 'ArrayExpression > Literal[value="ls-files"]', message: GIT_LS_FILES_MESSAGE }],
    },
  },
];
