import type { IconLibraryMediaType } from '@app/schemas/icon-library';
import type { IconLibraryFailure } from './iconLibrary';

/** 预览的一张源文件；`reference` 原样回到结果，命令出错时指认是哪一个文件。 */
export interface IconPreviewFile {
  readonly reference: string;
  readonly bytes: Uint8Array;
}

/** 已按导入规则校验、处理过的一张图标，供渲染器按尺寸摆放。 */
export interface IconPreviewSource {
  readonly reference: string;
  readonly mediaType: IconLibraryMediaType;
  readonly tintable: boolean;
  readonly content: Uint8Array;
}

export interface IconPreviewItem {
  readonly reference: string;
  readonly mediaType: IconLibraryMediaType;
  readonly tintable: boolean;
}

export type IconPreviewResult =
  | {
      readonly status: 'ok';
      readonly png: Uint8Array;
      readonly items: readonly IconPreviewItem[];
    }
  | {
      readonly status: 'failed';
      readonly reference: string;
      readonly failure: IconLibraryFailure;
    };

/** 渲染一张对照图：每行一个图标，浅/深底各四个尺寸；具体布局归 infrastructure。 */
export interface IconPreviewRendererPort {
  render(sources: readonly IconPreviewSource[]): Promise<Uint8Array>;
}
