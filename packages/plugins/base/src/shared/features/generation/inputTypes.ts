import { BASE_COLUMN_TYPE_IDS, type BaseColumnTypeId } from '../../definitions/columnTypes';

/**
 * 一列能以什么身份参与生成：
 * - `text`：格子内容本身是文字（或后端能稳妥转成文字），可以作依据列拼进提示词；
 * - `reference_image`：格子是图片，只能作图片生成的参考图，不能拼进提示词；
 * - `none`：值交给模型没有意义（复选框是 true/false，关联是记录 ID，日期、数字没有上下文），不参与。
 */
export type GenerationSourceRole = 'text' | 'reference_image' | 'none';

/**
 * 列头菜单“根据此列生成”、生成设置里的依据列候选、后端组装提示词共用这一张表。
 * 用 Record 列全所有列类型：新增列类型时这里会编译报错，必须先想清楚它算哪一类。
 * 关联列虽然也能作参考图（取目标记录的图片字段），但要另选字段，不从列头一步建，所以归 `none`。
 */
const GENERATION_SOURCE_ROLES: Readonly<Record<BaseColumnTypeId, GenerationSourceRole>> = {
  text: 'text',
  select: 'text',
  multi_select: 'text',
  status: 'text',
  url: 'text',
  // 后端只把文件名交给模型，不读内容、不发完整路径。
  file: 'text',
  image: 'reference_image',
  number: 'none',
  currency: 'none',
  percent: 'none',
  rating: 'none',
  date: 'none',
  datetime: 'none',
  checkbox: 'none',
  phone: 'none',
  email: 'none',
  color: 'none',
  autonumber: 'none',
  created_time: 'none',
  modified_time: 'none',
  modified_by: 'none',
  assignee: 'none',
  relation: 'none',
  recurrence: 'none',
};

export function generationSourceRole(type: BaseColumnTypeId): GenerationSourceRole {
  return GENERATION_SOURCE_ROLES[type];
}

/** 能作依据列、把格子内容拼进提示词的列类型。 */
export function isGenerationInputType(type: BaseColumnTypeId): boolean {
  return GENERATION_SOURCE_ROLES[type] === 'text';
}

/** 能作依据列的全部类型；拒绝时写进说明，调用方不用另查。 */
export function generationInputTypes(): readonly BaseColumnTypeId[] {
  return BASE_COLUMN_TYPE_IDS.filter(isGenerationInputType);
}

/**
 * 每行至少要有一处随行变化的来源：依据列，或图片生成的参考列。
 * 两者都没有时每一行的提示词完全相同，生成整列没有意义。
 */
export function hasPerRowGenerationSource(settings: {
  readonly inputColumnIds: readonly string[];
  readonly referenceColumnId?: string;
}): boolean {
  return settings.inputColumnIds.length > 0 || Boolean(settings.referenceColumnId);
}
