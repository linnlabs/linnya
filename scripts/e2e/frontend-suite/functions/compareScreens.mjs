import sharp from 'sharp';

// 统一按 sRGB RGBA 解码。比较最终像素，不让 PNG 压缩和元数据影响结果。
const decode = path => sharp(path).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const dimensions = ({ width, height }) => `${width}x${height}`;

export async function compareScreens(expected, actual, diff, maxPixels) {
  const [before, after] = await Promise.all([decode(expected), decode(actual)]);
  const size = dimensions(after.info);
  const expectedSize = dimensions(before.info);
  if (size !== expectedSize) return { status: 'size', expectedSize, size };

  let changedPixels = 0;
  const pixels = Buffer.from(after.data);
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (after.data.readUInt32LE(offset) === before.data.readUInt32LE(offset)) continue;
    changedPixels++;
    pixels.writeUInt32BE(0xff0066ff, offset);
  }
  const stats = { changedPixels, maxPixels, size };
  if (changedPixels <= maxPixels) return { ...stats, status: 'matched' };

  // 仅给需要复核的画面生成标记图，保留原图和基线供并排查看。
  await sharp(pixels, { raw: after.info }).png().toFile(diff);
  return { ...stats, status: 'different', diff };
}
