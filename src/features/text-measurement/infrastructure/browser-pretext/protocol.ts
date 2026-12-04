import { isRecord } from '@linnya/foundation';
import type {
  NormalizedClusterAdvanceRequest,
  NormalizedTextMeasureInput,
  TextMeasureResult,
} from '../../index.js';

export const PROTOCOL_VERSION = 1 as const;

export const MEASUREMENT_WORKER_READY_CHANNEL = 'measurement:worker-ready';
export const MEASUREMENT_BATCH_REQUEST_CHANNEL = 'measurement:batch-request';
export const MEASUREMENT_BATCH_RESPONSE_CHANNEL = 'measurement:batch-response';

export interface MeasurementBatchRequest {
  requestId: string;
  protocolVersion: typeof PROTOCOL_VERSION;
  inputs: NormalizedTextMeasureInput[];
  clusterRequests?: NormalizedClusterAdvanceRequest[];
}

export type MeasurementBatchResult = TextMeasureResult | { error: string };
export type MeasurementClusterAdvanceResult = { advances: number[] } | { error: string };

export interface MeasurementBatchResponse {
  requestId: string;
  protocolVersion: typeof PROTOCOL_VERSION;
  results: MeasurementBatchResult[];
  clusterResults?: MeasurementClusterAdvanceResult[];
}

export interface MeasurementWorkerReadyPayload {
  protocolVersion: typeof PROTOCOL_VERSION;
}

export interface MeasurementProtocolParser<T> {
  parse(payload: unknown): T;
  safeParse(
    payload: unknown,
  ): { readonly success: true; readonly data: T } | { readonly success: false; readonly error: Error };
}

export interface MeasurementWorkerBridge {
  setMeasureBatchHandler(
    handler: (request: MeasurementBatchRequest) => MeasurementBatchResponse | Promise<MeasurementBatchResponse>,
  ): void;
  notifyReady(): void;
}

function fail(path: string, message: string): never {
  throw new Error(`[MeasurementProtocol] Invalid ${path}: ${message}`);
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'expected object');
  return value;
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'expected string');
  return value;
}

function requireNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, 'expected non-empty string');
  return value;
}

function optionalString(value: unknown, path: string): string | undefined {
  if (value === undefined) return undefined;
  return requireString(value, path);
}

function requireFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'expected finite number');
  return value;
}

function optionalFiniteNumber(value: unknown, path: string): number | undefined {
  if (value === undefined) return undefined;
  return requireFiniteNumber(value, path);
}

function requireBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'expected boolean');
  return value;
}

function optionalBoolean(value: unknown, path: string): boolean | undefined {
  if (value === undefined) return undefined;
  return requireBoolean(value, path);
}

function requireProtocolVersion(value: unknown, path: string): typeof PROTOCOL_VERSION {
  if (value !== PROTOCOL_VERSION) fail(path, `expected literal ${PROTOCOL_VERSION}`);
  return PROTOCOL_VERSION;
}

function requireWrapMode(value: unknown, path: string): 'word' | 'char' | 'none' {
  if (value === 'word' || value === 'char' || value === 'none') return value;
  fail(path, "expected 'word' | 'char' | 'none'");
}

function requireSourceKind(value: unknown, path: string): 'generated' | 'imported' | 'ui-runtime' {
  if (value === 'generated' || value === 'imported' || value === 'ui-runtime') return value;
  fail(path, "expected 'generated' | 'imported' | 'ui-runtime'");
}

function parseStyle(value: unknown, path: string): NormalizedTextMeasureInput['style'] {
  const rec = requireRecord(value, path);
  const fontFamily = optionalString(rec.fontFamily, `${path}.fontFamily`);
  const letterSpacingPt = optionalFiniteNumber(rec.letterSpacingPt, `${path}.letterSpacingPt`);
  return {
    ...(fontFamily !== undefined ? { fontFamily } : {}),
    fontSizePt: requireFiniteNumber(rec.fontSizePt, `${path}.fontSizePt`),
    bold: requireBoolean(rec.bold, `${path}.bold`),
    italic: requireBoolean(rec.italic, `${path}.italic`),
    lineHeightMultiplier: requireFiniteNumber(rec.lineHeightMultiplier, `${path}.lineHeightMultiplier`),
    ...(letterSpacingPt !== undefined ? { letterSpacingPt } : {}),
  };
}

