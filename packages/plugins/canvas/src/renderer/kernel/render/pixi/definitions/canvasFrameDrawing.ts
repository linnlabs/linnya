import type { CanvasKernelIntent } from '../../../definitions/canvasKernel';
import type { CanvasKernelText } from '../../../definitions/canvasKernelText';
import type { CanvasBufferWidth } from '../CanvasBackingSize';
import type { CanvasIdentityAtlas } from '../CanvasIdentityAtlas';

export interface CanvasFrameDrawingOptions {
  readonly readIdentities: () => Pick<CanvasIdentityAtlas, 'needsPreparation' | 'flush'>;
  readonly readCaptureFrame: () => CanvasCaptureFrame;
  readonly buffer: CanvasBufferWidth;
  readonly restored: () => void;
  readonly software: boolean;
  readonly text: Pick<CanvasKernelText, 'restoring' | 'titlesLimited' | 'software'>;
  readonly notify?: (intent: CanvasKernelIntent) => void;
}
export interface CanvasCaptureFrame {
  readonly width: number;
  readonly height: number;
  readonly background: number;
}
