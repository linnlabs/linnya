import {
  CUSTOM_AGENT_NAME_MAX_LENGTH,
  type CustomAgentDefinition,
} from '@app/schemas/custom-agents';
import type { CustomAgentDraft } from '../definitions/customAgentDraft';
import { draftFromDefinition } from './customAgentDraft';

/** 与后端 custom-agents domain 保持一致的名称折叠规则：NFKC + 去首尾空白 + 小写。 */
export function normalizeCustomAgentNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

function fitNameWithSuffix(base: string, tail: string, maxLength: number): string {
  const allowedBaseLength = Math.max(1, maxLength - tail.length);
  const trimmedBase = base.trim().slice(0, allowedBaseLength).trimEnd();
  return `${trimmedBase}${tail}`;
}

/**
 * 为“复制一份”生成不重名且不超过长度上限的名称：
 * 优先“{原名} 副本”，冲突时依次尝试“{原名} 副本 2”、“{原名} 副本 3”……
 */
export function buildDuplicateAgentName(
  sourceName: string,
  existingNames: readonly string[],
  options: {
    readonly suffix: string;
    readonly maxLength?: number;
  },
): string {
  const maxLength = options.maxLength ?? CUSTOM_AGENT_NAME_MAX_LENGTH;
  const taken = new Set(existingNames.map(normalizeCustomAgentNameKey));
  const base = sourceName.trim();

  const firstTail = ` ${options.suffix}`;
  const firstCandidate = fitNameWithSuffix(base, firstTail, maxLength);
  if (!taken.has(normalizeCustomAgentNameKey(firstCandidate))) {
    return firstCandidate;
  }

  for (let index = 2; index < 10_000; index += 1) {
    const tail = ` ${options.suffix} ${index}`;
    const candidate = fitNameWithSuffix(base, tail, maxLength);
    if (!taken.has(normalizeCustomAgentNameKey(candidate))) {
      return candidate;
    }
  }
  return firstCandidate;
}

/** 为“换个名称恢复”弹窗生成预填建议名（“审稿 2”、“审稿 3”……），不超过长度上限。 */
export function buildRenameRestoreSuggestion(
  sourceName: string,
  existingNames: readonly string[],
  maxLength: number = CUSTOM_AGENT_NAME_MAX_LENGTH,
): string {
  const taken = new Set(existingNames.map(normalizeCustomAgentNameKey));
  const base = sourceName.trim();

  for (let index = 2; index < 10_000; index += 1) {
    const tail = ` ${index}`;
    const candidate = fitNameWithSuffix(base, tail, maxLength);
    if (!taken.has(normalizeCustomAgentNameKey(candidate))) {
      return candidate;
    }
  }
  return fitNameWithSuffix(base, ' 2', maxLength);
}

/** 把已有 Agent 定义完整带入新建草稿（保留图标、颜色、技能、项目），仅替换名称为副本名。 */
export function createDuplicateCustomAgentDraft(
  definition: CustomAgentDefinition,
  duplicateName: string,
): CustomAgentDraft {
  return {
    ...draftFromDefinition(definition),
    name: duplicateName,
  };
}
