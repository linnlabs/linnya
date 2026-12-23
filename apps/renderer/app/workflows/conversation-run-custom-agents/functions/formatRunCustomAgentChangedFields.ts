import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { CustomAgentMessageKey, CustomAgentMessageResolver } from '@/domains/custom-agents';

const FIELD_MESSAGE_KEYS: Readonly<Record<keyof CustomAgentDefinition, CustomAgentMessageKey>> = {
  name: 'customAgents.editor.name',
  description: 'customAgents.editor.description',
  systemPrompt: 'customAgents.editor.systemPrompt',
  icon: 'customAgents.editor.icon',
  color: 'customAgents.editor.color',
  skills: 'customAgents.editor.skills',
  model: 'customAgents.editor.model',
  permissionCap: 'customAgents.editor.permission',
  invocable: 'customAgents.editor.invocable',
  canDelegate: 'customAgents.editor.canDelegate',
  projectIds: 'customAgents.editor.projects',
};

/** 修改卡片第二行：按 changed_fields 顺序列出编辑表单里的字段叫法。 */
export function formatRunCustomAgentChangedFields(
  fields: readonly (keyof CustomAgentDefinition)[],
  message: CustomAgentMessageResolver,
): string {
  return message('customAgents.card.updatedFields', {
    fields: fields.map(field => message(FIELD_MESSAGE_KEYS[field])).join(message('customAgents.card.fieldSeparator')),
  });
}
