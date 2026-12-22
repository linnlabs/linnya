import fs from 'node:fs';
import path from 'node:path';

export function readBackendArtifacts(root = process.cwd()) {
  const directory = path.join(root, 'dist/main');
  const chunks = fs.readdirSync(directory).filter(name => /^app-server-chunk-.*\.cjs$/u.test(name));
  // 必须显式读取入口。只扫描目录会把入口缺失误判成空包通过。
  return ['app-server-backend.cjs', ...chunks.sort()].map(name => ({
    name,
    content: fs.readFileSync(path.join(directory, name), 'utf8'),
  }));
}

export function readBackendBundle() {
  // 工厂元数据与外部加载语句可能分处不同文件，必须合并检查。
  return readBackendArtifacts().map(file => file.content).join('\n');
}
