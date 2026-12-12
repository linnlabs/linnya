export function readPixel(
  bytes: Buffer,
  channels: number,
  width: number,
  x: number,
  y: number,
): readonly [number, number, number] {
  const index = (Math.round(y) * width + Math.round(x)) * channels;
  return [bytes[index] ?? 0, bytes[index + 1] ?? 0, bytes[index + 2] ?? 0];
}
