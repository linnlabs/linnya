import { ProbeError } from '../definitions/probeContract.mjs';
import { readOptional } from './instanceStore.mjs';

export function readProbeEffects(session, since = 0) {
  const journal = session.logs?.effects && readOptional(session.logs.effects);
  if (journal == null) throw new ProbeError('NOT_FOUND', '没有探针实例的系统调用记录', '启动隐藏探针或使用 probe up --explore');
  // 光标按实例文件递增，Main 重开后仍能接着读。只读已经写完的整行。
  const lines = journal.slice(0, journal.lastIndexOf('\n') + 1).split('\n').slice(0, -1);
  return { cursor: lines.length, entries: lines.slice(since).map((line, index) => ({
    seq: since + index + 1, ...JSON.parse(line),
  })) };
}
