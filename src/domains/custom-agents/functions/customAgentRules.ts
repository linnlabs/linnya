import { CustomAgentDefinitionSchema, type CustomAgentDefinition } from '@app/schemas/custom-agents';

/** 名称比较前统一折叠：去首尾空白、Unicode NFKC、小写。 */
export function customAgentNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

export type CustomAgentField = keyof CustomAgentDefinition;

/** 直接取合同里的字段，新增字段时不会漏比。 */
const FIELDS = CustomAgentDefinitionSchema.keyof().options;

/** 两个已按合同解析的定义有哪些字段不同，按合同里的顺序给出。 */
export function changedCustomAgentFields(
  before: CustomAgentDefinition,
  after: CustomAgentDefinition,
): readonly CustomAgentField[] {
  return FIELDS.filter(field => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

/** 一轮回复里的改动还能不能撤销：没删除，而且停在它留下的那一版；之后又改过就不撤，免得盖掉后来的修改。 */
export function canUndoRunEdit(
  current: { readonly version: number; readonly deletedAt: number | null },
  lastRunVersion: number,
): boolean {
  return current.deletedAt === null && current.version === lastRunVersion;
}
