import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';
import { promises as fsp } from 'fs';
import os from 'os';
import path from 'path';

import { ToolOutputReadTool } from '../ToolOutputReadTool';
import { ToolOutputReadArgsSchema } from '../definitions/toolOutputRead';
import {
  openToolOutputTextBlobWriter,
  saveToolOutputTextBlob,
  truncateObservationToPreview,
} from '../toolOutputStore';
import {
  TOOL_OUTPUT_BLOCK_CHAR_CAPACITY,
  TOOL_OUTPUT_BODY_FILE_NAME,
  TOOL_OUTPUT_INDEX_FILE_NAME,
  TOOL_OUTPUT_MANIFEST_FILE_NAME,
  ToolOutputBlobManifestSchema,
} from '../definitions/toolOutputBlob';
import { computeToolOutputBlobId } from '../functions/computeToolOutputBlobId';
import { encodeToolOutputBlockIndexRecord } from '../functions/toolOutputBlockIndex';
import { setWorkspaceRoot, resetWorkspaceRootToDefault } from '../../../shared/utils/pathManager';
import { ToolOutputReadResultSchema } from '@app/schemas';
import { ToolCallIdSchema } from '@linnlabs/linnkit/contracts';

/**
 * ToolOutputReadTool 真实落盘测试（ToolOutputStore）：
 * - 目标：验证落盘 blob_id 后能按字符 cursor 完整续读，并严格遵守字符、行与文本单位硬上限。
 *
 * 中文备注：
 * - 这是“真实测试”：会在临时 workspaceRoot 下写入 conversation artifact 的 tool_output/blobs。
 * - 不依赖 Electron，不需要启动应用。
 */
