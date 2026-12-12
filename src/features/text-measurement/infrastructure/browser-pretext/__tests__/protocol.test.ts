import { describe, expect, it } from 'vitest';
import {
  MeasurementBatchRequestSchema,
  MeasurementBatchResponseSchema,
  MeasurementWorkerReadyPayloadSchema,
  PROTOCOL_VERSION,
  createMeasurementBatchRequest,
  createMeasurementBatchResponse,
  createMeasurementWorkerReadyPayload,
  parseMeasurementBatchRequest,
  parseMeasurementBatchResponse,
  parseMeasurementWorkerReadyPayload,
  type NormalizedClusterAdvanceRequest,
  type NormalizedTextMeasureInput,
  type TextMeasureResult,
} from '../protocol.js';

const validInput: NormalizedTextMeasureInput = {
  paragraphs: [{ text: 'Hello world', indentInches: 0.2, spacingBeforePt: 4, spacingAfterPt: 2 }],
  style: {
    fontFamily: 'PingFang SC',
    fontSizePt: 14,
    bold: true,
    italic: false,
    lineHeightMultiplier: 1.2,
    letterSpacingPt: 0.5,
  },
  box: {
    widthInches: 6,
    heightInches: 2,
    wrap: 'word',
    padding: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 },
    usableWidthInches: 5.8,
    usableHeightInches: 1.8,
  },
  sourceKind: 'generated',
};

const validClusterRequest: NormalizedClusterAdvanceRequest = {
  clusters: ['A', '中', '🙂'],
  style: {
    fontSizePt: 12,
    bold: false,
    italic: true,
    lineHeightMultiplier: 1.1,
  },
  sourceKind: 'imported',
};

const validResult: TextMeasureResult = {
  lineCount: 2,
  contentHeightInches: 0.5,
  totalHeightInches: 0.7,
  maxLineWidthInches: 4.2,
  lines: [{ text: 'Hello', widthInches: 2.1 }, { widthInches: 4.2 }],
  usedFallback: false,
  warnings: ['warn-1'],
  fitsWidth: true,
  fitsHeight: true,
};

describe('browser-pretext measurement protocol validation', () => {
  it('parses valid batch requests, responses, and ready payloads while stripping unknown keys', () => {
    const req = createMeasurementBatchRequest([validInput], [validClusterRequest], 'req-1');
    expect(parseMeasurementBatchRequest({ ...req, extraField: 'ignored' })).toEqual(req);
    expect(MeasurementBatchRequestSchema.parse(req)).toEqual(req);
    expect(MeasurementBatchRequestSchema.safeParse(req)).toEqual({ success: true, data: req });

    const res = createMeasurementBatchResponse(
      'req-1',
      [validResult, { error: 'boom' }],
      [{ advances: [0.1, 0.2] }, { error: 'cluster-fail' }],
    );
    expect(parseMeasurementBatchResponse({ ...res, extra: 123 })).toEqual(res);
    expect(MeasurementBatchResponseSchema.parse(res)).toEqual(res);

    const ready = createMeasurementWorkerReadyPayload();
    expect(parseMeasurementWorkerReadyPayload({ ...ready, extra: true })).toEqual({
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(MeasurementWorkerReadyPayloadSchema.parse(ready)).toEqual(ready);
  });

  it('rejects malformed requests across every protocol boundary check', () => {
    const base = createMeasurementBatchRequest([validInput], 'req-1');
    const invalidRequests: unknown[] = [
      null,
      'string',
      { ...base, requestId: '' },
      { ...base, protocolVersion: 2 },
      { ...base, inputs: 'not-array' },
      { ...base, inputs: [{ ...validInput, paragraphs: [] }] },
      { ...base, inputs: [{ ...validInput, paragraphs: [{ text: 123 }] }] },
      { ...base, inputs: [{ ...validInput, style: { ...validInput.style, fontSizePt: Number.NaN } }] },
      { ...base, inputs: [{ ...validInput, style: { ...validInput.style, bold: 'yes' } }] },
      { ...base, inputs: [{ ...validInput, box: { ...validInput.box, wrap: 'invalid' } }] },
      { ...base, inputs: [{ ...validInput, box: { ...validInput.box, widthInches: Number.POSITIVE_INFINITY } }] },
      { ...base, inputs: [{ ...validInput, sourceKind: 'unknown' }] },
      { ...base, clusterRequests: [{ ...validClusterRequest, clusters: [42] }] },
    ];

    for (const candidate of invalidRequests) {
      expect(() => parseMeasurementBatchRequest(candidate)).toThrow();
      expect(MeasurementBatchRequestSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it('rejects malformed responses and ready payloads', () => {
    const base = createMeasurementBatchResponse('req-1', [validResult]);
    const invalidResponses: unknown[] = [
      undefined,
      { ...base, requestId: '' },
      { ...base, protocolVersion: 0 },
      { ...base, results: [{ bogus: true }] },
      { ...base, results: [{ ...validResult, lineCount: Number.NaN }] },
      { ...base, results: [{ ...validResult, warnings: [123] }] },
      { ...base, clusterResults: [{ advances: ['not-number'] }] },
      { ...base, clusterResults: [{ advances: [Number.NaN] }] },
      { ...base, clusterResults: [{}] },
      { ...base, results: [{ ...validResult, warnings: [123], error: '有结果头仍应拒绝损坏正文' }] },
      { ...base, clusterResults: [{ advances: [Number.NaN], error: '有数组仍应校验数值' }] },
    ];

    for (const candidate of invalidResponses) {
      expect(() => parseMeasurementBatchResponse(candidate)).toThrow();
      expect(MeasurementBatchResponseSchema.safeParse(candidate).success).toBe(false);
    }

    expect(() => parseMeasurementWorkerReadyPayload({ protocolVersion: 99 })).toThrow();
    expect(() => parseMeasurementWorkerReadyPayload(null)).toThrow();
  });

  it('preserves per-item errors and omits absent optional fields after structured clone', () => {
    const request = createMeasurementBatchRequest([{
      ...validInput,
      style: { ...validInput.style, fontFamily: undefined },
    }], 'req-undefined');
    const parsed = parseMeasurementBatchRequest({ ...request, clusterRequests: undefined });
    expect(parsed).not.toHaveProperty('clusterRequests');
    expect(parsed.inputs[0]?.style).not.toHaveProperty('fontFamily');

    const response = createMeasurementBatchResponse('req-undefined', [
      { ...validResult, lines: undefined },
      { error: '' },
    ]);
    expect(parseMeasurementBatchResponse(response).results).toStrictEqual([
      {
        lineCount: 2, contentHeightInches: 0.5, totalHeightInches: 0.7, maxLineWidthInches: 4.2,
        usedFallback: false, warnings: ['warn-1'], fitsWidth: true, fitsHeight: true,
      },
      { error: '' },
    ]);
  });
});
