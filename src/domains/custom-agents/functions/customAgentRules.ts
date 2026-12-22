import type { CustomAgentDefinition } from '@app/schemas/custom-agents';

/** 名称比较前统一折叠：去首尾空白、Unicode NFKC、小写。 */
export function customAgentNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

/** 两个已按合同解析的定义是否完全相同；projectIds 由当前关联表覆盖后比较。 */
export function sameCustomAgentDefinition(left: CustomAgentDefinition, right: CustomAgentDefinition): boolean {
  return left.name === right.name
    && left.description === right.description
    && left.systemPrompt === right.systemPrompt
    && left.color === right.color
    && left.permissionCap === right.permissionCap
    && left.invocable === right.invocable
    && left.canDelegate === right.canDelegate
    && JSON.stringify(left.icon) === JSON.stringify(right.icon)
    && JSON.stringify(left.skills) === JSON.stringify(right.skills)
    && JSON.stringify(left.model) === JSON.stringify(right.model)
    && left.projectIds.length === right.projectIds.length
    && left.projectIds.every((projectId, index) => projectId === right.projectIds[index]);
}
