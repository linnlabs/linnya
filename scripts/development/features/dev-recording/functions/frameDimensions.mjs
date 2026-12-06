// Chromium 输出的 JPEG 自带 SOF 段。只读帧头即可得到缩放后的实际像素，无需再解码整张图。
export function jpegDimensions(image) {
  for (let offset = 2; offset + 8 < image.length && image[offset] === 0xff; ) {
    const marker = image[offset + 1];
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      return { width: image.readUInt16BE(offset + 7), height: image.readUInt16BE(offset + 5) };
    }
    const size = image.readUInt16BE(offset + 2);
    if (size < 2 || marker === 0xda) break;
    offset += 2 + size;
  }
  throw new Error('采集帧缺少 JPEG 尺寸');
}
