import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { verifySlidesCliDependencies } from '../../../scripts/verify-cli-bundle.mjs';

function verifyInputs(...paths) {
  verifySlidesCliDependencies({ inputs: Object.fromEntries(paths.map(path => [path, {}])) });
}

it('允许按需加载宿主模块，拒绝绕开宿主解析器的原生动态导入', async () => {
  const bundle = async (nativeImport) => build({
    stdin: { contents: "exports.load = () => import('sharp')" },
    platform: 'node',
    format: 'cjs',
    bundle: true,
    external: ['sharp'],
    supported: { 'dynamic-import': nativeImport },
    metafile: true,
    write: false,
  });
  const native = await bundle(true);
  const lowered = await bundle(false);
  expect(() => verifySlidesCliDependencies(native.metafile)).toThrow(/import\(\).*sharp/);
  expect(() => verifySlidesCliDependencies(lowered.metafile)).not.toThrow();
});

it('允许独立命令用 Acorn 定位源码并调用栅格引擎', () => {
  expect(() => verifyInputs(
    '../../../node_modules/acorn/dist/acorn.mjs',
    'src/shared/slideRasterization/index.ts',
    'src/backend/features/presentationSvgGraphicOwnership/assetReader.ts',
  )).not.toThrow();
});

it.each([
  ['src/shared/index.ts', 'Slides shared barrel'],
  ['plugin.json', 'Slides plugin manifest'],
  ['../../schemas/src/plugins/manifest.ts', 'plugin manifest schema'],
  ['../../../node_modules/semver/classes/range.js', 'semver'],
  ['../../../node_modules/@xmldom/xmldom/lib/dom.js', 'SVG authoring XML parser'],
  ['../../../node_modules/jszip/lib/index.js', 'PPTX archive codecs'],
  ['../../../node_modules/.pnpm/pako@1.0.11/node_modules/pako/lib/zlib/inflate.js', 'PPTX archive codecs'],
  ['../../../node_modules/@chenglou/pretext/dist/analysis.js', 'browser text measurement'],
])('独立命令引入 %s 时按依赖类别报错', (input, label) => {
  expect(() => verifyInputs(input)).toThrow(label);
});
