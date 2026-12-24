import { BaseTool, type ToolParameterSchema, type ToolParameterProperty } from '@plugin/backend/toolRuntime';
import { MAX_PLAN_PALETTE_ALTERNATIVES } from '@plugin/slides/shared/definitions/pptPlanLimits';

const HEX_ITEMS: ToolParameterProperty = { type: 'string', description: '#RRGGBB。' };

const PALETTE_PROPERTIES: Record<string, ToolParameterProperty> = {
  backgrounds: {
    type: 'array', minItems: 1, maxItems: 4,
    description: '页面底色；第二个起可以是封面、章节页的反色底。',
    items: HEX_ITEMS,
  },
  ink: { type: 'string', description: '正文文字色，#RRGGBB。' },
  muted: { type: 'string', description: '次要文字色，#RRGGBB。' },
  accents: { type: 'array', minItems: 1, maxItems: 6, description: '强调色。', items: HEX_ITEMS },
  chart: { type: 'array', minItems: 1, maxItems: 8, description: '图表系列色。', items: HEX_ITEMS },
};

/** look 里一套配色的参数形状，与 DirectionPaletteSchema 一致。 */
function paletteParameter(description: string, extra: Record<string, ToolParameterProperty> = {}): ToolParameterProperty {
  return {
    type: 'object',
    additionalProperties: false,
    description,
    properties: { ...PALETTE_PROPERTIES, ...extra },
    required: ['backgrounds', 'ink', 'accents'],
  };
}

export abstract class PptPlanToolDefinition extends BaseTool {
  readonly name = 'ppt_plan';
  // 计划参数很长，模型要写十几秒到半分钟。占位让卡片和底部状态行在模型一开始写时就出现：
  // 状态行靠这条占位把“寻找灵感中”及时换成“正在创作计划”，去掉占位就只剩参数写完后的一瞬间。
  readonly streaming = {
    emitPlaceholder: true,
    emitArgumentSnapshots: true,
  } as const;

  get description() {
    return [
      '生成 PPT 结构计划并呈现给用户审批。',
      '输出标题、受众、整稿视觉方向，以及每页标题和主要内容说明，供用户一次确认后再建稿。',
      '视觉方向描述设计理念、构图节奏和唯一记忆点。',
      '新建整稿时先只写好封面一页并构建成功，再用 look 传这份文稿的 locator、全稿配色和字体：卡片会显示真实封面给用户看效果。',
      '编辑已有文稿或封面没做出来时可以不传 look。',
      '用户同意后继续写其余页，封面保留为第 1 页；theme.direction 的 palette、fonts 与批准的 look 一致。',
      '用户在卡上换了配色时，修改结果带 paletteChanged: true，plan.look.palette 与 paletteId 是新的一套：按它改 theme 和 direction（imagePalette.id 写 paletteId），重做封面后再提交计划。',
    ].join(' ');
  }

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: {
        type: 'string',
        description: 'PPT 标题。',
      },
      audience: {
        type: 'string',
        description: '目标受众，如"管理层"、"投资者"、"技术团队"。',
      },
      visualDirection: {
        type: 'object',
        additionalProperties: false,
        description: '整份文稿需要用户确认的最小视觉方向，不包含最终 theme 常量或逐页样式。',
        properties: {
          concept: {
            type: 'string',
            description: '整稿遵循什么设计理念，以及这种选择如何服务内容和受众。',
          },
          composition: {
            type: 'string',
            description: '整稿采用的构图、信息密度和页面节奏策略。',
          },
          signature: {
            type: 'string',
            description: '整稿唯一的核心视觉记忆点；不要罗列多种装饰。',
          },
        },
        required: ['concept', 'composition', 'signature'],
      },
      look: {
        type: 'object',
        additionalProperties: false,
        description: '新建整稿时给用户看的样子：已构建的封面所在文稿、全稿配色与字体。',
        properties: {
          presentation: {
            type: 'string',
            description: '只写了封面一页的文稿 locator，例如 workspace:/储能投研.slides。',
          },
          palette: paletteParameter('全稿配色，与 deck.js 的 theme.direction.palette 一致。'),
          paletteId: { type: 'string', description: '这套配色在 linnya palette suggest 结果里的编号，如 plzsjd-3；不是取色得来的不写。' },
          alternatives: {
            type: 'array', minItems: 1, maxItems: MAX_PLAN_PALETTE_ALTERNATIVES,
            description: '取色返回的几套里没选的，按返回顺序写；卡片与选定的一套并列显示，用户可以换。',
            items: paletteParameter('另一套配色，角色对应同 palette。', { id: { type: 'string', description: '这一套的编号。' } }),
          },
          fonts: {
            type: 'array', minItems: 1, maxItems: 6,
            description: '全稿用到的字体族名，与 theme.direction.fonts 一致。',
            items: { type: 'string', description: '字体族名。' },
          },
        },
        required: ['presentation', 'palette', 'fonts'],
      },
      pages: {
        type: 'array',
        description: '逐页计划，每页包含标题和主要内容说明。',
        items: {
          type: 'object',
          additionalProperties: false,
          description: '单页计划。',
          properties: {
            title: { type: 'string', description: '该页标题。' },
            content: {
              type: 'string',
              description:
                '该页主要内容与排布说明，使用一段自然语言描述主要写什么、图表如何摆放、页面重点是什么。',
            },
          },
          required: ['title', 'content'],
        },
      },
    },
    required: ['title', 'visualDirection', 'pages'],
  };
}
