/**
 * PptDirectionTool
 *
 * 新建整稿前为本稿找一个灵感：一整套可以照用的视觉系统（说明 + 占位样张），由程序按场景权重、
 * 大胆度与本机历史降权随机推荐一个、另备两个。这个场景还没有合适的灵感时（过渡期），
 * 改发一套手法：手法、配色逻辑、主色相、字体策略、图片策略与内容母题。
 * 用户界面上它只是“寻找灵感”的一步，不出现抽签说法；模型看到的工具名仍叫 ppt_direction，
 * “方向”比“灵感”对模型的约束更强，而灵感要照用。
 */

import { randomUUID } from 'node:crypto';
import { PptDirectionToolDefinition } from './definitions/PptDirectionToolDefinition';
import type { ToolContext } from '@plugin/backend/toolRuntime';
import {
  buildDirectionHistory,
  drawDirections,
  drawInspiration,
  EMPTY_DIRECTION_HISTORY,
  formatDirectionDrawForAgent,
  formatInspirationForAgent,
  PptDirectionToolArgsSchema,
  PptDirectionToolResultSchema,
  type DirectionHistory,
  type PptDirectionToolArgs,
  type PptDirectionToolResult,
} from '@plugin/slides/shared/designDirection';
import { loadBuiltinInspirations } from '../features/designInspirations';
import { getPresentationCoordinator } from './toolSupport';

/** 降权窗口覆盖最近 15 份；多读一些，留给以后调整窗口。 */
const HISTORY_LIMIT = 30;

export class PptDirectionTool extends PptDirectionToolDefinition {
  protected override validateArguments(args: Record<string, unknown>): { success: boolean; error?: string } {
    const parsed = PptDirectionToolArgsSchema.safeParse(args);
    if (parsed.success) return { success: true };
    return {
      success: false,
      error: `PPT_DIRECTION_ARGUMENTS_INVALID: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
        .join('; ')}`,
    };
  }

  getExecutionSummary(output: string): string {
    try {
      const { data } = PptDirectionToolResultSchema.parse(JSON.parse(output));
      const name = data.kind === 'inspiration' ? data.inspiration.name : data.card.name;
      return `ppt_direction：${name}（${data.drawId}）`;
    } catch {
      return 'ppt_direction：结果无法解析。';
    }
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const input = PptDirectionToolArgsSchema.parse(args);
    const history = await readHistory(context);
    const rejectedIds = input.rejected?.map((entry) => entry.id) ?? [];
    const seed = input.seed ?? randomUUID().slice(0, 8);
    const result = await drawInspirationResult(input, seed, history, rejectedIds)
      ?? drawCardResult(input, seed, history, rejectedIds);
    return JSON.stringify(PptDirectionToolResultSchema.parse(result));
  }
}

async function drawInspirationResult(
  input: PptDirectionToolArgs,
  seed: string,
  history: DirectionHistory,
  rejectedIds: readonly string[],
): Promise<PptDirectionToolResult | null> {
  const inspirations = await loadBuiltinInspirations();
  const draw = drawInspiration({
    scenario: input.scenario,
    ...(input.boldness ? { boldness: input.boldness } : {}),
    ...(input.requireImages === true ? { requireImages: true } : {}),
    seed,
    history,
    excludeIds: rejectedIds,
    inspirations: inspirations.map((entry) => entry.meta),
  });
  if (draw == null) return null;
  const inspiration = inspirations.find((entry) => entry.meta.id === draw.inspiration.id);
  // draw 只会从传入的元数据里选，找不到说明上面两行被改坏了。
  if (inspiration == null) throw new Error(`PPT_DIRECTION_INSPIRATION_MISSING: ${draw.inspiration.id}`);
  const { meta } = inspiration;
  return {
    data: {
      kind: 'inspiration',
      drawId: draw.drawId,
      scenario: draw.scenario,
      boldness: draw.boldness,
      inspiration: { id: meta.id, version: meta.version, name: meta.name, summary: meta.summary },
      cover: { id: draw.cover.id, name: draw.cover.name },
      alternatives: draw.alternatives.map((entry) => ({ id: entry.id, name: entry.name })),
      rejectedIds: [...rejectedIds],
    },
    observation: formatInspirationForAgent(draw, inspiration),
  };
}

function drawCardResult(
  input: PptDirectionToolArgs,
  seed: string,
  history: DirectionHistory,
  rejectedIds: readonly string[],
): PptDirectionToolResult {
  const [draw] = drawDirections({
    scenario: input.scenario,
    ...(input.boldness ? { boldness: input.boldness } : {}),
    ...(input.requireImages === true ? { requireImages: true } : {}),
    motifs: input.motifs,
    seed,
    history,
    excludeCardIds: rejectedIds,
  });
  if (draw == null) {
    throw new Error(`PPT_DIRECTION_POOL_EMPTY: 场景 ${input.scenario} 没有可用的方向。`);
  }
  return {
    data: {
      kind: 'card',
      drawId: draw.drawId,
      poolVersion: draw.poolVersion,
      scenario: draw.scenario,
      boldness: draw.boldness,
      card: { id: draw.card.id, name: draw.card.name, family: draw.card.family },
      colorLogic: draw.colorLogic.id,
      hueBin: draw.hue?.bin ?? null,
      typeStrategy: draw.typeStrategy.id,
      imageStrategy: draw.imageStrategy.id,
      coverComposition: draw.coverComposition.id,
      motif: draw.motif,
      rejectedIds: [...rejectedIds],
    },
    observation: formatDirectionDrawForAgent(draw),
  };
}

/** 本机历史读不到时按无历史处理：降权只是优化，不能挡住建稿。 */
async function readHistory(context: ToolContext): Promise<DirectionHistory> {
  try {
    const uses = await getPresentationCoordinator(context)?.listRecentDirectionUses?.(HISTORY_LIMIT);
    return buildDirectionHistory(uses ?? []);
  } catch {
    return EMPTY_DIRECTION_HISTORY;
  }
}
