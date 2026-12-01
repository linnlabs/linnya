import type { SlidesDocumentBuildState } from '@plugin/slides/shared';

import type { PresentationRevisionRecord } from '../../../persistence/definitions/presentationRepository';
import {
  diffManualEdits,
  readManualEditsFromDeckSource,
  SlidesManualEditSourceError,
} from '../../presentationManualEditing';
import {
  SLIDES_CLI_HISTORY_REPORT_KIND,
  SLIDES_CLI_HISTORY_REPORT_VERSION,
  SLIDES_CLI_VERSION,
  SlidesCliError,
  SlidesCliExitCode,
  type SlidesCliDiffReport,
  type SlidesCliHistoryReport,
  type SlidesCliVersionReference,
} from '../definitions/slidesCli';

export function toSlidesCliVersionReference(record: PresentationRevisionRecord): SlidesCliVersionReference {
  return {
    versionId: record.revisionId,
    versionNumber: record.revision,
    origin: record.origin,
    createdAt: new Date(record.createdAt).toISOString(),
  };
}

/** revisions 来自仓储，新的在前。 */
export function buildSlidesCliHistoryReport(input: {
  readonly state: SlidesDocumentBuildState;
  readonly revisions: readonly PresentationRevisionRecord[];
  readonly limit: number;
}): SlidesCliHistoryReport {
  return {
    kind: SLIDES_CLI_HISTORY_REPORT_KIND,
    schemaVersion: SLIDES_CLI_HISTORY_REPORT_VERSION,
    cliVersion: SLIDES_CLI_VERSION,
    presentation: {
      id: input.state.presentationId,
      currentVersionNumber: input.state.versionNumber,
      hasUnresolvedDraft: input.state.state === 'draft',
    },
    totalVersionCount: input.revisions.length,
    truncated: input.revisions.length > input.limit,
    versions: input.revisions.slice(0, input.limit).map(record => ({
      ...toSlidesCliVersionReference(record),
      current: record.revisionId === input.state.versionId,
    })),
  };
}

/**
 * 决定对比哪两版。版本号允许有空洞（历史压缩会删掉中间版本），所以“前一版”是列表里实际保留的上一条，
 * 不是号码减一；点名的版本已被清理时明确报错并给出还在的版本，不就近替换。
 */
export function selectSlidesCliDiffVersions(input: {
  readonly revisions: readonly PresentationRevisionRecord[];
  readonly currentVersionNumber: number;
  readonly fromVersion?: number;
  readonly toVersion?: number;
}): { readonly from: PresentationRevisionRecord; readonly to: PresentationRevisionRecord } {
  const ascending = [...input.revisions].sort((a, b) => a.revision - b.revision);
  const find = (versionNumber: number, option: string): PresentationRevisionRecord => {
    const record = ascending.find(entry => entry.revision === versionNumber);
    if (!record) throw versionUnavailable(`${option} ${versionNumber} is not a saved version`, ascending);
    return record;
  };
  const to = find(input.toVersion ?? input.currentVersionNumber, '--to-version');
  if (input.fromVersion !== undefined) {
    const from = find(input.fromVersion, '--from-version');
    if (from.revision >= to.revision) {
      throw versionUnavailable(`--from-version ${from.revision} is not older than version ${to.revision}`, ascending);
    }
    return { from, to };
  }
  const older = ascending.filter(entry => entry.revision < to.revision);
  const previous = older[older.length - 1];
  if (!previous) throw versionUnavailable(`Version ${to.revision} is the oldest saved version; there is nothing to compare it with`, ascending);
  return { from: previous, to };
}

export function compareSlidesCliManualEdits(before: string, after: string): SlidesCliDiffReport['manualEdits'] {
  try {
    return { readable: true, changes: diffManualEdits(readManualEditsFromDeckSource(before), readManualEditsFromDeckSource(after)) };
  } catch (error) {
    // 只有“源码不是编辑器能改的形状”属于预期；其他异常是真故障，照常抛出。
    if (error instanceof SlidesManualEditSourceError) return { readable: false, reason: error.message };
    throw error;
  }
}

function versionUnavailable(message: string, ascending: readonly PresentationRevisionRecord[]): SlidesCliError {
  const saved = ascending.map(entry => entry.revision);
  const listed = saved.length > 12 ? `${saved.slice(0, 3).join(', ')}, …, ${saved.slice(-8).join(', ')}` : saved.join(', ');
  return new SlidesCliError(
    'slides.cli.version_unavailable',
    SlidesCliExitCode.PRESENTATION_UNAVAILABLE,
    `${message}. Saved versions: ${listed}. Run history to see them with their origin.`,
  );
}
