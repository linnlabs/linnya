import { expect, vi } from 'vitest';
import { z } from 'zod';
import type { legacyBaseWorkspace } from './baseProject';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as push from '@plugin/backend/pluginRendererPush';
import {
  invokePluginCliContribution,
  type PluginCliInvocationDependencies,
  type PluginCliInvocationScope,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import {
  activateDesiredBackendPluginClis,
  clearBackendPluginClisForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginCliInvocationRuntime';
import { createConversationFileInputSession } from 'src/app-hosts/linnya/adapters/plugin-file-input';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
export async function attachProjectCli<
  Project extends Awaited<ReturnType<typeof legacyBaseWorkspace>>,
>(p: Project) {
  const dir = await mkdtemp(join(tmpdir(), 'linnya-base-cli-test-'));
  const send = vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
  const locator = 'conversation:/input.json';
  const name = 'input.json',
    path = join(dir, name);
  const temporaryDirectory = join(dir, '.staging');
  await mkdir(temporaryDirectory);
  if (!p.plugin.pluginCli) throw new Error('缺少命令入口');
  const registration = { pluginId: 'base' as const, cli: p.plugin.pluginCli };
  activateDesiredBackendPluginClis([registration]);
  const conversationId = 'base-test';
  const dependencies: PluginCliInvocationDependencies = {
    resolveCli: id => (id === registration.pluginId ? registration : undefined),
    internalDataContext: p.context,
    readConversationProjectId: async () => p.projectId,
    createConversationInput: ({ signal }) =>
      createConversationFileInputSession({
        conversationId,
        signal,
        temporaryDirectory,
        admission: {
          withAdmission: async (request, admitted) =>
            admitted({
              identity: deriveConversationWorkDirectoryIdentity(request.conversationId),
              absolutePath: dir,
              status: 'existing',
            }),
        },
      }),
    createInvocationId: () => crypto.randomUUID(),
  };
  async function command(
    argv: string[],
    input?: unknown,
    expectedExitCode = 0,
    readOnly = argv[0] === 'read',
    actionActor?: PluginCliInvocationScope['actionActor']
  ): Promise<unknown> {
    if (input !== undefined) await writeFile(path, JSON.stringify(input));
    const result = await invokePluginCliContribution({
      argv,
      target: { kind: 'plugin', pluginId: 'base' },
      dependencies,
      scope: {
        conversationId,
        agentRunId: actionActor?.kind === 'run' ? actionActor.runId : 'base-run',
        actionActor,
        conversationRoot: dir,
        invocationIdPrefix: 'shell',
        permission: {
          internalDataAccess: 'allowed',
          effectiveLevel: readOnly ? 'read_only' : 'standard',
        },
        permissionSubject: 'test shell',
        hostInference: { status: 'unavailable', reason: '测试会话' },
        signals: [],
      },
    });
    expect(result.exitCode, result.stderr || result.stdout).toBe(expectedExitCode);
    if (!result.stdout) return result.stderr;
    if (argv.includes('--help') && expectedExitCode === 0) return result.stdout;
    const output: unknown = JSON.parse(result.stdout);
    if (expectedExitCode === 0)
      return z.object({ ok: z.literal(true), result: z.unknown() }).parse(output).result;
    expect(output).toMatchObject({
      ok: false,
      code: expect.any(String),
      message: expect.any(String),
    });
    return output;
  }
  return {
    ...p,
    command,
    locator,
    /** 会话目录；要交给命令的非 JSON 文件（例如 CSV）写在这里，用 conversation:/文件名 引用。 */
    directory: dir,
    send,
    async close() {
      await clearBackendPluginClisForTests();
      vi.restoreAllMocks();
      p.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
