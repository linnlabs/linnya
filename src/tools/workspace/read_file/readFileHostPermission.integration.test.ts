import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  formatHostFileLocator,
  WorkspaceReadFileResultSchema,
} from '@app/schemas';
import {
  CommandRunPermissionSnapshotV1Schema,
  type CommandPermissionLevel,
} from '@app/schemas/commands';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { createToolContextFixture } from '@linnlabs/linnkit/testkit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read/createNodePhysicalFileReader';
import { createToolRuntimeHarness } from 'src/app-hosts/linnya/testkit/agent-harness/toolRegistryHarness';
import { ReadFileTool } from './ReadFileTool';

/** 读对话目录外文件所需的上下文；图片入口一被调用就报错，文本读取不应碰它。 */
function createHostReadContext(id: string, permissionLevel: CommandPermissionLevel = 'standard') {
  const ingestImage = vi.fn(() => Promise.reject(new Error('文本读取不应进入图片 ingress。')));
  const issueClaims = vi.fn(() => []);
  const context = createToolContextFixture({
    conversationId: 'conv-host-read',
    turnId: `turn-${id}`,
    patch: {
      runId: RunIdSchema.parse(`agent-run-${id}`),
      parentToolCallId: ToolCallIdSchema.parse(`tool-call-${id}`),
      physicalFileReader: createNodePhysicalFileReader(),
      managedImageIngress: { ingestLocalImage: ingestImage, ingestImageBytes: ingestImage },
      toolResultAssetClaims: { issueClaims, consumeClaims: vi.fn(() => []), releaseClaims: vi.fn() },
      commandRunPermission: {
        status: 'available' as const,
        snapshot: CommandRunPermissionSnapshotV1Schema.parse({
          protocol_version: 1,
          kind: 'command_run_permission_snapshot',
          root_agent_run_id: `agent-run-${id}`,
          settings_revision: 1, conversation_revision: 0, source: 'global_setting',
          captured_at_ms: 1,
          permission_level: permissionLevel,
          internal_data_access: 'allowed',
          gui_control: 'denied',
          local_ipc_control: 'denied',
          process_lifecycle: 'terminate_with_run',
        }),
      },
    },
  });
  return { context, ingestImage, issueClaims };
}

describe('read_file host locator 与命令权限边界', () => {
  const temporaryRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map(root => (
      fsp.rm(root, { recursive: true, force: true })
    )));
  });

  it('三档命令权限读取同一个 conversation 外 UTF-8 文件时得到相同结果', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-read-file-host-'));
    temporaryRoots.push(root);
    const filePath = path.join(root, '外部 报告.md');
    const content = '# 外部报告\r\n同一只读合同𠀀🙂。\r\n';
    await fsp.writeFile(filePath, content, 'utf8');
    const locator = formatHostFileLocator(filePath);
    const permissionLevels: readonly CommandPermissionLevel[] = [
      'read_only',
      'standard',
      'full_access',
    ];

    const observations: string[] = [];
    for (const permissionLevel of permissionLevels) {
      const { context, ingestImage, issueClaims } = createHostReadContext(permissionLevel, permissionLevel);

      const result = WorkspaceReadFileResultSchema.parse(JSON.parse(
        await new ReadFileTool().run({ locator }, context),
      ));
      expect(result.data).toMatchObject({
        source_kind: 'host_file',
        locator,
        file_name: '外部 报告.md',
        content_type: 'text/markdown',
        byte_length: Buffer.byteLength(content),
        text_metrics: {
          window: { characters: 17, han_characters: 11 },
          full_text: { characters: 19, han_characters: 11 },
        },
      });
      observations.push(result.observation);
      expect(ingestImage).not.toHaveBeenCalled();
      expect(issueClaims).not.toHaveBeenCalled();
    }

    expect(new Set(observations).size).toBe(1);
    expect(observations[0]).toContain('本次正文窗口');
    expect(observations[0]).toContain('1 | # 外部报告\n2 | 同一只读合同𠀀🙂。\n3 | ');
  });

  it('照文件名原样写的地址也能读到文件，返回规范地址', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-read-file-raw-'));
    temporaryRoots.push(root);
    const filePath = path.join(root, '云服务 [2026] 续签#2 95%.txt');
    await fsp.writeFile(filePath, '合同期：2026-01-15 至 2027-01-14', 'utf8');
    const { context } = createHostReadContext('raw-locator');

    const harness = createToolRuntimeHarness([new ReadFileTool()]);

    try {
      const args = { locator: `file://${filePath}` };
      // 正式运行先过这道参数检查，再执行工具。
      expect(harness.toolRuntime.getToolDefinition('read_file')?.validateArguments?.(args)).toEqual({ success: true });
      const execution = await harness.toolRuntime.executeTool('read_file', args, context);
      if (!execution.success || typeof execution.result !== 'string') throw new Error('Expected file text');
      const result = WorkspaceReadFileResultSchema.parse(JSON.parse(execution.result));
      expect(result.data).toMatchObject({ source_kind: 'host_file', locator: formatHostFileLocator(filePath) });
      expect(result.observation).toContain('2027-01-14');
    } finally {
      harness.restore();
    }
  });

  it('稳定格式错误码跨过 ToolRuntimePort 后仍对 Agent 可见', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-read-file-error-'));
    temporaryRoots.push(root);
    const filePath = path.join(root, '伪装文本.txt');
    await fsp.writeFile(filePath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
    const locator = formatHostFileLocator(filePath);
    const { context } = createHostReadContext('format-error');
    const harness = createToolRuntimeHarness([new ReadFileTool()]);

    try {
      const result = await harness.toolRuntime.executeTool('read_file', { locator }, context);
      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining('[READ_FILE_UNSUPPORTED_FORMAT]'),
      });
    } finally {
      harness.restore();
    }
  });
});
