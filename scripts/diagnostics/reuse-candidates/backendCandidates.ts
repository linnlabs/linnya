import type { ReuseCandidateGitContext } from './gitTreeReader';

export interface BackendParseError {
  readonly rev: 'base' | 'head';
  readonly file: string;
  readonly message: string;
}

export interface BackendReuseCandidatesReport {
  readonly status: 'placeholder' | 'ready';
  readonly inlinePrimitives: readonly unknown[];
  readonly wholeFunctionGrowth: readonly unknown[];
  readonly parseErrors: readonly BackendParseError[];
}

export function collectBackendReuseCandidates(
  _context: ReuseCandidateGitContext,
): BackendReuseCandidatesReport {
  return {
    status: 'placeholder',
    inlinePrimitives: [],
    wholeFunctionGrowth: [],
    parseErrors: [],
  };
}

export function formatBackendReuseCandidatesSection(
  report: BackendReuseCandidatesReport,
): string[] {
  if (report.status === 'placeholder') {
    return ['## 后端原语内联写法与整函数新增清单', '', '- 后端候选收集模块待接入。'];
  }
  return [];
}
