import { jpegDimensions } from '../functions/frameDimensions.mjs';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Chromium 已经压缩了画面；只在开发工具进程解开传输用的 base64，保留源图像字节。
// 先确认收到帧。磁盘跟不上时显式记下丢帧，不能以暂停确认来掩盖拥塞。
const maxPendingFrames = 4;

export async function capturePageFrames(cdp, directory, options, session) {
  const requestedAt = performance.timeOrigin + performance.now();
  const frames = join(directory, 'frames');
  await mkdir(frames, { recursive: Boolean(session) });
  const index = await open(join(directory, 'frames.jsonl'), session ? 'a' : 'wx');
  let pending = 0;
  let peakPending = 0;
  let received = 0;
  let written = 0;
  let bytes = 0;
  let failure;
  let writes = Promise.resolve();
  const dropped = [];

  const detach = cdp.onEvent(({ method, params }) => {
    if (method !== 'Page.screencastFrame') return;
    const receivedAt = performance.timeOrigin + performance.now();
    const sequence = (session?.sequenceOffset ?? 0) + ++received;
    const sourceTime = params.metadata.timestamp;
    cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(error => {
      failure ??= error;
    });
    if (failure) return;
    if (pending >= maxPendingFrames) {
      dropped.push({ sequence, sourceTime, receivedAt });
      return;
    }
    const context = session?.locate(sourceTime, receivedAt);
    pending++;
    peakPending = Math.max(peakPending, pending);
    writes = writes
      .then(async () => {
        if (failure) return;
        const image = Buffer.from(params.data, 'base64');
        const file = `frames/${String(sequence).padStart(6, '0')}.${options.format === 'jpeg' ? 'jpg' : 'png'}`;
        await writeFile(join(directory, file), image, { flag: 'wx' });
        // 索引中的每一行都应当指向已经写完的文件，便于保留部分现场。
        await index.writeFile(
          `${JSON.stringify({ sequence, sourceTime, receivedAt, file, bytes: image.length, ...context, ...(session && jpegDimensions(image)) })}\n`
        );
        written++;
        bytes += image.length;
      })
      .catch(error => {
        failure ??= error;
      })
      .finally(() => {
        pending--;
      });
  });

  async function finish() {
    detach();
    await writes;
    await index.close();
  }
  try {
    await cdp.send('Page.startScreencast', options);
  } catch (error) {
    await finish();
    throw error;
  }
  const startedAt = performance.timeOrigin + performance.now();
  return {
    async stop(disconnected = false) {
      const stopAt = performance.timeOrigin + performance.now();
      try {
        if (!disconnected) await cdp.send('Page.stopScreencast');
      } finally {
        await finish();
      }
      const stats = {
        requestedAt,
        startedAt,
        stopAt,
        finishedAt: performance.timeOrigin + performance.now(),
        received,
        written,
        bytes,
        peakPending,
        dropped,
      };
      if (failure) {
        if (!session) throw failure;
        stats.error = failure.message;
      }
      return stats;
    },
  };
}
