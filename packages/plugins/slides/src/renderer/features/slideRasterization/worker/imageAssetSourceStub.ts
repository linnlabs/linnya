export function canLoadRendererLocalImageAsDataUrl(): boolean {
  return false;
}

export function canStatRendererLocalImage(): boolean {
  return false;
}

export async function loadRendererLocalImageAsDataUrl(): Promise<{
  readonly success: false;
  readonly error: string;
}> {
  return {
    success: false,
    error: 'Local image loading is unavailable inside the Slides raster worker',
  };
}

export async function statRendererLocalImage(): Promise<{
  readonly success: false;
  readonly error: string;
}> {
  return {
    success: false,
    error: 'Local image stat is unavailable inside the Slides raster worker',
  };
}

/** 离屏进程只接收后端物化的原图，不装配桌面文档读取端口。 */
export async function acquireDocumentPreviewImage(): Promise<never> {
  throw new Error('Managed images must be materialized before entering the raster worker');
}
