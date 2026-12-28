import type { SvgDocumentDimensions } from '../definitions/svgInspection';

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function looksLikeSvgDocument(text: string): boolean {
  let rest = text.replace(/^\uFEFF/u, '').trimStart();
  for (;;) {
    if (rest.startsWith('<?')) {
      const end = rest.indexOf('?>');
      if (end === -1) return false;
      rest = rest.slice(end + 2).trimStart();
      continue;
    }
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      if (end === -1) return false;
      rest = rest.slice(end + 3).trimStart();
      continue;
    }
    if (/^<!DOCTYPE\b/iu.test(rest)) {
      const end = rest.indexOf('>');
      if (end === -1) return false;
      rest = rest.slice(end + 1).trimStart();
      continue;
    }
    break;
  }
  return /^<svg(?:\s|\/?>|$)/iu.test(rest);
}

/** SVG 按内容识别：必须是合法 UTF-8，根节点（跳过声明、注释和 DOCTYPE）为 `<svg>`。 */
function isSvgDocumentBytes(bytes: Uint8Array): boolean {
  const text = decodeUtf8(bytes);
  return text !== null && looksLikeSvgDocument(text);
}

/**
 * 读出 SVG 的显示宽高。解析交给 sharp；
 * 不是 SVG 或 sharp 解析不了返回 null，调用方据此当成不能显示的图片。
 */
export async function inspectSvgDocument(bytes: Uint8Array): Promise<SvgDocumentDimensions | null> {
  if (!isSvgDocumentBytes(bytes)) return null;
  try {
    // 文件链接随 App Server 启动注册，只有检查实际 SVG 时才需要加载图像库。
    const { default: sharp } = await import('sharp');
    const metadata = await sharp(Buffer.from(bytes), { failOn: 'error' }).metadata();
    if (metadata.format !== 'svg' || !metadata.width || !metadata.height) return null;
    const width = Math.round(metadata.width);
    const height = Math.round(metadata.height);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}
