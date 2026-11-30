import { describe, expect, it } from 'vitest';
import type { ToolContext } from '@plugin/backend/toolRuntime';
import { PptDirectionToolResultSchema, type DirectionUse } from '@plugin/slides/shared/designDirection';
import { loadBuiltinInspirations } from '../features/designInspirations';
import { attachPresentationCoordinatorToToolContext } from './toolContextBinding';
import { PptDirectionTool } from './PptDirectionTool';

const MOTIFS = [
  { text: '饕餮纹的对称展开', typicality: 0.7 },
  { text: '范铸法的陶范分块', typicality: 0.2 },
  { text: '铭文拓片的墨色', typicality: 0.4 },
];

function contextWithHistory(uses: DirectionUse[]): ToolContext {
  const coordinator = { listRecentDirectionUses: async () => uses };
  return attachPresentationCoordinatorToToolContext({} as ToolContext, coordinator as never);
}

async function run(args: Record<string, unknown>, context: ToolContext = {} as ToolContext) {
  const output = await new PptDirectionTool().run(args, context);
  return PptDirectionToolResultSchema.parse(JSON.parse(output));
}

describe('PptDirectionTool', () => {
  it('文化讲座、内容离不开图片：给一个灵感，说明和样张整份交给 Agent，同一种子可复现', async () => {
    const args = { scenario: 'culture', motifs: MOTIFS, requireImages: true, seed: 'fixed-1' };
    const first = await run(args);
    const second = await run(args);
    expect(second).toEqual(first);
    if (first.data.kind !== 'inspiration') throw new Error('文化讲座应当给灵感');

    const { inspiration, cover, alternatives } = first.data;
    expect(first.data.drawId).toBe('fixed-1-1');
    expect(alternatives.map(entry => entry.id)).not.toContain(inspiration.id);
    // Agent 照抄进 deck.js 的声明写全了：drawId、灵感编号、版本与封面写法。
    expect(first.observation).toContain(`drawId 写 "fixed-1-1"`);
    expect(first.observation).toContain(`inspiration 写 { id: "${inspiration.id}", version: ${inspiration.version}, cover: "${cover.id}" }`);
    expect(first.observation).toContain('—— 灵感说明 ——');
    expect(first.observation).toContain('—— 样张 sample.js');
    expect(first.observation).toContain('compose({');
    expect(first.observation).not.toMatch(/抽签|签池/u);
  });

  it('退回的灵感不再给出；同场景没有别的灵感时改给一套手法', async () => {
    const base = { scenario: 'culture', motifs: MOTIFS, requireImages: true, seed: 'fixed-2' };
    const first = await run(base);
    if (first.data.kind !== 'inspiration') throw new Error('文化讲座应当给灵感');
    const rejectedOnce = [{ id: first.data.inspiration.id, reason: '找不到能去背的实物照片' }];
    const second = await run({ ...base, rejected: rejectedOnce });
    if (second.data.kind !== 'inspiration') throw new Error('文化讲座还有别的灵感');
    expect(second.data.inspiration.id).not.toBe(first.data.inspiration.id);
    expect(second.data.rejectedIds).toEqual([first.data.inspiration.id]);

    const rejectedAll = [...rejectedOnce, { id: second.data.inspiration.id, reason: '照片不够撑起整份稿子' }];
    const third = await run({ ...base, rejected: rejectedAll });
    expect(third.data.kind).toBe('card');
    expect(third.observation).toContain('在 rejected 里写明 id "');
  });

  it('以数据为主的汇报（没说离不开图片）只给不以照片为主的灵感', async () => {
    const imageUseById = new Map((await loadBuiltinInspirations()).map(entry => [entry.meta.id, entry.meta.imageUse]));
    for (const seed of ['fixed-3a', 'fixed-3b', 'fixed-3c', 'fixed-3d', 'fixed-3e']) {
      const result = await run({ scenario: 'business', motifs: MOTIFS, seed });
      if (result.data.kind !== 'inspiration') throw new Error('商业汇报已有合适的灵感');
      expect(imageUseById.get(result.data.inspiration.id)).not.toBe('heavy');
    }
  });

  it('读本机历史给封面写法降权；历史读取失败时照常给出', async () => {
    const baseline = await run({ scenario: 'culture', motifs: MOTIFS, requireImages: true, seed: 'fixed-4' });
    if (baseline.data.kind !== 'inspiration') throw new Error('文化讲座应当给灵感');
    const withHistory = await run(
      { scenario: 'culture', motifs: MOTIFS, requireImages: true, seed: 'fixed-4' },
      contextWithHistory([{ inspirationId: baseline.data.inspiration.id, inspirationCover: baseline.data.cover.id, accent: '#2255CC' }]),
    );
    expect(withHistory.data.drawId).toBe('fixed-4-1');
    const failing = attachPresentationCoordinatorToToolContext({} as ToolContext, {
      listRecentDirectionUses: async () => { throw new Error('db closed'); },
    } as never);
    await expect(run({ scenario: 'culture', motifs: MOTIFS }, failing)).resolves.toBeDefined();
  });

  it('参数不合法时给出可修正的错误', () => {
    const tool = new PptDirectionTool() as unknown as {
      validateArguments(args: Record<string, unknown>): { success: boolean; error?: string };
    };
    const result = tool.validateArguments({ scenario: 'culture', motifs: MOTIFS.slice(0, 1) });
    expect(result.success).toBe(false);
    expect(result.error).toContain('PPT_DIRECTION_ARGUMENTS_INVALID');
  });
});
