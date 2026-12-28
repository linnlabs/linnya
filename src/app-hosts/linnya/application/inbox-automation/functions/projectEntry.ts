import type { InboxItem, InboxRule } from '@app/schemas/inbox';

export function matchesSample(rule: InboxRule, original: InboxItem | undefined): original is InboxItem {
  return original?.direction === 'incoming' && original.project_id === rule.project_id
    && original.source === rule.source && original.account === rule.account;
}

export function destination(rule: InboxRule, batchId: string) {
  return { pluginId: rule.plugin_id, targetId: rule.target_id, ruleId: rule.rule_id, batchId };
}

export function projectEntry(rule: InboxRule, original: InboxItem) {
  // 不向插件转交原始外部对象，未选中的字段不出项目收件边界。
  return Object.fromEntries(rule.mappings.map(({ from, to }) => [to, original[from]]));
}
