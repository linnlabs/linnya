import { MarkdownImageFilesSchema, type MarkdownImageFiles } from '@app/schemas'

/** App Server 按图片地址给出本机文件路径；只覆盖界面本来就能显示的图片。 */
export async function requestImageFiles(sources: readonly string[]): Promise<MarkdownImageFiles['files']> {
  const resolve = window.electronAPI?.['markdown-images:resolve-files']
  if (typeof resolve !== 'function') throw new Error('Markdown image file API unavailable')
  return MarkdownImageFilesSchema.parse(await resolve({ sources: [...sources] })).files
}
