import { expect, it } from 'vitest';

import { verifySlidesBackendDependencies } from '../../../scripts/verify-backend-bundle.mjs';

const workerInputs = [
  'src/backend/engine/DeckAssembler.ts',
  'src/backend/engine/PreparedDeckAssembler.ts',
  'src/backend/engine/FreeformCompiler.ts',
  'src/backend/engine/FreeformPptxCompiler.ts',
  'src/backend/engine/StructuredCompiler.ts',
  'src/backend/engine/assets/imageSizing.ts',
  'src/backend/engine/patch/PatchCompiler.ts',
  'src/backend/features/presentationBuildExecution/functions/materializePresentationPptx.ts',
];

function verifyEntry(entryInput) {
  const bundlePath = 'dist/backend/index.cjs';
  const presentationBuildWorkerPath = 'dist/backend/presentation-build-worker.cjs';
  const outputs = {
    [bundlePath]: { inputs: { [entryInput]: { bytesInOutput: 1 } } },
    [presentationBuildWorkerPath]: {
      inputs: Object.fromEntries(workerInputs.map(input => [input, { bytesInOutput: 1 }])),
      imports: [],
    },
  };
  verifySlidesBackendDependencies({ metafile: { outputs }, bundlePath, presentationBuildWorkerPath });
}

it('允许后端入口编排构建，PPTX 生成模块只进入 Worker', () => {
  const orchestration =
    'src/backend/features/presentationBuildExecution/orchestration/createPresentationBuildDeckAssembler.ts';
  expect(() => verifyEntry(orchestration)).not.toThrow();
});

it.each(workerInputs)('后端入口引入 Worker 私有源码时报告插件相对路径 %s', input => {
  expect(() => verifyEntry(input)).toThrow(
    `Slides backend entry bundles presentation build Worker inputs: ${input}`
  );
});
