import type { CustomAgentMutationResult, CustomAgentReadResult, CustomAgents } from 'src/domains/custom-agents';

/** 每次写入都会推进更新时间或改变删除状态；都没变说明保存的是同一份定义。 */
function stamp(result: CustomAgentReadResult | CustomAgentMutationResult): string | null {
  if (result.status !== 'ok' && result.status !== 'deleted') return null;
  const { version, updatedAt, deletedAt } = result.agent;
  return `${version}/${updatedAt}/${deletedAt}`;
}

/** 给 Agent 服务包上变化推送：内容真的变了才通知。 */
export function withCustomAgentChangePublishing(service: CustomAgents, publish: () => void): CustomAgents {
  function publishIfChanged<Result extends CustomAgentMutationResult | { readonly status: 'failed' }>(
    id: string,
    write: () => Result,
  ): Result {
    const before = stamp(service.read(id));
    const result = write();
    if (result.status === 'ok' && stamp(service.read(id)) !== before) publish();
    return result;
  }
  return {
    ...service,
    create(input) {
      const result = service.create(input);
      if (result.status === 'ok') publish();
      return result;
    },
    update: input => publishIfChanged(input.id, () => service.update(input)),
    delete: input => publishIfChanged(input.id, () => service.delete(input)),
    restoreDeleted: input => publishIfChanged(input.id, () => service.restoreDeleted(input)),
    restoreVersion: input => publishIfChanged(input.id, () => service.restoreVersion(input)),
    undoRunChange: input => publishIfChanged(input.agentId, () => service.undoRunChange(input)),
    purgeExpired(now) {
      const removed = service.purgeExpired(now);
      if (removed.length > 0) publish();
      return removed;
    },
  };
}
