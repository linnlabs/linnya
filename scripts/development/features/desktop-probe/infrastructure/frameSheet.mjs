import { writeArtifact } from './instanceStore.mjs';

export async function frameSheet(root, frames) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const width = Math.max(...frames.map(frame => frame.width));
  const height = Math.max(...frames.map(frame => frame.height));
  const columns = Math.min(frames.length, 4);
  const rows = Math.ceil(frames.length / columns);
  const scale = Math.min(1, 2048 / (width * columns), 2048 / (height * rows));
  const cellWidth = Math.ceil(width * scale) + 12;
  const cellHeight = Math.ceil(height * scale) + 28;
  const canvas = createCanvas(cellWidth * columns, cellHeight * rows);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111827';
  ctx.font = '14px sans-serif';
  for (const [index, frame] of frames.entries()) {
    const x = (index % columns) * cellWidth + 6;
    const y = Math.floor(index / columns) * cellHeight + 4;
    const image = await loadImage(frame.buffer);
    const { x: sx, y: sy } = frame.clip ?? { x: 0, y: 0 };
    ctx.drawImage(
      image,
      sx,
      sy,
      frame.width,
      frame.height,
      x,
      y,
      frame.width * scale,
      frame.height * scale
    );
    ctx.fillText(frame.label ?? `${frame.t} ms`, x, y + cellHeight - 11, cellWidth - 12);
  }
  return {
    ...writeArtifact(root, 'frames', 'png', canvas.toBuffer('image/png')),
    width: canvas.width,
    height: canvas.height,
  };
}
