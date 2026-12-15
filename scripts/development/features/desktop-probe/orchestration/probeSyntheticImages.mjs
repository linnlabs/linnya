import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';

// 与文档和对话共用同一组色带，三块纯色便于在截图里认出合成图，不依赖外部图片。
export function bandPngBytes(width = 480, height = 216) {
  const bands = [[0xde, 0xef, 0xd9], [0x72, 0xb8, 0xba], [0x33, 0x63, 0x8a]];
  const rows = [];
  for (let y = 0; y < height; y++) {
    const [r, g, b] = bands[Math.min(2, Math.floor(y * 3 / height))];
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// HTML 文件框不经过 Electron dialog。整个分叉都由 CDP 接管，只交回写进实例目录的合成 PNG，系统不弹窗。
export async function allowSyntheticImages(cdp, root, name = 'slides-sample.png') {
  const file = join(root, name);
  writeFileSync(file, bandPngBytes(), { mode: 0o600 });
  cdp.onEvent(({ method, params }) => {
    if (method === 'Page.fileChooserOpened') void cdp.send('DOM.setFileInputFiles', { files: [file], backendNodeId: params.backendNodeId });
  });
  await cdp.send('Page.enable');
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
}
