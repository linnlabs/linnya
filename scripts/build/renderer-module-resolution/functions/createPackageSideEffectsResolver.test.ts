import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

import { createPackageSideEffectsResolver } from './createPackageSideEffectsResolver.js';

const temporaryDirectories: string[] = [];

function createTempDirectory(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeText(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('createPackageSideEffectsResolver', () => {
  it('resolves boolean and glob array package sideEffects consistently with Vite', () => {
    const root = createTempDirectory('linnya-side-effects-unit-');
    writeJson(path.join(root, 'pure-pkg/package.json'), {
      name: '@example/pure',
      sideEffects: false,
    });
    writeJson(path.join(root, 'css-pkg/package.json'), {
      name: '@example/css',
      sideEffects: ['./src/styles/*.css', './src/styles/**/*.css', '*.scss'],
    });
    writeJson(path.join(root, 'empty-array-pkg/package.json'), {
      name: '@example/empty',
      sideEffects: [],
    });
    writeJson(path.join(root, 'default-pkg/package.json'), {
      name: '@example/default',
    });

    const resolveSideEffects = createPackageSideEffectsResolver();

    expect(resolveSideEffects(path.join(root, 'pure-pkg/src/index.ts'), false)).toBe(false);
    expect(resolveSideEffects(path.join(root, 'empty-array-pkg/src/index.ts'), false)).toBe(false);
    expect(resolveSideEffects(path.join(root, 'default-pkg/src/index.ts'), false)).toBe(true);

    expect(resolveSideEffects(path.join(root, 'css-pkg/src/index.ts'), false)).toBe(false);
    expect(resolveSideEffects(path.join(root, 'css-pkg/src/styles/tokens.css'), false)).toBe(true);
    expect(resolveSideEffects(path.join(root, 'css-pkg/src/styles/nested/theme.css'), false)).toBe(true);
    expect(resolveSideEffects(path.join(root, 'css-pkg/src/components/button.scss'), false)).toBe(true);
    expect(resolveSideEffects(path.join(root, 'css-pkg/src/components/button.css'), false)).toBe(false);
  });

  it('walks past anonymous module-type manifests but stops at named package boundaries', () => {
    const root = createTempDirectory('linnya-side-effects-nested-');
    writeJson(path.join(root, 'outer-pure/package.json'), {
      name: 'outer-pure',
      sideEffects: false,
    });
    writeJson(path.join(root, 'outer-pure/lib/esm/package.json'), {
      type: 'module',
    });
    writeJson(path.join(root, 'outer-pure/packages/inner-named/package.json'), {
      name: 'inner-named',
    });

    const resolveSideEffects = createPackageSideEffectsResolver();

    expect(resolveSideEffects(path.join(root, 'outer-pure/lib/esm/decode.js'), false)).toBe(false);
    expect(resolveSideEffects(path.join(root, 'outer-pure/packages/inner-named/index.js'), false)).toBe(true);
  });

  it('keeps external, virtual, relative, and query module ids at Rollup defaults', () => {
    const root = createTempDirectory('linnya-side-effects-guards-');
    writeJson(path.join(root, 'pure-pkg/package.json'), {
      name: '@example/pure',
      sideEffects: false,
    });

    const resolveSideEffects = createPackageSideEffectsResolver();
    const target = path.join(root, 'pure-pkg/src/Component.vue');

    expect(resolveSideEffects(target, true)).toBe(true);
    expect(resolveSideEffects(`\0${target}`, false)).toBe(true);
    expect(resolveSideEffects(`${target}?vue&type=script&setup=true&lang.ts`, false)).toBe(true);
    expect(resolveSideEffects('virtual:example', false)).toBe(true);
  });

  it('keeps aliased and relative imports of a sideEffects:false barrel identical regardless of load order', async () => {
    const root = createTempDirectory('linnya-side-effects-race-');
    writeJson(path.join(root, 'package.json'), { name: 'fixture-root', type: 'module' });
    writeJson(path.join(root, 'packages/schemas/package.json'), {
      name: '@fixture/schemas',
      type: 'module',
      sideEffects: false,
    });
    writeText(
      path.join(root, 'packages/schemas/src/commands/shared.js'),
      'export const SHARED_LEVEL = globalThis.__sharedLevel ?? "standard";\n',
    );
    writeText(
      path.join(root, 'packages/schemas/src/commands/settings.js'),
      'export const SETTINGS_KEY = globalThis.__settingsKey ?? "cmd";\n',
    );
    writeText(
      path.join(root, 'packages/schemas/src/commands/index.js'),
      'export * from "./shared.js";\nexport * from "./settings.js";\n',
    );
    writeText(
      path.join(root, 'packages/schemas/src/index.js'),
      'export * from "./commands/index.js";\n',
    );
    writeText(path.join(root, 'src/labels.js'), 'export const LABEL = globalThis.__label ?? "Permission";\n');
    writeText(
      path.join(root, 'src/otherTab.js'),
      'import { LABEL } from "./labels.js";\nexport function renderOther() { return LABEL; }\n',
    );
    writeText(
      path.join(root, 'src/asyncTab.js'),
      [
        'import { SHARED_LEVEL, SETTINGS_KEY } from "@fixture/schemas/commands";',
        'import { LABEL } from "./labels.js";',
        'export function renderTab() { return `${LABEL}:${SHARED_LEVEL}:${SETTINGS_KEY}`; }',
        '',
      ].join('\n'),
    );
    writeText(
      path.join(root, 'src/entry.js'),
      [
        'import { SHARED_LEVEL } from "@fixture/schemas";',
        'globalThis.__boot = [SHARED_LEVEL, () => import("./asyncTab.js"), () => import("./otherTab.js")];',
        '',
      ].join('\n'),
    );

    async function runWithDelay(
      outName: string,
      delayedSuffix: string,
      useResolver: boolean,
    ): Promise<{
      readonly moduleSideEffects: boolean | 'no-treeshake' | undefined;
      readonly outputs: Readonly<Record<string, string>>;
    }> {
      const outDir = path.join(root, outName);
      let commandsBarrelSideEffects: boolean | 'no-treeshake' | undefined;

      await build({
        root,
        configFile: false,
        logLevel: 'silent',
        resolve: {
          alias: [
            { find: /^@fixture\/schemas$/, replacement: path.join(root, 'packages/schemas/src/index.js') },
            { find: /^@fixture\/schemas\/(.+)$/, replacement: `${path.join(root, 'packages/schemas/src')}/$1` },
          ],
        },
        plugins: [
          {
            name: 'deterministic-order-probe',
            enforce: 'pre',
            async load(id) {
              if (id.endsWith(delayedSuffix)) {
                await new Promise(resolve => setTimeout(resolve, 25));
              }
              return null;
            },
            buildEnd() {
              const targetId = [...this.getModuleIds()].find(id => id.endsWith('/commands/index.js'));
              if (targetId) {
                commandsBarrelSideEffects = this.getModuleInfo(targetId)?.moduleSideEffects;
              }
            },
          },
        ],
        build: {
          outDir,
          minify: false,
          rollupOptions: {
            input: path.join(root, 'src/entry.js'),
            ...(useResolver
              ? {
                  treeshake: {
                    moduleSideEffects: createPackageSideEffectsResolver(),
                  },
                }
              : {}),
          },
        },
      });

      const assetsDir = path.join(outDir, 'assets');
      const outputs: Record<string, string> = {};
      for (const fileName of fs.readdirSync(assetsDir).sort()) {
        outputs[fileName] = fs.readFileSync(path.join(assetsDir, fileName), 'utf8');
      }
      return { moduleSideEffects: commandsBarrelSideEffects, outputs };
    }

    // 先验证该夹具在未启用回退时确实复现“谁先到达谁决定 moduleSideEffects”的竞态，并引发分块漂移。
    const baselineRelativeFirst = await runWithDelay('out-base-rel', '/src/asyncTab.js', false);
    const baselineAliasFirst = await runWithDelay('out-base-alias', '/packages/schemas/src/index.js', false);
    expect(baselineRelativeFirst.moduleSideEffects).toBe(false);
    expect(baselineAliasFirst.moduleSideEffects).toBe(true);
    expect(baselineAliasFirst.outputs).not.toEqual(baselineRelativeFirst.outputs);

    // 启用回退后，无论相对导入还是别名导入先到达，moduleSideEffects 与产物字节都完全一致。
    const fixedRelativeFirst = await runWithDelay('out-fixed-rel', '/src/asyncTab.js', true);
    const fixedAliasFirst = await runWithDelay('out-fixed-alias', '/packages/schemas/src/index.js', true);

    expect(fixedRelativeFirst.moduleSideEffects).toBe(false);
    expect(fixedAliasFirst.moduleSideEffects).toBe(false);
    expect(fixedAliasFirst.outputs).toEqual(fixedRelativeFirst.outputs);
  });
});
