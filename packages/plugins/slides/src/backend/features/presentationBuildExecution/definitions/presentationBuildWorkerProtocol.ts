import type { ShapeTextAutofitLayouts } from '../../../engine/text/shapeTextAutofitPptx';
import type { TypecheckResult } from '../../../sandbox/codegenTypecheck';
import type { FlowMeasurements } from '../../../codegen/definitions/flowMeasurements';
import type { SandboxJsonObject } from '@plugin/backend/sandboxRuntime';
import type { MathFormulaErrorCode } from '@plugin/slides/shared';
import type { PresentationComposeCompilationResult } from './presentationBuildExecution';

export const PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION = 7 as const;
export const PRESENTATION_BUILD_SOURCE_MAX_BYTES = 256 * 1024;
export const PRESENTATION_BUILD_COMPOSE_PAYLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const PRESENTATION_BUILD_MATERIALIZATION_JSON_MAX_BYTES = 64 * 1024 * 1024;
export const PRESENTATION_BUILD_MATERIALIZATION_BINARY_MAX_BYTES = 64 * 1024 * 1024;
/**
 * 一份稿里去重后的图片原始字节上限。同一张图被多个元素引用只算一次。
 * base64 后约 53 MiB，连同版面 JSON 仍在 64 MiB 的传输上限内，生成的 PPTX 也留在 64 MiB 结果上限内；
 * 超过时按作者可修的素材问题报告（缩图或少用几张不同的图），不能报成内部合同故障。
 */
export const PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES = 40 * 1024 * 1024;
export const PRESENTATION_BUILD_MATERIALIZATION_RESULT_MAX_BYTES = 64 * 1024 * 1024;
export const PRESENTATION_BUILD_MATERIALIZATION_SVG_MAX_COUNT = 512;
export const PRESENTATION_BUILD_MATERIALIZATION_SLIDE_MAX_COUNT = 512;
export const PRESENTATION_BUILD_MATERIALIZATION_ELEMENT_MAX_COUNT = 20_000;
export const PRESENTATION_BUILD_DIAGNOSTIC_MAX_COUNT = 50;
export const PRESENTATION_BUILD_RESULT_MESSAGE_MAX_CHARS = 32 * 1024;
export const PRESENTATION_BUILD_DIAGNOSTIC_MESSAGE_MAX_CHARS = 8 * 1024;
export const PRESENTATION_BUILD_DIAGNOSTIC_SNIPPET_MAX_CHARS = 512;

export interface PresentationBuildWorkerReadyMessage {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'ready';
}

export interface PresentationBuildWorkerTypecheckRequest {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'typecheck';
  readonly requestId: string;
  readonly source: string;
}

export interface PresentationBuildWorkerCompileComposeRequest {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'compile_compose';
  readonly requestId: string;
  readonly payload: SandboxJsonObject;
  readonly measurements?: FlowMeasurements;
}

export interface PresentationBuildWorkerMaterializedSvgFallback {
  readonly assetId: string;
  readonly contentHash: string;
  readonly pngBytes: ArrayBuffer;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface PresentationBuildWorkerMaterializeRequest {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'materialize';
  readonly requestId: string;
  /** 图片 data URI 已换成 `materialized_image` 索引；字节只在 `images` 里出现一次。 */
  readonly deckSpec: SandboxJsonObject;
  /** 去重后的图片 data URI 表，按 deckSpec 里的索引引用。 */
  readonly images: readonly string[];
  readonly shapeTextAutofit: ShapeTextAutofitLayouts;
  readonly svgAssets: readonly SandboxJsonObject[];
  readonly svgFallbacks: readonly PresentationBuildWorkerMaterializedSvgFallback[];
}

export interface PresentationBuildWorkerTypecheckResultMessage {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'typecheck_result';
  readonly requestId: string;
  readonly result: TypecheckResult;
}

export interface PresentationBuildWorkerCompileComposeResultMessage {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'compile_compose_result';
  readonly requestId: string;
  readonly result: PresentationComposeCompilationResult;
}

export interface PresentationBuildWorkerMaterializeResultMessage {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'materialize_result';
  readonly requestId: string;
  readonly buffer: ArrayBuffer;
}

interface PresentationBuildWorkerFailureMessageBase {
  readonly protocolVersion: typeof PRESENTATION_BUILD_WORKER_PROTOCOL_VERSION;
  readonly type: 'failure';
  readonly requestId: string;
  readonly message: string;
}

export interface PresentationBuildWorkerExecutionFailureMessage
  extends PresentationBuildWorkerFailureMessageBase {
  readonly failure: { readonly kind: 'execution' };
}

export interface PresentationBuildWorkerFormulaFailureMessage
  extends PresentationBuildWorkerFailureMessageBase {
  readonly failure: {
    readonly kind: 'formula';
    readonly code: MathFormulaErrorCode;
  };
}

export type PresentationBuildWorkerFailureMessage =
  | PresentationBuildWorkerExecutionFailureMessage
  | PresentationBuildWorkerFormulaFailureMessage;

export type PresentationBuildWorkerRequest =
  | PresentationBuildWorkerTypecheckRequest
  | PresentationBuildWorkerCompileComposeRequest
  | PresentationBuildWorkerMaterializeRequest;

export type PresentationBuildWorkerResponse =
  | PresentationBuildWorkerReadyMessage
  | PresentationBuildWorkerTypecheckResultMessage
  | PresentationBuildWorkerCompileComposeResultMessage
  | PresentationBuildWorkerMaterializeResultMessage
  | PresentationBuildWorkerFailureMessage;
