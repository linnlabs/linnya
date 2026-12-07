import { configDefaults, defineConfig } from 'vitest/config';
import path from 'path';
import vue from '@vitejs/plugin-vue';

import {
  RENDERER_MODULE_RESOLUTION_CATALOG,
} from './scripts/build/renderer-module-resolution/definitions/rendererModuleResolutionCatalog.js';
import {
  projectRendererViteAliases,
} from './scripts/build/renderer-module-resolution/functions/projectRendererViteAliases.js';
import { TEST_TIME_BUDGET_DIR_ENV } from './scripts/test-runner/features/test-time-budget/definitions/testTimeBudget.js';
import { TestTimeBudgetReporter } from './scripts/test-runner/features/test-time-budget/testTimeBudgetReporter.js';

const rendererAliases = projectRendererViteAliases(
  RENDERER_MODULE_RESOLUTION_CATALOG,
  import.meta.dirname,
  'vitest',
);
const testTimeBudgetDirectory = process.env[TEST_TIME_BUDGET_DIR_ENV];
const publicPluginAliases = projectRendererViteAliases(
  RENDERER_MODULE_RESOLUTION_CATALOG.filter(entry => entry.category === 'plugin-renderer-entry'),
  import.meta.dirname,
  'vitest',
);

export default defineConfig({
  plugins: [vue()],
  test: {
    globals: true,
    environment: 'node',
    // 只有本地 CI 设了目录时才挂：记下耗时贴近超时上限的用例。插件配置继承这一段，一起覆盖。
    // 平时开发与 GitHub 上不设，保持 Vitest 默认报告器。
    ...(testTimeBudgetDirectory
      ? {
          reporters: [
            'default',
            new TestTimeBudgetReporter({ directory: testTimeBudgetDirectory, repositoryRoot: import.meta.dirname }),
          ],
        }
      : {}),
    // 测试只从正式源码根发现；开发数据与冻结 checkout 不是当前源码的测试 owner。
    include: ['{src,apps,packages,scripts}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    exclude: [
      ...configDefaults.exclude,
      // Vitest 不读取 .gitignore；源码根内也会出现构建产物、运行数据和临时副本。
      '**/{dist,dist-ssr,dist_build,dist_electron,dist_release}/**',
      '**/{coverage,.coverage,.nyc_output}/**',
      // storage/logs/temp 也可能是业务目录名；运行数据由 _dev_data owner 边界排除。
      // 仓库根的历史临时构建目录已在 include 范围外，不按同名源码目录一并排除。
      '**/{_dev_data,.linnya-development-data-retired}/**',
      '**/{.turbo,.tmp_*}/**',
      'packages/parser-wasm/{pkg,pkg-node,target}/**',
      'src/infra/adapters/command-runtime/{windows,plugin-cli-client}/native/target/**',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.spec.ts',
        'src/**/example.ts',
        'src/**/index.ts',
      ],
    },
  },
  resolve: {
    // ⚠️ 注意：vite/vitest 的 alias 会进行前缀匹配。
    // 例如 alias '@app' 会劫持 '@app/schemas'，导致把 npm 包 '@app/schemas' 解析到 apps/renderer/app/schemas（不存在）。
    // 因此这里使用数组形式，并把 '@app/schemas' 放在 '@app' 之前做精确命中。
    alias: [
      { find: /^@linnlabs\/linnkit-provider-ai-sdk\/conformance$/, replacement: path.resolve(import.meta.dirname, 'packages/linnkit-provider-ai-sdk/conformance/index.ts') },
      { find: /^@linnlabs\/linnkit-provider-ai-sdk$/, replacement: path.resolve(import.meta.dirname, 'packages/linnkit-provider-ai-sdk/src/index.ts') },
      { find: /^@linnya\/provider-catalog\/runtime-bindings$/, replacement: path.resolve(import.meta.dirname, 'packages/provider-catalog/src/runtime-bindings.ts') },
      { find: /^@linnya\/provider-catalog$/, replacement: path.resolve(import.meta.dirname, 'packages/provider-catalog/src/index.ts') },
      // Linnkit 使用正式 npm 包名，不能在测试配置中 alias 回工作区源码，否则会掩盖发布包漂移。
      { find: /^@linnya\/plugin-host-contract$/, replacement: path.resolve(import.meta.dirname, 'packages/plugin-host-contract/index.ts') },
      { find: /^@linnya\/plugin-host-contract\/backend$/, replacement: path.resolve(import.meta.dirname, 'packages/plugin-host-contract/backend/index.ts') },
      { find: /^@linnya\/plugin-host-contract\/backend\/(.+)$/, replacement: path.resolve(import.meta.dirname, 'packages/plugin-host-contract/backend/$1') },
      { find: /^@linnya\/plugin-host-contract\/renderer$/, replacement: path.resolve(import.meta.dirname, 'packages/plugin-host-contract/renderer/index.ts') },
      { find: /^@linnya\/plugin-host-contract\/renderer\/(.+)$/, replacement: path.resolve(import.meta.dirname, 'packages/plugin-host-contract/renderer/$1') },
      { find: /^@linnya\/color-core\/palette$/, replacement: path.resolve(import.meta.dirname, 'packages/color-core/src/palette/index.ts') },
      { find: /^@linnya\/color-core$/, replacement: path.resolve(import.meta.dirname, 'packages/color-core/src/index.ts') },
      { find: /^@linnya\/foundation$/, replacement: path.resolve(import.meta.dirname, 'packages/foundation/src/index.ts') },
      { find: /^@linnya\/text-diff-core$/, replacement: path.resolve(import.meta.dirname, 'packages/text-diff-core/src/index.ts') },
      { find: /^@linnya\/text-measurement-core$/, replacement: path.resolve(import.meta.dirname, 'packages/text-measurement-core/src/index.ts') },
      { find: /^@linnya\/citation-domain\/conversation-presentation$/, replacement: path.resolve(import.meta.dirname, 'src/domains/citation/conversation-presentation.ts') },
      { find: /^@linnya\/citation-domain\/markdown-reference$/, replacement: path.resolve(import.meta.dirname, 'src/domains/citation/markdown-reference.ts') },
      // 与 vite.config.mjs / tsconfig.json 保持一致，renderer 集成测试直接读取仓内 Markdown 解析器源码。
      { find: /^stream-markdown-parser$/, replacement: path.resolve(import.meta.dirname, 'packages/stream-markdown-parser/src/index.ts') },

      // 跨 owner 测试只读取正式公开入口；其投影必须早于通用 SDK alias。
      ...publicPluginAliases,
      { find: /^@plugin\/slides\/shared$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/shared/index.ts') },
      { find: /^@plugin\/slides\/shared\/(.+)$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/shared/$1') },
      { find: /^@plugin\/slides\/backend$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/index.ts') },
      { find: /^@plugin\/slides\/backend-codegen$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/codegen/index.ts') },
      { find: /^@plugin\/slides\/backend-cli-contract$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/features/presentationCli/contract.ts') },
      { find: /^@plugin\/slides\/backend-coordinator$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/coordinator/index.ts') },
      { find: /^@plugin\/slides\/backend-engine-core$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/engine/core.ts') },
      { find: /^@plugin\/slides\/backend-ipc$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/ipc/index.ts') },
      { find: /^@plugin\/slides\/backend-sandbox$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/sandbox/index.ts') },
      { find: /^@plugin\/slides\/backend-tool-classes$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/toolClasses/index.ts') },
      { find: /^@plugin\/slides\/backend-tools$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/tools/index.ts') },
      { find: /^@linnya\/slides-mathjax-runtime$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/backend/engine/mathFormula/runtime/mathJaxSvgRuntime.ts') },
      { find: /^@plugin\/slides\/renderer$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/slides/src/renderer/index.ts') },
      { find: /^@plugin\/base\/renderer$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/base/src/renderer/index.ts') },
      { find: /^@plugin\/base\/backend$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/base/src/backend/index.ts') },
      { find: /^@plugin\/canvas\/backend-test-support$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/canvas/src/backend/test-support.ts') },
      { find: /^@plugin\/canvas\/backend$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/canvas/src/backend/index.ts') },
      { find: /^@plugin\/canvas\/shared$/, replacement: path.resolve(import.meta.dirname, 'packages/plugins/canvas/src/shared/index.ts') },
      { find: /^@plugin\/(.+)$/, replacement: path.resolve(import.meta.dirname, 'src/plugin-sdk/$1') },

      // npm 包：@app/schemas（workspace 本地包）
      { find: '@app/schemas', replacement: path.resolve(import.meta.dirname, 'packages/schemas/src') },

      { find: '@transcription', replacement: path.resolve(import.meta.dirname, 'src/features/transcription') },
      { find: '@core', replacement: path.resolve(import.meta.dirname, 'src/core') },
      // 🔥 后端别名：必须放在 '@shared' 之前做精确命中，避免被前端 '@shared' 劫持
      { find: '@shared/logger', replacement: path.resolve(import.meta.dirname, 'src/shared/logger') },
      { find: '@shared/utils', replacement: path.resolve(import.meta.dirname, 'src/shared/utils') },
      { find: '@shared/index', replacement: path.resolve(import.meta.dirname, 'src/shared/index') },
      { find: '@shared/constants', replacement: path.resolve(import.meta.dirname, 'src/shared/constants') },
      { find: '@infra', replacement: path.resolve(import.meta.dirname, 'src/infra') },
      { find: '@shared', replacement: path.resolve(import.meta.dirname, 'apps/renderer/shared') },
      { find: /^src\/(.+)$/, replacement: path.resolve(import.meta.dirname, 'src/$1') },

      // 前端路径别名，与 vite.config.mjs / tsconfig.json 保持一致，便于在测试阶段及早发现路径问题
      { find: '@', replacement: path.resolve(import.meta.dirname, 'apps/renderer') },
      { find: '@app', replacement: path.resolve(import.meta.dirname, 'apps/renderer/app') },
      // 默认 Vitest 仍承载一部分跨 Host/Renderer 集成测试；未被旧全仓 alias 命中的
      // Renderer package 入口必须复用正式 catalog，不能再手写一份路径。
      ...rendererAliases,
    ],
  },
});
