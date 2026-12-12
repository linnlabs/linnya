import { describe, expect, it } from 'vitest';

import { RENDERER_ENTRY_BUDGET } from '../definitions/rendererEntryBudget.mjs';
import {
  evaluateRendererEntryBudget,
  parseHtmlInitialAssets,
} from './rendererEntryBudget.mjs';

function makeTrace(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'linnya-bundle-build-trace',
    buildTarget: 'desktop/renderer',
    tool: { name: 'vite-rollup', version: '6.4.5' },
    workingDirectory: '.',
    buildInputs: [],
    outputs: [
      {
        type: 'chunk',
        path: 'dist/renderer/assets/index-abc.js',
        size: 1_200_000,
        sha256: 'a',
        entryPoint: 'index.html',
        inputAttribution: 'module-contribution',
        inputs: [{ inputId: 'workspace:apps/renderer/app/main.js', bytesInOutput: 1000 }],
        externalImports: [],
      },
      {
        type: 'chunk',
        path: 'dist/renderer/assets/vendor-vue-abc.js',
        size: 120_000,
        sha256: 'b',
        inputAttribution: 'module-contribution',
        inputs: [{ inputId: 'npm:vue@3.5.44:dist/vue.runtime.esm-bundler.js', bytesInOutput: 120_000 }],
        externalImports: [],
      },
      {
        type: 'asset',
        path: 'dist/renderer/assets/index-abc.css',
        size: 480_000,
        sha256: 'c',
        inputAttribution: 'build-wide',
        inputs: [],
        externalImports: [],
      },
    ],
    ...overrides,
  };
}

const sampleHtml = `<!doctype html>
<html>
  <head>
    <script type="module" crossorigin src="./assets/index-abc.js"></script>
    <link rel="modulepreload" crossorigin href="./assets/vendor-vue-abc.js">
    <link rel="stylesheet" crossorigin href="./assets/index-abc.css">
  </head>
</html>`;

describe('rendererEntryBudget', () => {
  it('解析 index.html 的首屏 JS 与 CSS 清单', () => {
    expect(parseHtmlInitialAssets(sampleHtml)).toEqual({
      jsPaths: [
        'dist/renderer/assets/index-abc.js',
        'dist/renderer/assets/vendor-vue-abc.js',
      ],
      cssPaths: [
        'dist/renderer/assets/index-abc.css',
      ],
    });
  });

  it('首屏体积与依赖都在预算内时通过', () => {
    const result = evaluateRendererEntryBudget({
      trace: makeTrace(),
      indexHtml: sampleHtml,
    });
    expect(result.passed).toBe(true);
    expect(result.metrics).toEqual({
      entryChunkPath: 'dist/renderer/assets/index-abc.js',
      entryChunkJsBytes: 1_200_000,
      initialJsBytes: 1_320_000,
      initialCssBytes: 480_000,
      initialJsCount: 2,
      initialCssCount: 1,
    });
    expect(result.failures).toEqual([]);
  });

  it('任一首屏体积超预算时失败', () => {
    const result = evaluateRendererEntryBudget({
      trace: makeTrace(),
      indexHtml: sampleHtml,
      budget: {
        ...RENDERER_ENTRY_BUDGET,
        maxEntryChunkJsBytes: 1_000_000,
        maxInitialJsBytes: 1_300_000,
        maxInitialCssBytes: 400_000,
      },
    });
    expect(result.passed).toBe(false);
    expect(result.failures).toHaveLength(3);
  });

  it('禁止包（如 konva、katex、@tiptap/core）回流首屏时失败', () => {
    const trace = makeTrace();
    trace.outputs[1].inputs.push(
      { inputId: 'npm:konva@10.2.3:lib/Core.js', bytesInOutput: 50_000 },
      { inputId: 'npm:@tiptap/core@3.31.3:dist/index.js', bytesInOutput: 40_000 },
    );
    const result = evaluateRendererEntryBudget({
      trace,
      indexHtml: sampleHtml,
    });
    expect(result.passed).toBe(false);
    expect(result.forbiddenHits).toEqual([
      { packageName: 'konva', outputPath: 'dist/renderer/assets/vendor-vue-abc.js' },
      { packageName: '@tiptap/core', outputPath: 'dist/renderer/assets/vendor-vue-abc.js' },
    ]);
  });

  it('index.html 引用的产物缺失于 bundle-trace 时 fail-closed', () => {
    const result = evaluateRendererEntryBudget({
      trace: makeTrace({ outputs: makeTrace().outputs.slice(0, 1) }),
      indexHtml: sampleHtml,
    });
    expect(result.passed).toBe(false);
    expect(result.failures.some(message => message.includes('vendor-vue-abc.js'))).toBe(true);
    expect(result.failures.some(message => message.includes('index-abc.css'))).toBe(true);
  });
});
