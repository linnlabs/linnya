import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@vue/compiler-sfc';
import { listGitFiles } from '../../../../source-analysis/listGitFiles.mjs';
import { repoRoot } from '../definitions/probeContract.mjs';
import { listVueSourceEntries } from '../functions/vueSourceEntries.mjs';

export function readProbeSourceLedger(root = repoRoot) {
  const files = new Set(listGitFiles(['--cached', '--others', '--exclude-standard', '--', '*.vue'], { cwd: root }));
  for (const deleted of listGitFiles(['--deleted', '--', '*.vue'], { cwd: root })) files.delete(deleted);
  const entries = [...files].sort().flatMap(file => {
    const filename = join(root, file);
    const source = readFileSync(filename, 'utf8');
    const { descriptor, errors } = parse(source, { filename });
    if (errors.length) throw new Error(`${file}：${errors.map(error => error.message ?? error).join('，')}`);
    const { template } = descriptor;
    if (!template) return [];
    if (!template.ast) throw new Error(`${file}：离线底账需要内联的 Vue HTML 模板`);
    return listVueSourceEntries(template.ast, file);
  });
  return { filesScanned: files.size, entries };
}
