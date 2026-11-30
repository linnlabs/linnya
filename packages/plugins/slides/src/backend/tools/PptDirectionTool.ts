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
import { BaseTool, type ToolContext, type ToolParameterSchema } from '@plugin/backend/toolRuntime';
import {
  buildDirectionHistory,
  DIRECTION_BOLDNESS,
  DIRECTION_SCENARIOS,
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

export class PptDirectionTool extends BaseTool {
  readonly name = 'ppt_direction';

  get description() {
    return [
      '新建整份演示文稿、且用户没有指定风格、品牌、模板或参考稿时，在 ppt_plan 之前调用一次，取得本稿的视觉方向。',
      '传入场景和 3–12 个从内容里提炼的具体母题（每个附 0–1 的常见度，越是同类稿子都会用的越接近 1）。',
      '通常返回一个灵感：一整套要照用的视觉系统，含说明和可以直接运行的占位样张；这个场景没有合适的灵感时，返回一套手法（配色逻辑、主色相、字体与图片策略和一个母题）。',
      '两种都附带在 deck.js 里声明 theme.direction 的方法。明显不适合内容时，可以带 rejected（id 与理由）再调用一次换一个；编辑已有文稿时不要调用。',
    ].join(' ');
  }

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      scenario: {
        type: 'string',
        enum: [...DIRECTION_SCENARIOS],
        description: '用途：business 商务汇报、teaching 教学课件、culture 文化讲座、product 产品发布、academic 学术报告、personal 个人分享。',
      },
      boldness: {
        type: 'string',
        enum: [...DIRECTION_BOLDNESS],
        description: '可选。steady 稳妥、balanced 适中、bold 大胆。用户没有表态时不传，按场景默认。',
      },
      motifs: {
        type: 'array',
        minItems: 3,
        maxItems: 12,
        description: '从内容里提炼的具体视觉母题，例如“饕餮纹的对称展开”“电芯的卷绕截面”，不要写“科技感”这类形容词。',
        items: {
          type: 'object',
          description: '一个内容母题。',
          additionalProperties: false,
          properties: {
            text: { type: 'string', minLength: 1, maxLength: 80, description: '母题，一句具体的话。' },
            typicality: { type: 'number', minimum: 0, maximum: 1, description: '同类稿子里有多常见：0 很少见，1 人人都用。' },
          },
          required: ['text', 'typicality'],
        },
      },
      requireImages: {
        type: 'boolean',
        description: '用户要求配图，或内容离不开图片（器物、人物、现场、实验装置）时传 true：程序才会给以照片为主的灵感，也不会发“只用图解”“以字为画”。',
      },
      rejected: {
        type: 'array',
        maxItems: 5,
        description: '可选。上一次给出的灵感或手法确实不适合本稿时填写，程序换一个。',
        items: {
          type: 'object',
          description: '一次退回。',
          additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1, description: '上一次结果里的灵感编号或 cardId。' },
            reason: { type: 'string', minLength: 4, maxLength: 200, description: '为什么不适合这份内容。' },
          },
          required: ['id', 'reason'],
        },
      },
    },
    required: ['scenario', 'motifs'],
  };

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
