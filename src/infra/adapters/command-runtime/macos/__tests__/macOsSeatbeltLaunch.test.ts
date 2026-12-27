import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  SandboxManager,
  type SandboxRuntimeConfig,
} from '@anthropic-ai/sandbox-runtime';
import { denyGlobRegex } from '@anthropic-ai/sandbox-runtime/dist/sandbox/glob-pattern.js';
import {
  macGetMandatoryDenyEntries,
  wrapCommandWithSandboxMacOS,
  type MacOSSandboxParams,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/macos-sandbox-utils.js';
import srtPackageJson from '@anthropic-ai/sandbox-runtime/package.json';
import { afterEach, assert, describe, expect, it } from 'vitest';

import { createMacOsCommandFilesystemPolicy } from '../functions/createMacOsCommandFilesystemPolicy';
import {
  applyMacOsSeatbeltEnvironment,
  buildMacOsSeatbeltPlan,
  MACOS_SANDBOX_EXEC_PATH,
  PINNED_MACOS_SRT_VERSION,
  prepareMacOsSeatbeltCommandInvocation,
  resolveMacOsSandboxParamsFromConfig,
} from '../functions/createMacOsSeatbeltLaunch';

const roots: string[] = [];

afterEach(async () => {
  await SandboxManager.reset();
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

interface ParsedSrtMacOsWrap {
  readonly profile: string;
  readonly logTag: string;
  readonly unset: readonly string[];
  readonly set: Readonly<Record<string, string>>;
}

/** 仅测试用于解码 SRT `quote()` 输出的空格分隔词与单引号转义序列，生产路径不做任何反解析。 */
function decodeSrtQuotedArgv(wrappedCommand: string): string[] {
  const tokens: string[] = [];
  let index = 0;
  while (index < wrappedCommand.length) {
    while (index < wrappedCommand.length && wrappedCommand[index] === ' ') index += 1;
    if (index >= wrappedCommand.length) break;
    let token = '';
    while (index < wrappedCommand.length && wrappedCommand[index] !== ' ') {
      const char = wrappedCommand[index];
      if (char === "'") {
        index += 1;
        while (index < wrappedCommand.length && wrappedCommand[index] !== "'") {
          token += wrappedCommand[index];
          index += 1;
        }
        if (wrappedCommand[index] !== "'") {
          throw new Error('Unterminated single-quoted argument in SRT output');
        }
        index += 1;
      } else if (char === '"') {
        index += 1;
        while (index < wrappedCommand.length && wrappedCommand[index] !== '"') {
          token += wrappedCommand[index];
          index += 1;
        }
        if (wrappedCommand[index] !== '"') {
          throw new Error('Unterminated double-quoted argument in SRT output');
        }
        index += 1;
      } else {
        token += char;
        index += 1;
      }
    }
    tokens.push(token);
  }
  return tokens;
}

function parseSrtMacOsWrappedCommand(wrappedCommand: string): ParsedSrtMacOsWrap {
  const tokens = decodeSrtQuotedArgv(wrappedCommand);
  expect(tokens[0]).toBe('env');
  const sandboxExecIndex = tokens.indexOf(MACOS_SANDBOX_EXEC_PATH);
  expect(sandboxExecIndex).toBeGreaterThan(0);
  expect(tokens[sandboxExecIndex + 1]).toBe('-p');
  const profile = tokens[sandboxExecIndex + 2];
  if (profile === undefined) {
    throw new Error('SRT wrapped output is missing -p profile argument');
  }
  const logTagMatch = /^; LogTag: (.+)$/mu.exec(profile);
  const logTag = logTagMatch?.[1];
  if (!logTag) {
    throw new Error('SRT generated SBPL profile is missing LogTag header');
  }

  const unset: string[] = [];
  const set: Record<string, string> = {};
  for (let index = 1; index < sandboxExecIndex; index += 1) {
    const token = tokens[index];
    if (token === undefined) break;
    if (token === '-u') {
      const name = tokens[index + 1];
      if (!name) throw new Error('SRT env -u is missing variable name');
      unset.push(name);
      index += 1;
      continue;
    }
    const separator = token.indexOf('=');
    if (separator <= 0) {
      throw new Error(`Unexpected env token in SRT output: ${token}`);
    }
    set[token.slice(0, separator)] = token.slice(separator + 1);
  }

  return { profile, logTag, unset, set };
}

function assertExactSrtMacOsParity(
  params: Omit<MacOSSandboxParams, 'binShell'>,
): void {
  const srtWrapped = wrapCommandWithSandboxMacOS({
    ...params,
    binShell: '/bin/zsh',
  });
  const srtParsed = parseSrtMacOsWrappedCommand(srtWrapped);
  const ourPlan = buildMacOsSeatbeltPlan(params, {
    logTag: srtParsed.logTag,
    inheritedEnvironment: process.env,
  });

  expect(ourPlan.sandboxed).toBe(true);
  if (!ourPlan.sandboxed) return;
  expect(ourPlan.profile).toBe(srtParsed.profile);
  expect(ourPlan.envAdjustments.unset).toEqual(srtParsed.unset);
  expect(ourPlan.envAdjustments.set).toEqual(srtParsed.set);
}

async function createTempRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-macos-seatbelt-parity-'));
  roots.push(root);
  return root;
}

describe.skipIf(globalThis.process.platform !== 'darwin')(
  'macOS structured Seatbelt launch (SRT 0.0.81 exact parity)',
  () => {
    it('锁定的 @anthropic-ai/sandbox-runtime 版本与辅助模块常量一致', () => {
      expect(srtPackageJson.version).toBe(PINNED_MACOS_SRT_VERSION);
    });

    it('standard 与 read_only 档位（pipe 与 PTY）与 SRT 0.0.81 wrapWithSandbox 生成的 SBPL profile 与 env 逐字一致', async () => {
      const root = await createTempRoot();
      const conversationRoot = path.join(root, '对话 [dir]');
      await fsp.mkdir(conversationRoot, { recursive: true });

      const scenarios = [
        { permissionLevel: 'standard' as const, allowPty: false },
        { permissionLevel: 'read_only' as const, allowPty: false },
        { permissionLevel: 'standard' as const, allowPty: true },
        { permissionLevel: 'read_only' as const, allowPty: true },
      ];

      for (const scenario of scenarios) {
        const customConfig: Partial<SandboxRuntimeConfig> = {
          filesystem: createMacOsCommandFilesystemPolicy({
            permissionLevel: scenario.permissionLevel,
            conversationRoot,
          }),
          ...(scenario.allowPty ? { allowPty: true } : {}),
        };
        const command = `/bin/zsh -f -c echo-${scenario.permissionLevel}-${String(scenario.allowPty)}`;
        const srtWrapped = await SandboxManager.wrapWithSandbox(command, '/bin/zsh', customConfig);
        const srtParsed = parseSrtMacOsWrappedCommand(srtWrapped);

        const resolvedParams = await resolveMacOsSandboxParamsFromConfig({
          command,
          customConfig,
        });
        const ourPlan = buildMacOsSeatbeltPlan(resolvedParams, {
          logTag: srtParsed.logTag,
          inheritedEnvironment: process.env,
        });

        expect(ourPlan.sandboxed).toBe(true);
        if (!ourPlan.sandboxed) continue;
        expect(ourPlan.profile).toBe(srtParsed.profile);
        expect(ourPlan.envAdjustments.unset).toEqual(srtParsed.unset);
        expect(ourPlan.envAdjustments.set).toEqual(srtParsed.set);
      }
    });

    it('SRT 名单里的每个名称，本地文件夹都连同目录本身一起保护：SRT 升级时加了名称，这里不能漏', async () => {
      const localFolder = await fsp.realpath(await createTempRoot());
      const params = await resolveMacOsSandboxParamsFromConfig({
        command: 'echo local-folder',
        customConfig: {
          filesystem: createMacOsCommandFilesystemPolicy({
            permissionLevel: 'standard', conversationRoot: await createTempRoot(), localFolder,
          }),
        },
      });
      const plan = buildMacOsSeatbeltPlan(params, { localFolder });
      assert(plan.sandboxed, '标准权限下必须启用沙箱，才能保护本地文件夹');
      const names = macGetMandatoryDenyEntries(false)
        .filter(entry => !entry.glob)
        .map(entry => path.relative(process.cwd(), entry.path));
      expect(names).toContain('.git/hooks');
      expect(names.filter(name => !plan.profile.includes(JSON.stringify(denyGlobRegex(`${localFolder}/**/${name}`))))).toEqual([]);
    });

    it('受限读写、glob/literal 路径、分组 deny、凭据屏蔽与 gitSafeDirectories 与 SRT 0.0.81 逐字一致', async () => {
      const root = await createTempRoot();
      const projectDir = path.join(root, 'project');
      const secretDir = path.join(projectDir, 'secrets');
      const siblingBase = path.join(root, 'packages');
      const groupedDenyPaths = [
        path.join(siblingBase, 'pkg-a', '.env'),
        path.join(siblingBase, 'pkg-b', '.env'),
        path.join(siblingBase, 'pkg-c', '.env'),
        path.join(siblingBase, 'pkg-d', '.env'),
        path.join(siblingBase, 'pkg-e', '.env'),
      ];
      await Promise.all([
        fsp.mkdir(secretDir, { recursive: true }),
        ...groupedDenyPaths.map(filePath => fsp.mkdir(path.dirname(filePath), { recursive: true })),
      ]);

      assertExactSrtMacOsParity({
        command: 'echo restricted-fs-check',
        commandId: 'cmd-restricted-fs-01',
        needsNetworkRestriction: false,
        readConfig: {
          denyOnly: [root, `${projectDir}/**/*.key`, path.join(root, 'cred-secret')],
          literalDenyOnly: [secretDir],
          allowWithinDeny: [projectDir],
          literalAllowWithinDeny: [path.join(projectDir, 'public.txt')],
          credentialDenyOnly: [path.join(root, 'cred-secret')],
          ownAllowWithinDeny: [path.join(root, 'cred-secret', 'ca-bundle.pem')],
        },
        writeConfig: {
          allowOnly: [projectDir],
          literalAllowOnly: [path.join(root, 'literal [write]')],
          denyWithinAllow: [
            path.join(projectDir, 'locked'),
            ...groupedDenyPaths,
          ],
          literalDenyWithinAllow: [path.join(projectDir, 'exact[file].txt')],
        },
        maskedFileBinds: [
          {
            realPath: path.join(projectDir, 'masked.token'),
            fakePath: path.join(root, 'fake.token'),
          },
        ],
        degradeToDenyPaths: [path.join(projectDir, 'degraded.secret')],
        unsetEnvVars: ['SECRET_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'JAVA_TOOL_OPTIONS'],
        setEnvVars: {
          API_KEY: 'srt-sentinel-value',
          SANDBOX_RUNTIME: 'overridden-by-proxy-plumbing',
        },
        allowGitConfig: true,
        gitSafeDirectories: [projectDir, path.join(root, 'other-repo')],
      });
    });

    it('网络受限与代理配置（同端口 mux、独立端口、CA、Java Agent、Unix Socket、Mach、AppleEvents）与 SRT 0.0.81 逐字一致', async () => {
      const root = await createTempRoot();

      // 1) 同端口 mux HTTP+SOCKS 代理 + auth token + CA + Java agent + loopback + weaker network + AppleEvents + Mach
      assertExactSrtMacOsParity({
        command: 'curl https://example.com',
        commandId: 'cmd-net-mux-01',
        needsNetworkRestriction: true,
        httpProxyPort: 31280,
        socksProxyPort: 31280,
        proxyAuthToken: 'deadbeef0123456789abcdef01234567',
        caCertPath: path.join(root, 'mitm-ca-bundle.pem'),
        javaAgentJarPath: path.join(root, 'srt proxy agent.jar'),
        allowLocalBinding: true,
        allowMachLookup: ['com.example.exact', 'com.example.prefix.*'],
        allowUnixSockets: [path.join(root, 'agent.sock')],
        enableWeakerNetworkIsolation: true,
        allowAppleEvents: true,
        readConfig: { denyOnly: [] },
        writeConfig: {
          allowOnly: [root],
          denyWithinAllow: [],
        },
        allowPty: true,
      });

      // 2) 分离 HTTP / SOCKS 端口 + 全部 Unix Socket + 无写限制（skipTmpdir）
      assertExactSrtMacOsParity({
        command: 'git fetch origin',
        needsNetworkRestriction: true,
        httpProxyPort: 31281,
        socksProxyPort: 31282,
        allowAllUnixSockets: true,
        readConfig: undefined,
        writeConfig: undefined,
      });

      // 3) 真实初始化的 SandboxManager 网络代理会话：resolveMacOsSandboxParamsFromConfig 与 wrapWithSandbox 逐字一致
      const networkConfig: SandboxRuntimeConfig = {
        network: {
          allowedDomains: ['example.com'],
          deniedDomains: ['blocked.example.com'],
          allowLocalBinding: true,
        },
        filesystem: {
          denyRead: [path.join(root, 'private')],
          allowRead: [path.join(root, 'private', 'allowed')],
          allowWrite: [{ path: root, literal: true }],
          denyWrite: [path.join(root, 'readonly')],
        },
      };
      await SandboxManager.initialize(networkConfig);
      const command = 'curl -I https://example.com';
      const srtWrapped = await SandboxManager.wrapWithSandbox(command, '/bin/zsh');
      const srtParsed = parseSrtMacOsWrappedCommand(srtWrapped);
      const resolvedParams = await resolveMacOsSandboxParamsFromConfig({ command });
      const ourPlan = buildMacOsSeatbeltPlan(resolvedParams, {
        logTag: srtParsed.logTag,
        inheritedEnvironment: process.env,
      });

      expect(ourPlan.sandboxed).toBe(true);
      if (!ourPlan.sandboxed) return;
      expect(ourPlan.profile).toBe(srtParsed.profile);
      expect(ourPlan.envAdjustments.unset).toEqual(srtParsed.unset);
      expect(ourPlan.envAdjustments.set).toEqual(srtParsed.set);
    });

    it('按顺序投影基础环境、SRT 增删与局部覆盖，并直接生成 /usr/bin/sandbox-exec 结构化 argv', async () => {
      const root = await createTempRoot();
      const projected = applyMacOsSeatbeltEnvironment(
        {
          PATH: '/usr/bin:/bin',
          SECRET: 'drop-me',
          MASKED: 'real-value',
          TMPDIR: path.join(root, 'host-tmpdir'),
          KEEP: 'preserved',
        },
        {
          unset: ['SECRET'],
          set: {
            MASKED: 'sentinel',
            SANDBOX_RUNTIME: '1',
            TMPDIR: '/tmp/claude',
          },
        },
        {
          TMPDIR: `${path.join(root, '.linnya-tmp')}/`,
          TMPPREFIX: path.join(root, '.linnya-tmp', 'zsh'),
        },
      );

      expect(projected).toEqual({
        PATH: '/usr/bin:/bin',
        MASKED: 'sentinel',
        SANDBOX_RUNTIME: '1',
        TMPDIR: `${path.join(root, '.linnya-tmp')}/`,
        TMPPREFIX: path.join(root, '.linnya-tmp', 'zsh'),
        KEEP: 'preserved',
      });

      const invocation = await prepareMacOsSeatbeltCommandInvocation({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'echo hi'],
        environment: { PATH: '/usr/bin:/bin', CUSTOM_VAR: 'kept' },
        permissionLevel: 'standard',
        conversationRoot: root,
      });

      expect(invocation.sandboxed).toBe(true);
      expect(invocation.executablePath).toBe(MACOS_SANDBOX_EXEC_PATH);
      expect(invocation.argv[0]).toBe('-p');
      expect(invocation.argv[1]).toContain('(version 1)');
      expect(invocation.argv.slice(2)).toEqual(['--', '/bin/zsh', '-f', '-c', 'echo hi']);
      expect(invocation.environment.CUSTOM_VAR).toBe('kept');
      expect(invocation.environment.SANDBOX_RUNTIME).toBe('1');
      expect(invocation.environment.TMPDIR).toBe(`${path.join(root, '.linnya-tmp')}/`);
      expect(invocation.environment.TMPPREFIX).toBe(path.join(root, '.linnya-tmp', 'zsh'));

      await expect(prepareMacOsSeatbeltCommandInvocation({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'echo bad\0arg'],
        environment: { PATH: '/usr/bin:/bin' },
        permissionLevel: 'standard',
        conversationRoot: root,
      })).rejects.toThrow(/NUL/u);
    });
  },
);