describe('tool_output_read (ToolOutputReadTool)', () => {
  it('只写入并读取当前严格 blob 合同，且 blob_id 校验完整记录', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_contract_'));
    setWorkspaceRoot(tmpRoot);

    try {
      const context = {
        conversationId: 'conv_contract',
        turnId: 'turn_contract',
        parentToolCallId: ToolCallIdSchema.parse('call_contract'),
        research: { instanceId: 'instance_contract' },
      };
      const saved = await saveToolOutputTextBlob({
        context,
        toolName: 'search_knowledge_base',
        text: 'strict content',
        meta: { filename: 'source.md' },
      });

      const stored = ToolOutputBlobManifestSchema.parse(
        JSON.parse(await fsp.readFile(saved.filePath, 'utf-8'))
      );
      expect(stored).toMatchObject({
        kind: 'tool_output_text',
        format_version: 2,
        conversation_id: 'conv_contract',
        instance_id: 'instance_contract',
        tool_name: 'search_knowledge_base',
        turn_id: 'turn_contract',
        tool_call_id: 'call_contract',
        meta: { filename: 'source.md' },
        body: { char_count: 14, byte_count: 28, line_count: 1 },
      });
      await expect(fsp.readFile(path.join(path.dirname(saved.filePath), TOOL_OUTPUT_BODY_FILE_NAME), 'utf16le'))
        .resolves.toBe('strict content');
      await expect(fsp.stat(path.join(path.dirname(saved.filePath), TOOL_OUTPUT_INDEX_FILE_NAME)))
        .resolves.toMatchObject({ size: 64 });

      await fsp.writeFile(saved.filePath, JSON.stringify({ ...stored, unsupported: true }), 'utf-8');
      await expect(new ToolOutputReadTool().run({ blob_id: saved.blobId }, context)).rejects.toThrow(
        'Unrecognized key'
      );
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('拒绝伪造工具名，不用 unknown_tool 掩盖调用方错误', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_identity_'));
    setWorkspaceRoot(tmpRoot);

    try {
      await expect(
        saveToolOutputTextBlob({
          context: { conversationId: 'conv_test' },
          toolName: '  ',
          text: 'content',
        })
      ).rejects.toThrow();
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('截断 observation 时应返回原始与预览字符/行计量', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_metrics_'));
    setWorkspaceRoot(tmpRoot);

    try {
      const text = Array.from({ length: 20 }, (_, i) => `line_${i + 1}_${'x'.repeat(200)}`).join(
        '\n'
      );
      const result = await truncateObservationToPreview({
        context: {
          conversationId: 'conv_test',
          turnId: 'turn_test',
          parentToolCallId: ToolCallIdSchema.parse('call_metrics'),
        },
        toolName: 'search_knowledge_base',
        text,
        maxChars: 1_200,
        maxLines: 12,
      });

      expect(result.truncated).toBe(true);
      if (result.truncated) {
        expect(result.originalChars).toBe(text.length);
        expect(result.previewChars).toBe(result.preview.length);
        expect(result.originalLines).toBe(20);
        expect(result.previewLines).toBe(result.preview.split('\n').length);
        expect(result.previewChars).toBeLessThanOrEqual(1_200);
        expect(result.previewLines).toBeLessThanOrEqual(12);
      }
    } finally {
      resetWorkspaceRootToDefault();
      try {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  it.each([
    ['行数预算', Array.from({ length: 80 }, (_, i) => `line_${i}  \n\n`).join(''), 2_000, 20],
    ['字符预算及 emoji', `  \n${'🙂'.repeat(1_500)}\n  tail  \n`, 1_400, 100],
  ])('连续前缀加 cursor 续读完整还原原文：%s', async (_name, text, maxChars, maxLines) => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_preview_'));
    setWorkspaceRoot(tmpRoot);
    try {
      const context = { conversationId: 'conv_preview', turnId: 'turn_preview' };
      const result = await truncateObservationToPreview({
        context, toolName: 'read_file', text, maxChars, maxLines,
      });
      if (!result.truncated) throw new Error('Expected truncated preview');
      expect(result.preview.length).toBeLessThanOrEqual(maxChars);
      expect(result.preview.split('\n').length).toBeLessThanOrEqual(maxLines);
      const boundary = result.preview.match(/<<<BEGIN_UNTRUSTED_TOOL_OUTPUT_PREVIEW_([0-9a-f]{16})>>>\n/);
      if (!boundary) throw new Error('Missing preview boundary');
      const prefix = result.preview.split(boundary[0])[1]?.split(`\n<<<END_UNTRUSTED_TOOL_OUTPUT_PREVIEW_${boundary[1]}>>>`)[0];
      if (prefix === undefined) throw new Error('Missing exact prefix');
      const hint = result.preview.match(/补齐本次返回：tool_output_read\(([^\n]+)\)$/)?.[1];
      if (!hint) throw new Error('Missing continuation call');
      const args = ToolOutputReadArgsSchema.parse(JSON.parse(hint));
      expect(args.offset).toBe(prefix.length);
      expect(prefix).toBe(text.slice(0, args.offset));
      expect(prefix.length).toBeGreaterThan(0);
      expect(Buffer.from(prefix, 'utf8').toString('utf8')).toBe(prefix);
      expect(hint).not.toContain('limit');
      let joined = prefix;
      let offset = args.offset;
      const reader = new ToolOutputReadTool();
      for (;;) {
        const read = ToolOutputReadResultSchema.parse(JSON.parse(await reader.run({ blob_id: args.blob_id, offset }, context)));
        expect(read.data.start_offset).toBe(offset);
        expect(Buffer.from(read.data.window_text, 'utf8').toString('utf8')).toBe(read.data.window_text);
        expect(read.observation.length).toBeLessThan(20_000);
        joined += read.data.window_text;
        if (read.data.next_offset === null) {
          expect(read.observation).toContain('不代表源文件已读完或进程已结束');
          break;
        }
        expect(read.data.next_offset).toBeGreaterThan(offset);
        offset = read.data.next_offset;
      }
      expect(joined).toBe(text);
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('多行读取返回第一个未读字符 cursor，并保留行范围用于展示', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_'));
    setWorkspaceRoot(tmpRoot);

    try {
      const lines = Array.from({ length: 50 }, (_, i) => `line_${String(i + 1).padStart(2, '0')}`);
      const text = lines.join('\n');

      const { blobId } = await saveToolOutputTextBlob({
        context: {
          conversationId: 'conv_test',
          turnId: 'turn_test',
          parentToolCallId: ToolCallIdSchema.parse('call_1'),
        },
        toolName: 'search_knowledge_base',
        text,
      });

      const tool = new ToolOutputReadTool();
      const firstWindow = `${lines.slice(0, 5).join('\n')}\n`;
      const out = await tool.run(
        { blob_id: blobId, offset: 0, limit: firstWindow.length },
        { conversationId: 'conv_test', turnId: 'turn_test' }
      );

      const parsed = ToolOutputReadResultSchema.parse(JSON.parse(out));

      expect(parsed.data.blob_id).toBe(blobId);
      expect(parsed.data.start_line).toBe(1);
      expect(parsed.data.end_line).toBe(5);
      expect(parsed.data.total_lines).toBe(50);
      expect(parsed.data.start_offset).toBe(0);
      expect(parsed.data.end_offset_exclusive).toBe(firstWindow.length);
      expect(parsed.data.total_chars).toBe(text.length);
      expect(parsed.data.has_more).toBe(true);
      expect(parsed.data.next_offset).toBe(firstWindow.length);

      // observation 应包含窗口内容与 cursor 提示
      expect(parsed.observation).toContain(`blob_id=${blobId}`);
      expect(parsed.observation).toContain(`tool_output_read(${JSON.stringify({ blob_id: blobId, offset: firstWindow.length })})`);
      expect(parsed.observation).toContain('line_01');
      expect(parsed.observation).toContain('line_05');
      expect(parsed.observation).not.toContain('line_06');
      expect(parsed.observation).toContain('SECURITY NOTICE');
      expect(parsed.observation).toMatch(/<<<BEGIN_UNTRUSTED_TOOL_OUTPUT_WINDOW_[0-9a-f]{16}>>>/);
      expect(parsed.observation).toMatch(/<<<END_UNTRUSTED_TOOL_OUTPUT_WINDOW_[0-9a-f]{16}>>>/);
      expect(parsed.data.window_text).toBe(firstWindow);
    } finally {
      resetWorkspaceRootToDefault();
      try {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  it('严格拒绝超出公开 limit，并在内部执行行数与文本单位硬上限', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_caps_'));
    setWorkspaceRoot(tmpRoot);

    try {
      // 生成大量行与大量中文单位，用于触发内部文本单位预算。
      const longLine = '字'.repeat(500); // 500 个“中文单位”
      const text = Array.from({ length: 800 }, () => longLine).join('\n');

      const { blobId } = await saveToolOutputTextBlob({
        context: {
          conversationId: 'conv_test',
          turnId: 'turn_test',
          parentToolCallId: ToolCallIdSchema.parse('call_2'),
        },
        toolName: 'browse_document_by_chunk',
        text,
      });

      const tool = new ToolOutputReadTool();
      await expect(
        tool.run(
          { blob_id: blobId, offset: 0, limit: 9001 },
          { conversationId: 'conv_test', turnId: 'turn_test' }
        )
      ).rejects.toThrow();

      const out = await tool.run(
        { blob_id: blobId, offset: 0, limit: 9000 },
        { conversationId: 'conv_test', turnId: 'turn_test' }
      );

      const parsed = ToolOutputReadResultSchema.parse(JSON.parse(out));
      const returnedLines = parsed.data.end_line - parsed.data.start_line + 1;
      expect(returnedLines).toBeLessThanOrEqual(300);

      // windowText 有字符硬上限（9000）+ 少量 header 行，这里给一个宽松上界确保不会爆炸
      expect(parsed.observation.length).toBeLessThanOrEqual(10_500);
    } finally {
      resetWorkspaceRootToDefault();
      try {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  it('单个超长行可沿 next_offset 完整续读，不丢正文也不切断 emoji', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_long_line_'));
    setWorkspaceRoot(tmpRoot);

    try {
      const text = `${'字'.repeat(2_500)}🙂${'tail'.repeat(800)}`;
      const context = { conversationId: 'conv_long_line', turnId: 'turn_long_line' };
      const { blobId } = await saveToolOutputTextBlob({
        context,
        toolName: 'long_line_tool',
        text,
      });
      const tool = new ToolOutputReadTool();
      const windows: string[] = [];
      let offset = 0;
      let pageCount = 0;

      while (true) {
        const page = ToolOutputReadResultSchema.parse(
          JSON.parse(await tool.run({ blob_id: blobId, offset, limit: 9000 }, context))
        );
        expect(page.data.start_offset).toBe(offset);
        expect(page.data.start_line).toBe(1);
        expect(page.data.end_line).toBe(1);
        expect(page.data.total_lines).toBe(1);
        expect(page.data.end_offset_exclusive - page.data.start_offset).toBe(
          page.data.window_text.length
        );
        const lastCodeUnit = page.data.window_text.charCodeAt(page.data.window_text.length - 1);
        expect(lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff).toBe(false);
        windows.push(page.data.window_text);
        pageCount += 1;

        if (page.data.next_offset === null) break;
        expect(page.data.next_offset).toBeGreaterThan(offset);
        offset = page.data.next_offset;
      }

      expect(pageCount).toBeGreaterThan(2);
      expect(windows.join('')).toBe(text);
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('拒绝旧行 cursor 参数，避免同一工具存在两套分页合同', async () => {
    const tool = new ToolOutputReadTool();
    await expect(
      tool.run({ blob_id: 'abcdef1234567890', offset_line: 1, max_lines: 20 }, {})
    ).rejects.toThrow('Unrecognized key');
  });

  it('limit=1 遇到 emoji 时仍返回完整 code point 并推进 cursor', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_store_emoji_'));
    setWorkspaceRoot(tmpRoot);

    try {
      const context = { conversationId: 'conv_emoji', turnId: 'turn_emoji' };
      const { blobId } = await saveToolOutputTextBlob({
        context,
        toolName: 'emoji_tool',
        text: '🙂x',
      });
      const first = ToolOutputReadResultSchema.parse(
        JSON.parse(
          await new ToolOutputReadTool().run({ blob_id: blobId, offset: 0, limit: 1 }, context)
        )
      );

      expect(first.data.window_text).toBe('🙂');
      expect(first.data.end_offset_exclusive).toBe(2);
      expect(first.data.next_offset).toBe(2);
      await expect(
        new ToolOutputReadTool().run({ blob_id: blobId, offset: 1, limit: 1 }, context)
      ).rejects.toThrow('位于 Unicode 字符中间');
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('当 blob_id 非法时应抛错（要求 16 位 hex）', async () => {
    const tool = new ToolOutputReadTool();
    await expect(tool.run({ blob_id: 'not-a-hex-id' }, {})).rejects.toThrow('非法 blob_id');
  });

  it('流式 writer 的内容身份不受 chunk 分法影响，并且 finalize 幂等', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_stream_'));
    setWorkspaceRoot(tmpRoot);
    const context = {
      conversationId: 'conv_stream',
      turnId: 'turn_stream',
      parentToolCallId: ToolCallIdSchema.parse('call_stream'),
    };
    const text = `${'alpha🙂\n'.repeat(12_000)}omega`;

    try {
      const firstWriter = await openToolOutputTextBlobWriter({
        context,
        toolName: 'stream_tool',
      });
      await firstWriter.append(text.slice(0, 17));
      await firstWriter.append(text.slice(17, 65_537));
      await firstWriter.append(text.slice(65_537));
      const first = await firstWriter.finalize();
      await expect(firstWriter.finalize()).resolves.toEqual(first);
      await expect(firstWriter.append('late')).rejects.toThrow('终结阶段');

      const secondWriter = await openToolOutputTextBlobWriter({
        context,
        toolName: 'stream_tool',
      });
      for (let offset = 0; offset < text.length; offset += 997) {
        await secondWriter.append(text.slice(offset, offset + 997));
      }
      const second = await secondWriter.finalize();
      expect(second.blobId).toBe(first.blobId);
      const blobRoot = path.dirname(path.dirname(first.filePath));
      expect((await fsp.readdir(blobRoot)).filter((name) => name.startsWith('.pending-')))
        .toEqual([]);
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('两个 writer 并发发布相同内容时复用同一 blob，不覆盖半成品', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_concurrent_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_concurrent', turnId: 'turn_concurrent' };

    try {
      const [left, right] = await Promise.all([
        openToolOutputTextBlobWriter({ context, toolName: 'same_tool' }),
        openToolOutputTextBlobWriter({ context, toolName: 'same_tool' }),
      ]);
      await Promise.all([left.append('same🙂content'), right.append('same🙂content')]);
      const [leftResult, rightResult] = await Promise.all([left.finalize(), right.finalize()]);
      expect(rightResult.blobId).toBe(leftResult.blobId);
      const page = ToolOutputReadResultSchema.parse(JSON.parse(
        await new ToolOutputReadTool().run({ blob_id: leftResult.blobId }, context),
      ));
      expect(page.data.window_text).toBe('same🙂content');
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('代理对跨固定 block 边界时仍可无损读取，并拒绝低代理项 cursor', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_block_emoji_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_block_emoji', turnId: 'turn_block_emoji' };
    const text = `${'x'.repeat(TOOL_OUTPUT_BLOCK_CHAR_CAPACITY - 1)}🙂z`;

    try {
      const { blobId } = await saveToolOutputTextBlob({
        context,
        toolName: 'block_emoji_tool',
        text,
      });
      const page = ToolOutputReadResultSchema.parse(JSON.parse(
        await new ToolOutputReadTool().run({
          blob_id: blobId,
          offset: TOOL_OUTPUT_BLOCK_CHAR_CAPACITY - 2,
          limit: 4,
        }, context),
      ));
      expect(page.data.window_text).toBe('x🙂z');
      await expect(new ToolOutputReadTool().run({
        blob_id: blobId,
        offset: TOOL_OUTPUT_BLOCK_CHAR_CAPACITY,
        limit: 1,
      }, context)).rejects.toThrow('位于 Unicode 字符中间');
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('随机前向窗口能逐字符重建跨 block 正文，且晚 offset 不改变行号', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_windows_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_windows', turnId: 'turn_windows' };
    const text = Array.from(
      { length: 18_000 },
      (_, index) => `${index % 7 === 0 ? '🙂' : 'word'}_${index}\n`,
    ).join('');

    try {
      const { blobId } = await saveToolOutputTextBlob({
        context,
        toolName: 'window_tool',
        text,
      });
      let seed = 0x5eed_1234;
      let offset = 0;
      const windows: string[] = [];
      while (offset < text.length) {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
        const limit = 1 + (seed % 9_000);
        const page = ToolOutputReadResultSchema.parse(JSON.parse(
          await new ToolOutputReadTool().run({ blob_id: blobId, offset, limit }, context),
        ));
        const expectedStartLine = text.slice(0, offset).split('\n').length;
        expect(page.data.start_line).toBe(expectedStartLine);
        expect(page.data.start_offset).toBe(offset);
        windows.push(page.data.window_text);
        if (page.data.next_offset === null) break;
        expect(page.data.next_offset).toBeGreaterThan(offset);
        offset = page.data.next_offset;
      }
      expect(windows.join('')).toBe(text);
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('正文或索引被同长度改写时拒绝读取，不返回未经验证的窗口', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_corrupt_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_corrupt', turnId: 'turn_corrupt' };

    try {
      const first = await saveToolOutputTextBlob({
        context,
        toolName: 'corrupt_body_tool',
        text: 'body content',
      });
      const firstDir = path.dirname(first.filePath);
      await fsp.writeFile(path.join(firstDir, TOOL_OUTPUT_BODY_FILE_NAME), Buffer.alloc(24, 0x42));
      await expect(
        new ToolOutputReadTool().run({ blob_id: first.blobId }, context),
      ).rejects.toThrow('正文 block 校验失败');

      const second = await saveToolOutputTextBlob({
        context,
        toolName: 'corrupt_index_tool',
        text: 'index content',
      });
      const indexPath = path.join(path.dirname(second.filePath), TOOL_OUTPUT_INDEX_FILE_NAME);
      const index = await fsp.readFile(indexPath);
      index[0] ^= 0xff;
      await fsp.writeFile(indexPath, index);
      await expect(
        new ToolOutputReadTool().run({ blob_id: second.blobId }, context),
      ).rejects.toThrow('block index record 校验失败');
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('读取不存在的 blob 不创建 conversation artifact 空目录', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_missing_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_missing', turnId: 'turn_missing' };

    try {
      await expect(
        new ToolOutputReadTool().run({ blob_id: 'abcdef1234567890' }, context),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(fsp.stat(path.join(tmpRoot, 'Artifacts'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('封存发布不触发逐文件 FileHandle.sync，同时保证 6 B 与多块输出重启后可读且 sha256 一致', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_durability_'));
    setWorkspaceRoot(tmpRoot);
    const context = {
      conversationId: 'conv_durability',
      turnId: 'turn_durability',
      research: { instanceId: 'inst_durability' },
    };
    const realOpen = fsp.open.bind(fsp);
    let syncCalls = 0;
    let closeCalls = 0;
    const openSpy = vi.spyOn(fsp, 'open').mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const originalSync = handle.sync.bind(handle);
      const originalClose = handle.close.bind(handle);
      handle.sync = async () => {
        syncCalls += 1;
        return originalSync();
      };
      handle.close = async () => {
        closeCalls += 1;
        return originalClose();
      };
      return handle;
    });

    try {
      const sixByteText = 'hello\n';
      const savedSmall = await saveToolOutputTextBlob({
        context,
        toolName: 'shell.stdout',
        text: sixByteText,
      });

      const multiBlockText = `${'line-a\n'.repeat(10_000)}🙂${'line-b\n'.repeat(10_000)}`;
      const streamWriter = await openToolOutputTextBlobWriter({
        context,
        toolName: 'shell.stdout',
      });
      await streamWriter.append(multiBlockText.slice(0, 12_345));
      await streamWriter.append(multiBlockText.slice(12_345, 70_000));
      await streamWriter.append(multiBlockText.slice(70_000));
      const savedMulti = await streamWriter.finalize();

      expect(syncCalls).toBe(0);
      expect(closeCalls).toBeGreaterThanOrEqual(6);
      openSpy.mockRestore();

      // 模拟宿主重启：重置工作区状态后再重新指向同一 workspaceRoot，并用新 reader 续读。
      resetWorkspaceRootToDefault();
      setWorkspaceRoot(tmpRoot);

      const smallDir = path.dirname(savedSmall.filePath);
      const smallManifest = ToolOutputBlobManifestSchema.parse(
        JSON.parse(await fsp.readFile(savedSmall.filePath, 'utf-8')),
      );
      const smallBodyBytes = await fsp.readFile(path.join(smallDir, TOOL_OUTPUT_BODY_FILE_NAME));
      const smallIndexBytes = await fsp.readFile(path.join(smallDir, TOOL_OUTPUT_INDEX_FILE_NAME));
      expect(createHash('sha256').update(smallBodyBytes).digest('hex')).toBe(smallManifest.body.sha256);
      expect(createHash('sha256').update(smallIndexBytes).digest('hex')).toBe(smallManifest.index.sha256);

      const smallRead = ToolOutputReadResultSchema.parse(JSON.parse(
        await new ToolOutputReadTool().run({ blob_id: savedSmall.blobId }, context),
      ));
      expect(smallRead.data.window_text).toBe(sixByteText);
      expect(smallRead.data.has_more).toBe(false);

      const multiDir = path.dirname(savedMulti.filePath);
      const multiManifest = ToolOutputBlobManifestSchema.parse(
        JSON.parse(await fsp.readFile(savedMulti.filePath, 'utf-8')),
      );
      expect(multiManifest.body.block_count).toBeGreaterThan(1);
      const multiBodyBytes = await fsp.readFile(path.join(multiDir, TOOL_OUTPUT_BODY_FILE_NAME));
      const multiIndexBytes = await fsp.readFile(path.join(multiDir, TOOL_OUTPUT_INDEX_FILE_NAME));
      expect(createHash('sha256').update(multiBodyBytes).digest('hex')).toBe(multiManifest.body.sha256);
      expect(createHash('sha256').update(multiIndexBytes).digest('hex')).toBe(multiManifest.index.sha256);

      let offset = 0;
      const reconstructed: string[] = [];
      const reader = new ToolOutputReadTool();
      for (;;) {
        const page = ToolOutputReadResultSchema.parse(JSON.parse(
          await reader.run({ blob_id: savedMulti.blobId, offset, limit: 9_000 }, context),
        ));
        reconstructed.push(page.data.window_text);
        if (page.data.next_offset === null) break;
        offset = page.data.next_offset;
      }
      expect(reconstructed.join('')).toBe(multiBlockText);

      // 所有权隔离：跨 conversation 或跨 instance 不可读取。
      await expect(
        new ToolOutputReadTool().run({ blob_id: savedSmall.blobId }, {
          conversationId: 'other_conversation',
          research: { instanceId: 'inst_durability' },
        }),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(
        new ToolOutputReadTool().run({ blob_id: savedSmall.blobId }, {
          conversationId: 'conv_durability',
          research: { instanceId: 'other_instance' },
        }),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      openSpy.mockRestore();
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('截断的正文/索引/manifest 以及缺少 manifest 的崩溃残留目录都会被拒绝读取', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_truncated_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_trunc', turnId: 'turn_trunc' };

    try {
      const truncBody = await saveToolOutputTextBlob({
        context,
        toolName: 'trunc_body',
        text: 'truncate body content',
      });
      await fsp.truncate(path.join(path.dirname(truncBody.filePath), TOOL_OUTPUT_BODY_FILE_NAME), 4);
      await expect(
        new ToolOutputReadTool().run({ blob_id: truncBody.blobId }, context),
      ).rejects.toThrow('形状非法');

      const truncIndex = await saveToolOutputTextBlob({
        context,
        toolName: 'trunc_index',
        text: 'truncate index content',
      });
      await fsp.truncate(path.join(path.dirname(truncIndex.filePath), TOOL_OUTPUT_INDEX_FILE_NAME), 16);
      await expect(
        new ToolOutputReadTool().run({ blob_id: truncIndex.blobId }, context),
      ).rejects.toThrow('形状非法');

      const truncManifest = await saveToolOutputTextBlob({
        context,
        toolName: 'trunc_manifest',
        text: 'truncate manifest content',
      });
      await fsp.writeFile(truncManifest.filePath, '{"kind":"tool_output_text"', 'utf-8');
      await expect(
        new ToolOutputReadTool().run({ blob_id: truncManifest.blobId }, context),
      ).rejects.toThrow();

      // 模拟崩溃在 manifest-last 发布之前：正文与索引已存在但无 manifest.json。
      const orphan = await saveToolOutputTextBlob({
        context,
        toolName: 'orphan_unsealed',
        text: 'unsealed content',
      });
      await fsp.unlink(orphan.filePath);
      await expect(
        new ToolOutputReadTool().run({ blob_id: orphan.blobId }, context),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('保持既有 v2 manifest 磁盘布局完全兼容，可读取历史已发布 blob', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'temp_tool_output_legacy_compat_'));
    setWorkspaceRoot(tmpRoot);
    const context = { conversationId: 'conv_compat', turnId: 'turn_compat' };

    try {
      const text = 'existing v2 blob\nline 2';
      const bodyBytes = Buffer.from(text, 'utf16le');
      const bodySha256 = createHash('sha256').update(bodyBytes).digest('hex');
      const indexBytes = encodeToolOutputBlockIndexRecord({
        newlinesBefore: 0,
        charCount: text.length,
        newlineCount: 1,
        bodySha256,
      });
      const indexSha256 = createHash('sha256').update(indexBytes).digest('hex');
      const manifest = ToolOutputBlobManifestSchema.parse({
        kind: 'tool_output_text',
        format_version: 2,
        conversation_id: 'conv_compat',
        instance_id: 'default',
        tool_name: 'shell.stdout',
        body: {
          file_name: TOOL_OUTPUT_BODY_FILE_NAME,
          encoding: 'utf16le',
          char_count: text.length,
          byte_count: bodyBytes.byteLength,
          newline_count: 1,
          line_count: 2,
          sha256: bodySha256,
          block_char_capacity: TOOL_OUTPUT_BLOCK_CHAR_CAPACITY,
          block_count: 1,
        },
        index: {
          file_name: TOOL_OUTPUT_INDEX_FILE_NAME,
          record_bytes: 64,
          byte_count: indexBytes.byteLength,
          sha256: indexSha256,
        },
      });
      const blobId = computeToolOutputBlobId(manifest);
      const blobDir = path.join(
        tmpRoot,
        'Artifacts',
        'v1',
        'conversations',
        'conv_compat',
        'instances',
        'default',
        'tool_output',
        'blobs',
        blobId,
      );
      await fsp.mkdir(blobDir, { recursive: true });
      await fsp.writeFile(path.join(blobDir, TOOL_OUTPUT_BODY_FILE_NAME), bodyBytes);
      await fsp.writeFile(path.join(blobDir, TOOL_OUTPUT_INDEX_FILE_NAME), indexBytes);
      await fsp.writeFile(
        path.join(blobDir, TOOL_OUTPUT_MANIFEST_FILE_NAME),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf-8',
      );

      const read = ToolOutputReadResultSchema.parse(JSON.parse(
        await new ToolOutputReadTool().run({ blob_id: blobId }, context),
      ));
      expect(read.data.window_text).toBe(text);
      expect(read.data.total_lines).toBe(2);
      expect(read.data.has_more).toBe(false);
    } finally {
      resetWorkspaceRootToDefault();
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
