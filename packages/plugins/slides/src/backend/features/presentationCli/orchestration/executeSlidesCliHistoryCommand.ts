import path from 'node:path';

import { formatConversationFileLocator, parseFileLocator } from '@app/schemas/file-locator';
import { DocumentHistoryError } from '@plugin/backend/documentHistory';

import { stripAuthoringMarkers } from '../../../sandbox/authoringIdentity';
import { diffPresentationSources } from '../../presentationSourceHistory';
import {
  SLIDES_CLI_DIFF_REPORT_KIND,
  SLIDES_CLI_DIFF_REPORT_VERSION,
  SLIDES_CLI_VERSION,
  SlidesCliError,
  SlidesCliExitCode,
  type SlidesCliDiffCommand,
  type SlidesCliDiffReport,
  type SlidesCliExecutionResult,
  type SlidesCliHistoryCommand,
  type SlidesCliHistoryPort,
  type WriteManagedSlidesFile,
} from '../definitions/slidesCli';
import {
  buildSlidesCliHistoryReport,
  compareSlidesCliManualEdits,
  selectSlidesCliDiffVersions,
  toSlidesCliVersionReference,
} from '../functions/buildSlidesCliHistoryReports';

export async function executeSlidesCliHistoryCommand(
  command: SlidesCliHistoryCommand,
  port: SlidesCliHistoryPort,
  signal?: AbortSignal,
): Promise<SlidesCliExecutionResult> {
  signal?.throwIfAborted();
  const state = await port.getDocumentBuildState(command.presentationId);
  const revisions = await port.listRevisions(command.presentationId);
  return reportResult(buildSlidesCliHistoryReport({ state, revisions, limit: command.limit }), command.format);
}

/** 读两版源码 → 行级 diff 写进会话目录 → 报告统计与人工值块变化。 */
export async function executeSlidesCliDiffCommand(
  command: SlidesCliDiffCommand,
  port: SlidesCliHistoryPort,
  writeFile: WriteManagedSlidesFile,
  signal?: AbortSignal,
): Promise<SlidesCliExecutionResult> {
  try {
    signal?.throwIfAborted();
    const state = await port.getDocumentBuildState(command.presentationId);
    const { from, to } = selectSlidesCliDiffVersions({
      revisions: await port.listRevisions(command.presentationId),
      currentVersionNumber: state.versionNumber,
      ...(command.fromVersion === undefined ? {} : { fromVersion: command.fromVersion }),
      ...(command.toVersion === undefined ? {} : { toVersion: command.toVersion }),
    });
    const before = await readSource(port, command.presentationId, from.revision);
    const after = await readSource(port, command.presentationId, to.revision);
    signal?.throwIfAborted();
    const fromReference = toSlidesCliVersionReference(from);
    const toReference = toSlidesCliVersionReference(to);
    const shown = (source: string) => (command.includeIdentityMarkers ? source : stripAuthoringMarkers(source));
    const markerNote = command.includeIdentityMarkers ? '' : ', identity markers omitted';
    const diff = diffPresentationSources({
      before: shown(before), after: shown(after), contextLines: command.contextLines,
      // 文件头写明去掉了标记：这份 diff 的内容与磁盘上的 deck.js 差这些注释，不能直接拿去打补丁。
      beforeLabel: `deck.js (version ${from.revision}, ${from.origin}, ${fromReference.createdAt}${markerNote})`,
      afterLabel: `deck.js (version ${to.revision}, ${to.origin}, ${toReference.createdAt}${markerNote})`,
    });
    let file: SlidesCliDiffReport['file'] = null;
    if (diff.hunkCount > 0) {
      const fileName = `deck-v${from.revision}-v${to.revision}.diff`;
      const bytes = Buffer.from(diff.unified, 'utf8');
      await writeFile({ root: command.output.root, fileName, bytes });
      const directory = parseFileLocator(command.output.directoryReference);
      if (directory.kind !== 'conversation') {
        throw new Error('Managed Slides diff directory must use a conversation locator.');
      }
      file = {
        fileName,
        sizeBytes: bytes.byteLength,
        locator: formatConversationFileLocator(path.posix.join(directory.relativePath, fileName)),
      };
    }
    const report: SlidesCliDiffReport = {
      kind: SLIDES_CLI_DIFF_REPORT_KIND,
      schemaVersion: SLIDES_CLI_DIFF_REPORT_VERSION,
      cliVersion: SLIDES_CLI_VERSION,
      presentation: { id: command.presentationId },
      from: fromReference,
      to: toReference,
      identityMarkers: command.includeIdentityMarkers ? 'included' : 'omitted',
      changed: diff.hunkCount > 0,
      addedLines: diff.addedLines,
      removedLines: diff.removedLines,
      hunkCount: diff.hunkCount,
      manualEdits: compareSlidesCliManualEdits(before, after),
      file,
    };
    return reportResult(report, command.format);
  } catch (error) {
    if (error instanceof SlidesCliError && !signal?.aborted) {
      return { exitCode: error.exitCode, stdout: '', stderr: `${error.code}: ${error.message}\n` };
    }
    throw error;
  }
}

async function readSource(port: SlidesCliHistoryPort, presentationId: string, versionNumber: number): Promise<string> {
  try {
    return await port.readVersionSource(presentationId, versionNumber);
  } catch (error) {
    // 列出版本和读源码之间，后台重链可能刚好清掉这一版；如实报告，让调用方重新 history。
    if (error instanceof DocumentHistoryError && error.code === 'version_not_found') {
      throw new SlidesCliError(
        'slides.cli.version_unavailable',
        SlidesCliExitCode.PRESENTATION_UNAVAILABLE,
        `Version ${versionNumber} was removed by history cleanup while reading. Run history again.`,
      );
    }
    throw error;
  }
}

function reportResult(report: object, format: 'json' | 'pretty' | undefined): SlidesCliExecutionResult {
  return {
    exitCode: SlidesCliExitCode.SUCCESS,
    stdout: `${JSON.stringify(report, null, format === 'pretty' ? 2 : undefined)}\n`,
    stderr: '',
  };
}
