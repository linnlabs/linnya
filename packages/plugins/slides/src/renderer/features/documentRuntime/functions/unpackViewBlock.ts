import type { ViewJsonRecord } from '@plugin/slides/shared/presentationViewSnapshot';
import { ViewBlockRecordSchema } from '@plugin/slides/shared/presentationViewSnapshot';

/** 页 hash 指向解压后的完整事实，共享块与已安装页的身份不随传输编码变化。 */
export async function unpackViewBlock(wire: ViewJsonRecord): Promise<ViewJsonRecord> {
  if (typeof wire.gzipJson !== 'string') return wire;
  const compressed = Uint8Array.from(atob(wire.gzipJson), character => character.charCodeAt(0));
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const json: unknown = JSON.parse(await new Response(stream).text());
  return ViewBlockRecordSchema.parse(json);
}
