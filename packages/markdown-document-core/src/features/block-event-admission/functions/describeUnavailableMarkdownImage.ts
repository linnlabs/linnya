/** 百分号编码只是地址写法，给人看的文件名要还原；编码残缺时原样显示。 */
function decodeLocation(location: string): string {
  try {
    return decodeURIComponent(location);
  } catch {
    return location;
  }
}

function fileName(src: string): string {
  const [location = ''] = src.split(/[?#;]/u, 1);
  const decoded = decodeLocation(location);
  return decoded.slice(decoded.lastIndexOf('/') + 1);
}

/**
 * 一张不能当图片显示或保存的图留下什么：网络图片是可点开的链接，其他来源只有文字；
 * 没有说明时分别用网址和文件名。对话显示、复制与另存共用，避免同一张图三处写法不同。
 */
export function describeUnavailableMarkdownImage(image: {
  readonly src: string;
  readonly caption: string;
}): { readonly text: string; readonly href: string | null } {
  const isRemote = /^https?:\/\//iu.test(image.src) && URL.canParse(image.src);
  return isRemote
    ? { text: image.caption || image.src, href: image.src }
    : { text: image.caption || fileName(image.src), href: null };
}