function parseParagraph(
  value: unknown,
  path: string,
): NormalizedTextMeasureInput['paragraphs'][number] {
  const rec = requireRecord(value, path);
  const indentInches = optionalFiniteNumber(rec.indentInches, `${path}.indentInches`);
  const spacingBeforePt = optionalFiniteNumber(rec.spacingBeforePt, `${path}.spacingBeforePt`);
  const spacingAfterPt = optionalFiniteNumber(rec.spacingAfterPt, `${path}.spacingAfterPt`);
  return {
    text: requireString(rec.text, `${path}.text`),
    ...(indentInches !== undefined ? { indentInches } : {}),
    ...(spacingBeforePt !== undefined ? { spacingBeforePt } : {}),
    ...(spacingAfterPt !== undefined ? { spacingAfterPt } : {}),
  };
}

function parsePadding(value: unknown, path: string): NormalizedTextMeasureInput['box']['padding'] {
  const rec = requireRecord(value, path);
  return {
    top: requireFiniteNumber(rec.top, `${path}.top`),
    right: requireFiniteNumber(rec.right, `${path}.right`),
    bottom: requireFiniteNumber(rec.bottom, `${path}.bottom`),
    left: requireFiniteNumber(rec.left, `${path}.left`),
  };
}

function parseNormalizedTextMeasureInput(value: unknown, path: string): NormalizedTextMeasureInput {
  const rec = requireRecord(value, path);
  if (!Array.isArray(rec.paragraphs) || rec.paragraphs.length < 1) {
    fail(`${path}.paragraphs`, 'expected non-empty array');
  }
  const paragraphs = rec.paragraphs.map((item, i) => parseParagraph(item, `${path}.paragraphs[${i}]`));
  const boxRec = requireRecord(rec.box, `${path}.box`);
  const heightInches = optionalFiniteNumber(boxRec.heightInches, `${path}.box.heightInches`);
  const usableHeightInches = optionalFiniteNumber(
    boxRec.usableHeightInches,
    `${path}.box.usableHeightInches`,
  );
  return {
    paragraphs,
    style: parseStyle(rec.style, `${path}.style`),
    box: {
      widthInches: requireFiniteNumber(boxRec.widthInches, `${path}.box.widthInches`),
      ...(heightInches !== undefined ? { heightInches } : {}),
      wrap: requireWrapMode(boxRec.wrap, `${path}.box.wrap`),
      padding: parsePadding(boxRec.padding, `${path}.box.padding`),
      usableWidthInches: requireFiniteNumber(boxRec.usableWidthInches, `${path}.box.usableWidthInches`),
      ...(usableHeightInches !== undefined ? { usableHeightInches } : {}),
    },
    sourceKind: requireSourceKind(rec.sourceKind, `${path}.sourceKind`),
  };
}

function parseNormalizedClusterAdvanceRequest(
  value: unknown,
  path: string,
): NormalizedClusterAdvanceRequest {
  const rec = requireRecord(value, path);
  if (!Array.isArray(rec.clusters)) fail(`${path}.clusters`, 'expected array');
  const clusters = rec.clusters.map((item, i) => requireString(item, `${path}.clusters[${i}]`));
  return {
    clusters,
    style: parseStyle(rec.style, `${path}.style`),
    sourceKind: requireSourceKind(rec.sourceKind, `${path}.sourceKind`),
  };
}

function parseTextMeasureLine(
  value: unknown,
  path: string,
): NonNullable<TextMeasureResult['lines']>[number] {
  const rec = requireRecord(value, path);
  const text = optionalString(rec.text, `${path}.text`);
  return {
    ...(text !== undefined ? { text } : {}),
    widthInches: requireFiniteNumber(rec.widthInches, `${path}.widthInches`),
  };
}

