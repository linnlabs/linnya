import { sleep } from '@linnya/foundation';
import type { writeSemanticRecordChunks as WriteChunks } from '@linnya/plugin-host-contract/backend/semanticRecords';

export const RECORD_CHUNK_SIZE = 50;
export async function pauseRecordWrites() {
  // 定时器有毫秒取整；以单调时钟复核 SQLite 其他连接实际得到的无锁时段。
  const end = performance.now() + 5;
  do {
    await sleep(Math.ceil(end - performance.now()));
  } while (performance.now() < end);
}
export const writeSemanticRecordChunks: typeof WriteChunks = async (port, changes) => {
  let committed = 0;
  while (committed < changes.length) {
    if (committed) await pauseRecordWrites();
    const batch = port.writeBatch(changes.slice(committed, committed + RECORD_CHUNK_SIZE));
    if (batch.kind === 'rejected') return { committed, rejection: batch };
    committed += batch.receipts.length;
  }
  return { committed, rejection: null };
};
