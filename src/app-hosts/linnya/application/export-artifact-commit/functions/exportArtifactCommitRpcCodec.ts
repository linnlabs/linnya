import type { ExportArtifactStage } from './stagedExportArtifact';
import type {
  ExportArtifactCommitRequest,
  ExportArtifactCommitResult,
} from '@linnya/plugin-host-contract/backend/exportArtifact';
import { isRecord } from '@linnya/foundation';

export function parseExportArtifactCommitMailboxArgs(
  args: readonly unknown[]
):
  | ExportArtifactCommitRequest
  | (Omit<ExportArtifactCommitRequest, 'bytes'> & { stage: ExportArtifactStage }) {
  if (args.length !== 1) throw new Error('Export artifact commit mailbox 必须含一个参数');
  const request = readRecord(args[0], 'request');
  const target = {
    pluginId: readNonEmptyString(request.pluginId, 'pluginId'),
    targetToken: readNonEmptyString(request.targetToken, 'targetToken'),
    extension: readNonEmptyString(request.extension, 'extension'),
    mediaType: readNonEmptyString(request.mediaType, 'mediaType'),
  };
  if ('stage' in request) {
    requireExactKeys(request, [...Object.keys(target), 'stage']);
    const stage = readRecord(request.stage, 'stage');
    requireExactKeys(stage, ['id', 'byteLength', 'sha256']);
    const { id, byteLength, sha256 } = stage;
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      typeof byteLength !== 'number' ||
      !Number.isSafeInteger(byteLength) ||
      byteLength <= 0 ||
      typeof sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(sha256)
    )
      throw new Error('Export artifact 暂存凭据不合法');
    return { ...target, stage: { id, byteLength, sha256 } };
  }
  requireExactKeys(request, [...Object.keys(target), 'bytes']);
  return { ...target, bytes: readNonEmptyBytes(request.bytes) };
}

export function parseExportArtifactCommitMailboxResult(value: unknown): ExportArtifactCommitResult {
  const result = readRecord(value, 'result');
  requireExactKeys(result, ['fileName', 'byteLength']);
  if (
    typeof result.byteLength !== 'number' ||
    !Number.isSafeInteger(result.byteLength) ||
    result.byteLength <= 0
  ) {
    throw new Error('Export artifact commit byteLength 不合法');
  }
  return {
    fileName: readNonEmptyString(result.fileName, 'fileName'),
    byteLength: result.byteLength,
  };
}

function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`Export artifact commit ${label} 必须是对象`);
  }
  return value;
}

function requireExactKeys(value: Record<string, unknown>, expected: readonly string[]): void {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  if (
    actual.length !== sortedExpected.length ||
    actual.some((key, index) => key !== sortedExpected[index])
  ) {
    throw new Error(`Export artifact commit 字段不合法: ${actual.join(',')}`);
  }
}

function readNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Export artifact commit ${label} 必须是非空字符串`);
  }
  return value;
}

function readNonEmptyBytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength === 0) {
    throw new Error('Export artifact commit bytes 必须是非空 Uint8Array');
  }
  return value;
}
