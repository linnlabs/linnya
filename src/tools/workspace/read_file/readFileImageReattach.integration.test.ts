import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { formatHostFileLocator, WorkspaceReadFileResultSchema } from '@app/schemas';
import { guaranteedRetainedToolImageCount } from '@linnlabs/linnkit/context-manager';
import {
  DEFAULT_TOOL_IMAGE_RETENTION,
  RunIdSchema,
  ToolCallIdSchema,
  type RuntimeEvent,
} from '@linnlabs/linnkit/contracts';
import { createToolContextFixture } from '@linnlabs/linnkit/testkit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read/createNodePhysicalFileReader';
import { createTextPdf } from 'src/features/parsers/pdfParser/testkit/createTextPdf';
import { ReadFileTool } from './ReadFileTool';

// 场景：Agent 逐页看渲染图，读了几十张以后回头再看第一张。Linnkit 只把最近的工具图片放进请求，
// 早先的那张已不在模型眼前；read_file 不能再回“已在上下文里、本次不附带”，否则模型再也看不到它。

const RUN_ID = RunIdSchema.parse('agent-run-review');
const PAGE_SHA = 'b'.repeat(64);
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function writePdf(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-read-file-reattach-'));
  temporaryRoots.push(root);
  const filePath = path.join(root, 'slides.pdf');
  await fsp.writeFile(filePath, createTextPdf([['Cover'], null]));
  return formatHostFileLocator(filePath);
}

/** 当前 run 里已经读过的工具图片：按读取顺序，每张一条带图的 tool_output。 */
function toolImageHistory(shas: readonly string[]): RuntimeEvent[] {
  return shas.map((sha, index) => ({
    id: `output-${index}`,
    type: 'tool_output',
    conversation_id: 'conv-review',
    turn_id: 'turn-review',
    run_id: RUN_ID,
    timestamp: index + 1,
    version: 1,
    tool_name: 'read_file',
    tool_call_id: ToolCallIdSchema.parse(`call-${index}`),
    status: 'success',
    observation: `已读取第 ${index + 1} 张`,
    attachments: [{
      id: `attachment-${index}`,
      kind: 'image',
      resourceId: `asset-${index}`,
      mediaType: 'image/jpeg',
      byteLength: 400_000,
      width: 1087,
      height: 1536,
      sha256: sha,
    }],
  }));
}

function otherPages(count: number, offset = 0): string[] {
  return Array.from({ length: count }, (_, index) => (index + offset + 1).toString(16).padStart(64, '0'));
}

async function readPageImage(history: RuntimeEvent[]) {
  const locator = await writePdf();
  const ingestImageBytes = vi.fn(async ({ bytes }: { bytes: Uint8Array }) => ({
    assetId: 'asset-page-2',
    uri: 'asset://assets/asset-page-2',
    mediaType: 'image/jpeg' as const,
    byteLength: bytes.byteLength,
    width: 1087,
    height: 1536,
    sha256: PAGE_SHA,
    storagePath: 'managed/asset-page-2.jpg',
    createdAt: 1,
  }));
  const issueClaims = vi.fn((input: { selections: readonly { selectionId: string }[] }) =>
    input.selections.map(selection => ({ selectionId: selection.selectionId, uri: 'asset-claim://claim-1' })));
  const context = createToolContextFixture({
    conversationId: 'conv-review',
    turnId: 'turn-review',
    workingHistoryEvents: history,
    patch: {
      runId: RUN_ID,
      parentToolCallId: ToolCallIdSchema.parse('tool-call-review'),
      physicalFileReader: createNodePhysicalFileReader(),
      managedImageIngress: {
        ingestImageBytes,
        ingestLocalImage: vi.fn(() => Promise.reject(new Error('PDF 页面不经本地路径入库。'))),
      },
      toolResultAssetClaims: { issueClaims, consumeClaims: vi.fn(() => []), releaseClaims: vi.fn() },
    },
  });
  const raw = await new ReadFileTool().run({ locator, view: 'page_image', pages: '2' }, context);
  return { result: WorkspaceReadFileResultSchema.parse(JSON.parse(raw)), issueClaims };
}

describe('read_file 重新读取已经看过的图片', () => {
  const visible = guaranteedRetainedToolImageCount(DEFAULT_TOOL_IMAGE_RETENTION);

  it('刚看过的同一张图仍在请求里：不重复附带', async () => {
    const history = toolImageHistory([...otherPages(5), PAGE_SHA, ...otherPages(3, 10)]);
    const { result, issueClaims } = await readPageImage(history);

    expect(result.data).toMatchObject({ attachment_status: 'already_attached' });
    expect(issueClaims).not.toHaveBeenCalled();
  });

  it('之后又读了一批图，这张已被移出请求：重新附带，模型能再看到它', async () => {
    const history = toolImageHistory([PAGE_SHA, ...otherPages(visible)]);
    const { result, issueClaims } = await readPageImage(history);

    expect(result.data).toMatchObject({ attachment_status: 'attached' });
    expect(issueClaims).toHaveBeenCalledTimes(1);
  });

  it('保留窗口的边界：恰好是一定保留的最早一张时仍算在上下文里', async () => {
    const history = toolImageHistory([...otherPages(30), PAGE_SHA, ...otherPages(visible - 1, 40)]);
    const { result } = await readPageImage(history);

    expect(result.data).toMatchObject({ attachment_status: 'already_attached' });
  });
});
