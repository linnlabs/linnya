import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';

/**
 * 软删除恢复期与后端 `src/domains/custom-agents/definitions/customAgents.ts` 的
 * `CUSTOM_AGENT_RESTORE_WINDOW_MS`（30 天）保持一致；该常量目前尚未导出到 `@app/schemas/custom-agents`。
 */
export const CUSTOM_AGENT_RESTORE_WINDOW_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const CUSTOM_AGENT_RESTORE_WINDOW_MS = CUSTOM_AGENT_RESTORE_WINDOW_DAYS * DAY_MS;

export interface DeletedAgentRetention {
  readonly expired: boolean;
  readonly daysSinceDeleted: number;
  readonly daysRemaining: number;
}

/** 计算已删除 Agent 的已删天数、剩余保留天数及是否已过期。 */
export function computeDeletedAgentRetention(deletedAtMs: number, nowMs: number): DeletedAgentRetention {
  const elapsedMs = Math.max(0, nowMs - deletedAtMs);
  if (elapsedMs > CUSTOM_AGENT_RESTORE_WINDOW_MS) {
    return {
      expired: true,
      daysSinceDeleted: Math.floor(elapsedMs / DAY_MS),
      daysRemaining: 0,
    };
  }
  const daysSinceDeleted = Math.floor(elapsedMs / DAY_MS);
  const daysRemaining = Math.max(1, CUSTOM_AGENT_RESTORE_WINDOW_DAYS - daysSinceDeleted);
  return {
    expired: false,
    daysSinceDeleted,
    daysRemaining,
  };
}

/** 格式化最近删除行的保留期说明（如“3 天前删除，27 天后清除”）。 */
export function formatDeletedAgentRetention(
  deletedAtMs: number,
  nowMs: number,
  message: CustomAgentMessageResolver,
): string {
  const retention = computeDeletedAgentRetention(deletedAtMs, nowMs);
  if (retention.daysSinceDeleted === 0) {
    return message('customAgents.deleted.today', { remaining: retention.daysRemaining });
  }
  return message('customAgents.deleted.daysAgo', {
    days: retention.daysSinceDeleted,
    remaining: retention.daysRemaining,
  });
}
