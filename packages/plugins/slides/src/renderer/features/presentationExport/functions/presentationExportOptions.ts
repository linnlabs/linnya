import type { ExportArtifactTargetRequest } from '@plugin/renderer/exportArtifact';
import type {
  PresentationExportChartMode,
  PresentationExportImageWidth,
  PresentationExportRequest,
} from '@plugin/slides/shared/presentationExport';
import {
  PRESENTATION_EXPORT_ARTIFACTS,
  buildPresentationExportFileName,
} from '@plugin/slides/shared/presentationExport';
import { SLIDES_PLUGIN_ID } from '@plugin/slides/shared/pluginMeta';
import type {
  PresentationExportMenuOption,
  PresentationExportMenuValue,
  PresentationExportUiFormat,
} from '../definitions/presentationExportUi';
import type {
  PresentationExportMessageKey,
  PresentationExportMessageResolver,
} from '../definitions/presentationExportMessages';

export function buildPresentationExportMenuOptions(
  message: PresentationExportMessageResolver,
): readonly PresentationExportMenuOption[] {
  return [
    { value: 'export-pptx', text: message('slides.export.pptx.title') },
    { value: 'export-images', text: message('slides.export.images.title') },
  ];
}

const FORMAT_DIALOG_KEYS = {
  pptx: { title: 'slides.export.pptx.title', filterName: 'slides.export.pptx.filterName' },
  images: { title: 'slides.export.images.title', filterName: 'slides.export.images.filterName' },
} as const satisfies Record<PresentationExportUiFormat, Record<string, PresentationExportMessageKey>>;

export function resolvePresentationExportMenuFormat(
  value: string | number | boolean,
): PresentationExportUiFormat | null {
  if (value === 'export-pptx') return 'pptx';
  if (value === 'export-images') return 'images';
  return null;
}

export function buildPresentationExportTargetRequest(input: {
  readonly title: string;
  readonly format: PresentationExportUiFormat;
  readonly message: PresentationExportMessageResolver;
}): ExportArtifactTargetRequest {
  const artifact = PRESENTATION_EXPORT_ARTIFACTS[input.format];
  const keys = FORMAT_DIALOG_KEYS[input.format];
  return {
    pluginId: SLIDES_PLUGIN_ID,
    suggestedFileName: buildPresentationExportFileName(input.title, input.format),
    extension: artifact.extension,
    mediaType: artifact.mediaType,
    // 系统保存对话框的文字由这里给出，按打开对话框时的界面语言取。
    labels: {
      title: input.message(keys.title),
      buttonLabel: input.message('slides.export.confirm'),
      filterName: input.message(keys.filterName),
    },
  };
}

export function buildPresentationExportRequest(input: {
  readonly nodeId: string;
  readonly targetToken: string;
  readonly exportId: string;
  readonly format: PresentationExportUiFormat;
  readonly chartMode: PresentationExportChartMode;
  readonly imageWidthPx: PresentationExportImageWidth;
}): PresentationExportRequest {
  const base = { nodeId: input.nodeId, targetToken: input.targetToken };
  if (input.format === 'pptx') {
    return { ...base, format: 'pptx', chartMode: input.chartMode };
  }
  return {
    ...base,
    format: 'images',
    widthPx: input.imageWidthPx,
    exportId: input.exportId,
  };
}

export function resolvePresentationImageExportProgressPercent(input: {
  readonly completedPages: number;
  readonly totalPages: number;
}): number {
  if (input.totalPages === 0) return 0;
  return Math.round(input.completedPages / input.totalPages * 100);
}

export function resolvePresentationExportPixelSize(input: {
  readonly widthPx: PresentationExportImageWidth;
  readonly slideWidth: number;
  readonly slideHeight: number;
}): { readonly width: number; readonly height: number } {
  return {
    width: input.widthPx,
    height: Math.round(input.widthPx * input.slideHeight / input.slideWidth),
  };
}

export type { PresentationExportMenuValue };
