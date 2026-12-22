import type { IconLibraryItem } from '@app/schemas/icon-library';
import { AGENT_ICON_GROUPS } from '@app/schemas/agent-icons';
import type { IconLibraryFailure } from 'src/domains/icon-library';

function formatByteLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Number((bytes / (1024 * 1024)).toFixed(2))} MB`;
  if (bytes >= 1024) return `${Number((bytes / 1024).toFixed(1))} KB`;
  return `${bytes} B`;
}

function formatPixelLimit(pixels: number): string {
  return pixels >= 10_000 && pixels % 10_000 === 0 ? `${pixels / 10_000} 万像素` : `${pixels} 像素`;
}

export function formatIconLine(item: IconLibraryItem): string {
  return `${item.id} ${item.name} ${item.tintable ? '单色' : '原色'}\n`;
}

export function formatIconList(items: readonly IconLibraryItem[], json: boolean): string {
  if (json) return `${JSON.stringify(items)}\n`;
  if (items.length === 0) return '还没有图标。\n';
  return items.map(formatIconLine).join('');
}

export function formatBuiltinIconList(json: boolean): string {
  if (json) return `${JSON.stringify(AGENT_ICON_GROUPS)}\n`;
  return `${AGENT_ICON_GROUPS.map(group => [
    `${group.id} ${group.title}`,
    ...group.icons.map(icon => `  ${icon.id} ${icon.title}`),
  ].join('\n')).join('\n')}\n`;
}

export function formatIconFailure(failure: IconLibraryFailure): string {
  switch (failure.code) {
    case 'unsupported_format':
      return 'unsupported_format 不支持的文件格式，只接受 SVG、PNG、JPEG 或 WebP\n';
    case 'too_large':
      return `too_large 文件超过上限 ${formatByteLimit(failure.limitBytes)}\n`;
    case 'too_many_pixels':
      return `too_many_pixels 图片超过像素上限 ${formatPixelLimit(failure.limitPixels)}\n`;
    case 'unreadable':
      return 'unreadable 图片内容读不出来或没有可见图形\n';
    case 'not_found':
      return 'not_found 找不到这个图标编号\n';
  }
}

export function formatIconPreview(input: {
  readonly items: readonly { readonly reference: string; readonly tintable: boolean }[];
  readonly locator: string;
}): string {
  return [
    ...input.items.map(item => `${item.reference} ${item.tintable ? '单色' : '原色'}`),
    `${input.locator}（用 read_file 看这张图）`,
  ].join('\n') + '\n';
}
