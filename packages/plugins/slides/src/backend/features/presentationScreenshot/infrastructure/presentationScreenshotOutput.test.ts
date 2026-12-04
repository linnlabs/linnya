import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createDirectoryScreenshotOutputSession } from './presentationScreenshotOutput';

it('并发禁止覆盖时仅一个导出成功且失败批次撤回自己的页面', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'slides-concurrent-export-'));
  try {
    for (let round = 0; round < 20; round++) {
      const outputRoot = path.join(root, String(round));
      const shared = 'slide-001.jpg';
      const sessions = await Promise.all(['a', 'b'].map(async label => {
        const own = `${label}.jpg`;
        const session = await createDirectoryScreenshotOutputSession({ outputRoot, fileNames: [own, shared], overwrite: false });
        await session.writeSlide(own, Buffer.from(label));
        await session.writeSlide(shared, Buffer.from(label));
        return session;
      }));
      const results = await Promise.allSettled(sessions.map(session => session.commit()));
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.find(result => result.status === 'rejected')).toMatchObject({
        reason: { code: 'slides.screenshot.output_conflict' },
      });
      const winner = results[0].status === 'fulfilled' ? 'a' : 'b';
      expect((await fs.readdir(outputRoot)).sort()).toEqual([`${winner}.jpg`, shared]);
      expect(await fs.readFile(path.join(outputRoot, shared), 'utf8')).toBe(winner);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
