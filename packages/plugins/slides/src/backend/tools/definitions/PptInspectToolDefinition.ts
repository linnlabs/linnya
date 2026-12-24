import { BaseTool, type ToolParameterSchema, type ToolParameterProperty } from '@plugin/backend/toolRuntime';

export const MAX_PAGES_PER_CALL = 10;

type InspectSelectorKey = 'presentation_id' | 'locator' | 'inode';

const SELECTOR_PROPERTIES: Readonly<Record<InspectSelectorKey, ToolParameterProperty>> = {
  presentation_id: {
    type: 'string',
    minLength: 1,
    description: '演示文稿 ID。与 locator、inode 三选一。',
  },
  locator: {
    type: 'string',
    minLength: 1,
    description: 'Workspace locator，例如 workspace:/项目资料/汇报.slides。与其他目标字段三选一。',
  },
  inode: {
    type: 'string',
    minLength: 1,
    description: '稳定 Workspace 节点标识。与其他目标字段三选一；长任务优先使用。',
  },
};

const PAGE_RANGE_PROPERTIES: Readonly<Record<'slideNumber' | 'endSlide', ToolParameterProperty>> = {
  slideNumber: {
    type: 'integer',
    minimum: 1,
    description: '起始页码（从 1 开始）。单独传表示只查该页；配合 endSlide 表示范围起点。',
  },
  endSlide: {
    type: 'integer',
    minimum: 1,
    description: '结束页码（含），必须与 slideNumber 同传且不能小于它。',
  },
};

const INSPECTION_PROPERTIES: Readonly<Record<'heuristics' | 'focus', ToolParameterProperty>> = {
  heuristics: {
    type: 'boolean',
    description: '是否附加 Tier-2 低置信启发式 info 提示。默认只返回确定性 finding。',
  },
  focus: {
    type: 'array',
    minItems: 1,
    maxItems: 4,
    description: '可选源码范围（最多 4 个）。只返回命中节点，以及不同范围在同页的最近节点间距/相交深度；行号从 1 开始且两端都包含。',
    items: {
      type: 'object',
      description: 'deck.js 中一个从 1 开始、两端都包含的源码范围。',
      additionalProperties: false,
      properties: {
        startLine: { type: 'integer', minimum: 1, description: 'deck.js 起始行（含）。' },
        endLine: { type: 'integer', minimum: 1, description: 'deck.js 结束行（含）。' },
      },
      required: ['startLine', 'endLine'],
    },
  },
};

export abstract class PptInspectToolDefinition extends BaseTool {
  readonly name = 'ppt_inspect';

  get description() {
    return [
      '诊断演示文稿中可能存在的布局质量问题。',
      'presentation_id、locator、inode 必须且只能提供一个；endSlide 必须与 slideNumber 同传。',
      'observation 按统一 finding 合同给出问题代码、级别、证据、目标、源码位置与复验动作；data 只返回前端卡片需要的轻量统计。',
      '查看 deck.js 原文和页面组织请使用 read_file；修改时再用 edit_file。',
      '可选 heuristics=true 附加 Tier-2 低置信启发式提示。',
      `单次最多检查 ${MAX_PAGES_PER_CALL} 页；超出时返回 PPT_INSPECT_SCOPE_REQUIRED，不返回局部成功报告。请用 slideNumber+endSlide 分批检查。`,
    ].join(' ');
  }

  // Provider 目录只声明顶层 object；目标互斥与页范围依赖由正式 parser 在执行前严格校验。
  // 顶层 oneOf 会让 Anthropic 拒绝整个请求，不能把执行合同的分支复制到生成 schema。
  readonly parameters: ToolParameterSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      ...SELECTOR_PROPERTIES,
      ...PAGE_RANGE_PROPERTIES,
      ...INSPECTION_PROPERTIES,
    },
    required: [],
  };
}