function parseBatchResult(value: unknown, path: string): MeasurementBatchResult {
  const rec = requireRecord(value, path);
  if (typeof rec.error === 'string' && rec.lineCount === undefined) {
    return { error: rec.error };
  }
  if (
    typeof rec.lineCount === 'number'
    && Number.isFinite(rec.lineCount)
    && typeof rec.contentHeightInches === 'number'
    && Number.isFinite(rec.contentHeightInches)
    && typeof rec.totalHeightInches === 'number'
    && Number.isFinite(rec.totalHeightInches)
    && typeof rec.maxLineWidthInches === 'number'
    && Number.isFinite(rec.maxLineWidthInches)
    && typeof rec.usedFallback === 'boolean'
    && Array.isArray(rec.warnings)
  ) {
    const warnings = rec.warnings.map((w, i) => requireString(w, `${path}.warnings[${i}]`));
    let lines: NonNullable<TextMeasureResult['lines']> | undefined;
    if (rec.lines !== undefined) {
      if (!Array.isArray(rec.lines)) fail(`${path}.lines`, 'expected array');
      lines = rec.lines.map((l, i) => parseTextMeasureLine(l, `${path}.lines[${i}]`));
    }
    const fitsWidth = optionalBoolean(rec.fitsWidth, `${path}.fitsWidth`);
    const fitsHeight = optionalBoolean(rec.fitsHeight, `${path}.fitsHeight`);
    return {
      lineCount: rec.lineCount,
      contentHeightInches: rec.contentHeightInches,
      totalHeightInches: rec.totalHeightInches,
      maxLineWidthInches: rec.maxLineWidthInches,
      ...(lines !== undefined ? { lines } : {}),
      usedFallback: rec.usedFallback,
      warnings,
      ...(fitsWidth !== undefined ? { fitsWidth } : {}),
      ...(fitsHeight !== undefined ? { fitsHeight } : {}),
    };
  }
  if (typeof rec.error === 'string') {
    return { error: rec.error };
  }
  fail(path, 'expected TextMeasureResult or { error: string }');
}

function parseClusterResult(value: unknown, path: string): MeasurementClusterAdvanceResult {
  const rec = requireRecord(value, path);
  if (Array.isArray(rec.advances)) {
    const advances = rec.advances.map((n, i) => requireFiniteNumber(n, `${path}.advances[${i}]`));
    return { advances };
  }
  if (typeof rec.error === 'string') {
    return { error: rec.error };
  }
  fail(path, 'expected { advances: number[] } or { error: string }');
}

