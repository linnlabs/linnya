import path from 'node:path';

import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const MAIN_FACING_ENTRY = path.resolve(
  'src/electron-main/commands/runner-runtime/createElectronCommandRunnerProcessPort.ts',
);
const UTILITY_CHILD_ENTRY = path.resolve(
  'src/infra/adapters/command-runtime/runner/child/commandRunnerUtilityProcess.ts',
);
const NODE_RUNNER_DISPATCHER_ENTRY = path.resolve(
  'src/infra/adapters/command-runtime/runner/entry/commandRunnerProcess.ts',
);
const NODE_RUNNER_DARWIN_ENTRY = path.resolve(
  'src/infra/adapters/command-runtime/runner/entry/commandRunnerProcess.darwin.ts',
);
const NODE_RUNNER_WIN32_ENTRY = path.resolve(
  'src/infra/adapters/command-runtime/runner/entry/commandRunnerProcess.win32.ts',
);
const UTILITY_RUNNER_DARWIN_ENTRY = path.resolve(
  'src/infra/adapters/command-runtime/runner/entry/commandRunnerUtilityProcess.darwin.ts',
);
const UTILITY_RUNNER_WIN32_ENTRY = path.resolve(
  'src/infra/adapters/command-runtime/runner/entry/commandRunnerUtilityProcess.win32.ts',
);

const CHILD_ONLY_RUNTIME_SEGMENTS = [
  '/local-process-runtime/windows/functions/loadVerifiedWindowsNativeRuntimeModule.ts',
  '/local-process-runtime/windows/functions/loadWindowsOwnedPipeNativeBinding.ts',
  '/local-process-runtime/windows/functions/windowsNativeBindingContract.ts',
  '/command-runtime/windows/functions/loadWindowsOwnedPtyNativeBinding.ts',
  '/command-runtime/platform-runtime/orchestration/createCommandRunnerPlatformLauncher.ts',
] as const;

async function readBundledInputs(input: {
  readonly entry: string;
  readonly external: readonly string[];
}): Promise<readonly string[]> {
  const result = await build({
    entryPoints: [input.entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    metafile: true,
    minifyWhitespace: true,
    minifySyntax: true,
    external: [...input.external],
    define: { 'import.meta.url': '__linnyaTestUrl' },
    logLevel: 'silent',
    tsconfig: path.resolve('tsconfig.json'),
  });
  const output = Object.values(result.metafile.outputs)[0];
  if (!output) throw new Error(`esbuild produced no output for ${input.entry}`);
  return Object.keys(output.inputs).map(filePath => (
    filePath.split('\\').join('/')
  ));
}

describe('Electron main host-safe command runtime boundary', () => {
  it('main-facing runner composition只打包纯配置，不吸入 child-only native loader', async () => {
    const bundledInputs = await readBundledInputs({
      entry: MAIN_FACING_ENTRY,
      external: ['electron'],
    });
    expect(bundledInputs.some(filePath => (
      filePath.endsWith(
        '/local-process-runtime/platform-runtime/definitions/localProcessPlatformRuntime.ts',
      )
    ))).toBe(true);

    for (const forbiddenSegment of CHILD_ONLY_RUNTIME_SEGMENTS) {
      expect(
        bundledInputs.some(filePath => filePath.endsWith(forbiddenSegment)),
        `Electron main bundle unexpectedly included ${forbiddenSegment}`,
      ).toBe(false);
    }
  });

  it('Utility child 打包唯一 verified loader，并同时保留 pipe 与 PTY 窄 wrapper', async () => {
    const bundledInputs = await readBundledInputs({
      entry: UTILITY_CHILD_ENTRY,
      external: ['node-pty'],
    });

    for (const requiredSegment of CHILD_ONLY_RUNTIME_SEGMENTS) {
      expect(
        bundledInputs.some(filePath => filePath.endsWith(requiredSegment)),
        `Command Utility bundle is missing ${requiredSegment}`,
      ).toBe(true);
    }
  });
});

describe('Platform-split command runner bundle boundaries', () => {
  it('Windows runner 入口绝不包含 macOS SRT、node-forge、socks 或 macOS 实现', async () => {
    for (const entry of [NODE_RUNNER_WIN32_ENTRY, UTILITY_RUNNER_WIN32_ENTRY]) {
      const bundledInputs = await readBundledInputs({
        entry,
        external: ['node-pty'],
      });
      const forbiddenPatterns = [
        '@anthropic-ai/sandbox-runtime',
        'node-forge',
        '/socks/',
        'node-pty',
        '/command-runtime/macos/',
        '/local-process-runtime/macos/',
      ];
      for (const pattern of forbiddenPatterns) {
        expect(
          bundledInputs.some(filePath => filePath.includes(pattern)),
          `${path.basename(entry)} unexpectedly bundled ${pattern}`,
        ).toBe(false);
      }
      const schemaInputs = bundledInputs.filter(filePath => (
        filePath.startsWith('packages/schemas/')
      ));
      expect(schemaInputs.length).toBeLessThanOrEqual(11);
      expect(schemaInputs.some(filePath => filePath.endsWith('/commandApproval.ts'))).toBe(false);
      expect(schemaInputs.some(filePath => filePath.endsWith('/commandToolDisplay.ts'))).toBe(false);
    }
  });

  it('macOS runner 入口不包含 Windows 实现，且通过 @app/schemas sideEffects:false 裁剪无关 schema', async () => {
    for (const entry of [NODE_RUNNER_DARWIN_ENTRY, UTILITY_RUNNER_DARWIN_ENTRY]) {
      const bundledInputs = await readBundledInputs({
        entry,
        external: ['node-pty'],
      });
      const forbiddenPatterns = [
        '/command-runtime/windows/',
        '/local-process-runtime/windows/',
      ];
      for (const pattern of forbiddenPatterns) {
        expect(
          bundledInputs.some(filePath => filePath.includes(pattern)),
          `${path.basename(entry)} unexpectedly bundled ${pattern}`,
        ).toBe(false);
      }
      const schemaInputs = bundledInputs.filter(filePath => (
        filePath.startsWith('packages/schemas/')
      ));
      expect(schemaInputs.length).toBeLessThanOrEqual(11);
      expect(schemaInputs.some(filePath => filePath.endsWith('/commandApproval.ts'))).toBe(false);
      expect(schemaInputs.some(filePath => filePath.endsWith('/commandToolDisplay.ts'))).toBe(false);
    }
  });

  it('兼容分发入口 commandRunnerProcess.ts 保持极薄，不内联平台运行时或 schema/zod', async () => {
    const bundledInputs = await readBundledInputs({
      entry: NODE_RUNNER_DISPATCHER_ENTRY,
      external: ['node-pty'],
    });
    for (const forbidden of [
      '@anthropic-ai/sandbox-runtime',
      'node-forge',
      '/zod/',
      'packages/schemas/',
      '/command-runtime/macos/',
      '/command-runtime/windows/',
    ]) {
      expect(
        bundledInputs.some(filePath => filePath.includes(forbidden)),
        `commandRunnerProcess dispatcher unexpectedly bundled ${forbidden}`,
      ).toBe(false);
    }
  });
});
