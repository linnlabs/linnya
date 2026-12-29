import { BaseTool, type ToolParameterSchema } from '@plugin/backend/toolRuntime';
import { DIRECTION_BOLDNESS, DIRECTION_SCENARIOS } from '@plugin/slides/shared/designDirection/definitions/directionOptions';

export abstract class PptDirectionToolDefinition extends BaseTool {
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
}