function createParser<T>(parse: (payload: unknown) => T): MeasurementProtocolParser<T> {
  return {
    parse,
    safeParse(payload) {
      try {
        return { success: true, data: parse(payload) };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    },
  };
}

export function parseMeasurementBatchRequest(payload: unknown): MeasurementBatchRequest {
  const rec = requireRecord(payload, 'request');
  const requestId = requireNonEmptyString(rec.requestId, 'request.requestId');
  const protocolVersion = requireProtocolVersion(rec.protocolVersion, 'request.protocolVersion');
  if (!Array.isArray(rec.inputs)) fail('request.inputs', 'expected array');
  const inputs = rec.inputs.map((item, i) =>
    parseNormalizedTextMeasureInput(item, `request.inputs[${i}]`),
  );
  let clusterRequests: NormalizedClusterAdvanceRequest[] | undefined;
  if (rec.clusterRequests !== undefined) {
    if (!Array.isArray(rec.clusterRequests)) fail('request.clusterRequests', 'expected array');
    clusterRequests = rec.clusterRequests.map((item, i) =>
      parseNormalizedClusterAdvanceRequest(item, `request.clusterRequests[${i}]`),
    );
  }
  return {
    requestId,
    protocolVersion,
    inputs,
    ...(clusterRequests !== undefined ? { clusterRequests } : {}),
  };
}

export function parseMeasurementBatchResponse(payload: unknown): MeasurementBatchResponse {
  const rec = requireRecord(payload, 'response');
  const requestId = requireNonEmptyString(rec.requestId, 'response.requestId');
  const protocolVersion = requireProtocolVersion(rec.protocolVersion, 'response.protocolVersion');
  if (!Array.isArray(rec.results)) fail('response.results', 'expected array');
  const results = rec.results.map((item, i) => parseBatchResult(item, `response.results[${i}]`));
  let clusterResults: MeasurementClusterAdvanceResult[] | undefined;
  if (rec.clusterResults !== undefined) {
    if (!Array.isArray(rec.clusterResults)) fail('response.clusterResults', 'expected array');
    clusterResults = rec.clusterResults.map((item, i) =>
      parseClusterResult(item, `response.clusterResults[${i}]`),
    );
  }
  return {
    requestId,
    protocolVersion,
    results,
    ...(clusterResults !== undefined ? { clusterResults } : {}),
  };
}

export function parseMeasurementWorkerReadyPayload(payload: unknown): MeasurementWorkerReadyPayload {
  const rec = requireRecord(payload, 'readyPayload');
  return {
    protocolVersion: requireProtocolVersion(rec.protocolVersion, 'readyPayload.protocolVersion'),
  };
}

export const MeasurementBatchRequestSchema = createParser(parseMeasurementBatchRequest);
export const MeasurementBatchResponseSchema = createParser(parseMeasurementBatchResponse);
export const MeasurementWorkerReadyPayloadSchema = createParser(parseMeasurementWorkerReadyPayload);

function createRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `measurement-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function createMeasurementBatchRequest(
  inputs: readonly NormalizedTextMeasureInput[],
  requestId?: string,
): MeasurementBatchRequest;
export function createMeasurementBatchRequest(
  inputs: readonly NormalizedTextMeasureInput[],
  clusterRequests: readonly NormalizedClusterAdvanceRequest[],
  requestId?: string,
): MeasurementBatchRequest;
export function createMeasurementBatchRequest(
  inputs: readonly NormalizedTextMeasureInput[],
  clusterRequestsOrRequestId: readonly NormalizedClusterAdvanceRequest[] | string = [],
  requestId: string = createRequestId(),
): MeasurementBatchRequest {
  const clusterRequests = typeof clusterRequestsOrRequestId === 'string'
    ? []
    : clusterRequestsOrRequestId;
  const resolvedRequestId = typeof clusterRequestsOrRequestId === 'string'
    ? clusterRequestsOrRequestId
    : requestId;

  return {
    requestId: resolvedRequestId,
    protocolVersion: PROTOCOL_VERSION,
    inputs: [...inputs],
    ...(clusterRequests.length > 0
      ? {
          clusterRequests: clusterRequests.map((request) => ({
            clusters: [...request.clusters],
            style: { ...request.style },
            sourceKind: request.sourceKind,
          })),
        }
      : {}),
  };
}

export function createMeasurementBatchResponse(
  requestId: string,
  results: readonly MeasurementBatchResult[],
  clusterResults: readonly MeasurementClusterAdvanceResult[] = [],
): MeasurementBatchResponse {
  return {
    requestId,
    protocolVersion: PROTOCOL_VERSION,
    results: [...results],
    ...(clusterResults.length > 0 ? { clusterResults: [...clusterResults] } : {}),
  };
}

export function createMeasurementWorkerReadyPayload(): MeasurementWorkerReadyPayload {
  return {
    protocolVersion: PROTOCOL_VERSION,
  };
}

export function isMeasurementBatchError(
  result: MeasurementBatchResult | MeasurementClusterAdvanceResult,
): result is { error: string } {
  return 'error' in result;
}

export type {
  NormalizedClusterAdvanceRequest,
  NormalizedTextMeasureInput,
  TextMeasureResult,
};
