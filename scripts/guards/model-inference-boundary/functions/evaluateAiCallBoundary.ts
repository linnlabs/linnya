/**
 * 存量名单核对：比较当前规则命中与只减不增的基线。
 */
import {
  AI_CALL_RULE_IDS,
  type AiCallLegacyRuleId,
} from '../definitions/aiCallBoundaryRules';
import type { AiCallLegacyAllowlistEntry } from '../definitions/aiCallLegacyAllowlist';
import { analyzeAiCallBoundaryFile } from './analyzeAiCallBoundary';
import {
  createViolation,
  normalize,
  type AiCallBoundaryViolation,
  type AiCallSource,
} from './aiCallBoundarySource';

function entryKey(rule: AiCallLegacyRuleId, file: string): string {
  return `${rule}\t${file}`;
}

/**
 * 校验规则命中与只减不增存量名单：名单外新增、超出基线、过期条目和未收紧的减少都失败。
 */
export function evaluateAiCallBoundary(
  sources: readonly AiCallSource[],
  allowlist: readonly AiCallLegacyAllowlistEntry[],
): AiCallBoundaryViolation[] {
  const normalizedSources = sources.map(source => ({
    file: normalize(source.file),
    content: source.content,
  }));
  const files = new Set(normalizedSources.map(source => source.file));
  const hitsByKey = new Map<string, AiCallBoundaryViolation[]>();
  for (const source of normalizedSources) {
    for (const hit of analyzeAiCallBoundaryFile(source.file, source.content)) {
      if (hit.rule === AI_CALL_RULE_IDS.sdkImport) continue;
      const key = entryKey(hit.rule, hit.file);
      const hits = hitsByKey.get(key) ?? [];
      hits.push(hit);
      hitsByKey.set(key, hits);
    }
  }

  const entriesByKey = new Map<string, AiCallLegacyAllowlistEntry>();
  for (const entry of allowlist) {
    entriesByKey.set(entryKey(entry.rule, normalize(entry.file)), entry);
  }

  const violations: AiCallBoundaryViolation[] = [];
  for (const [key, hits] of hitsByKey) {
    const entry = entriesByKey.get(key);
    if (!entry) {
      violations.push(...hits.map(hit => createViolation(
        hit.rule,
        hit.file,
        hit.line,
        `${hit.detail} 该文件与规则未登记在存量名单。`,
      )));
      continue;
    }
    if (hits.length > entry.count) {
      violations.push(...hits.slice(entry.count).map(hit => createViolation(
        hit.rule,
        hit.file,
        hit.line,
        `${hit.detail} 超出存量基线（基线 ${entry.count} 处，当前 ${hits.length} 处）；只减不增。`,
      )));
    }
  }

  for (const entry of allowlist) {
    const file = normalize(entry.file);
    const key = entryKey(entry.rule, file);
    if (!files.has(file)) {
      violations.push(createViolation(
        entry.rule,
        file,
        1,
        '存量名单条目已过期：文件不存在，请从 aiCallLegacyAllowlist.ts 删除该条。',
      ));
      continue;
    }
    const hits = hitsByKey.get(key) ?? [];
    if (hits.length === 0) {
      violations.push(createViolation(
        entry.rule,
        file,
        1,
        '存量名单条目已过期：不再命中该规则，请从 aiCallLegacyAllowlist.ts 删除该条。',
      ));
      continue;
    }
    if (hits.length < entry.count) {
      violations.push(createViolation(
        entry.rule,
        file,
        1,
        `存量命中已减少：基线 count=${entry.count}，当前 ${hits.length}；请把 count 收紧为 ${hits.length} 或删除该条。`,
      ));
    }
  }

  return violations.sort((left, right) =>
    left.file.localeCompare(right.file, 'en') ||
    left.line - right.line ||
    left.rule.localeCompare(right.rule, 'en')
  );
}
