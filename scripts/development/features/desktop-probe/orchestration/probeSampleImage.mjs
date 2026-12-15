// 通过探针剪贴板走真实粘贴链，文档和对话各自将合成图片存入自己的受管目录。
export async function pasteSampleImage() {
  if (!window.__linnyaProbeClipboardReady) throw new Error('合成图片需要探针剪贴板');
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 216;
  const context = canvas.getContext('2d');
  for (const [color, y] of [['#deefd9', 0], ['#72b8ba', 72], ['#33638a', 144]]) {
    context.fillStyle = color;
    context.fillRect(0, y, 480, 72);
  }
  const image = await new Promise(resolve => canvas.toBlob(resolve));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
  document.execCommand('paste');
}
