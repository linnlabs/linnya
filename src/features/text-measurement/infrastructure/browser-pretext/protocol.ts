import { z } from 'zod';
import type {
  NormalizedClusterAdvanceRequest,
  NormalizedTextMeasureInput,
  TextMeasureResult,
} from '../../index.js';

export const PROTOCOL_VERSION = 1 as const;

export const MEASUREMENT_WORKER_READY_CHANNEL = 'measurement:worker-ready';
export const MEASUREMENT_BATCH_REQUEST_CHANNEL = 'measurement:batch-request';
export const MEASUREMENT_BATCH_RESPONSE_CHANNEL = 'measurement:batch-response';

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

// 结构化克隆会保留显式 undefined，协议投影仍将未提供的可选字段省略。
function omitUndefinedFields<T extends object>(value: T): T {
  for (const key in value) {
    if (value[key] === undefined) delete value[key];
  }
  return value;
}

const finite = z.number().finite();
const optionalNumber = finite.optional();
const version = z.literal(PROTOCOL_VERSION);
const requestId = z.string().min(1);
const sourceKind = z.enum(['generated', 'imported', 'ui-runtime']);

const style = z.object({
  fontFamily: z.string().optional(),
  fontSizePt: finite,
  bold: z.boolean(),
  italic: z.boolean(),
  lineHeightMultiplier: finite,
  letterSpacingPt: optionalNumber,
}).transform(omitUndefinedFields);

const paragraph = z.object({
  text: z.string(),
  indentInches: optionalNumber,
  spacingBeforePt: optionalNumber,
  spacingAfterPt: optionalNumber,
}).transform(omitUndefinedFields);

const box = z.object({
  widthInches: finite,
  heightInches: optionalNumber,
  wrap: z.enum(['word', 'char', 'none']),
  padding: z.object({ top: finite, right: finite, bottom: finite, left: finite }),
  usableWidthInches: finite,
  usableHeightInches: optionalNumber,
}).transform(omitUndefinedFields);

const textInput = z.object({ paragraphs: z.array(paragraph).min(1), style, box, sourceKind });
const clusterRequest = z.object({
  clusters: z.array(z.string()).transform((clusters): readonly string[] => clusters),
  style,
  sourceKind,
});

export const MeasurementBatchRequestSchema = z.object({
  requestId,
  protocolVersion: version,
  inputs: z.array(textInput),
  clusterRequests: z.array(clusterRequest).optional(),
}).transform(omitUndefinedFields);

const textResultHeader = z.object({
  lineCount: finite,
  contentHeightInches: finite,
  totalHeightInches: finite,
  maxLineWidthInches: finite,
  usedFallback: z.boolean(),
  warnings: z.custom<unknown[]>(Array.isArray),
});
const textResult = textResultHeader.extend({
  warnings: z.array(z.string()),
  lines: z.array(z.object({ text: z.string().optional(), widthInches: finite }).transform(omitUndefinedFields)).optional(),
  fitsWidth: z.boolean().optional(),
  fitsHeight: z.boolean().optional(),
}).transform(omitUndefinedFields);

const errorResult = z.object({ error: z.string() });
// 保持 Worker 的判定优先级：已有结果头或 advances 数组时，内容损坏不能降级为单项 error。
const textError = errorResult.loose()
  .refine(value => !textResultHeader.safeParse(value).success)
  .transform(({ error }) => ({ error }));
const clusterError = errorResult.loose()
  .refine(value => !Array.isArray(value.advances))
  .transform(({ error }) => ({ error }));
const batchResult = z.union([textResult, textError]);
const clusterResult = z.union([z.object({ advances: z.array(finite) }), clusterError]);

export const MeasurementBatchResponseSchema = z.object({
  requestId,
  protocolVersion: version,
  results: z.array(batchResult),
  clusterResults: z.array(clusterResult).optional(),
}).transform(omitUndefinedFields);

export const MeasurementWorkerReadyPayloadSchema = z.object({ protocolVersion: version });

export type MeasurementBatchRequest = z.infer<typeof MeasurementBatchRequestSchema>;
export type MeasurementBatchResponse = z.infer<typeof MeasurementBatchResponseSchema>;
export type MeasurementBatchResult = z.infer<typeof batchResult>;
export type MeasurementClusterAdvanceResult = z.infer<typeof clusterResult>;
export type MeasurementWorkerReadyPayload = z.infer<typeof MeasurementWorkerReadyPayloadSchema>;

export function parseMeasurementBatchRequest(payload: unknown): MeasurementBatchRequest {
  return MeasurementBatchRequestSchema.parse(payload);
}

export function parseMeasurementBatchResponse(payload: unknown): MeasurementBatchResponse {
  return MeasurementBatchResponseSchema.parse(payload);
}

export function parseMeasurementWorkerReadyPayload(payload: unknown): MeasurementWorkerReadyPayload {
  return MeasurementWorkerReadyPayloadSchema.parse(payload);
}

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
