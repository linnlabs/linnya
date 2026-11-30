import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { LocalCiTestTimeBudgetSummary } from '../definitions/localCiTestTimeBudget';
import { summarizeLocalCiTestTimeBudget } from '../functions/summarizeLocalCiTestTimeBudget';

/** 读本轮运行目录下各次 Vitest 运行写的记录文件；目录不存在说明这轮没有 Vitest 运行。 */
export function readLocalCiTestTimeBudget(directory: string): LocalCiTestTimeBudgetSummary {
  const files = existsSync(directory)
    ? readdirSync(directory).filter(file => file.endsWith('.json')).sort()
    : [];
  return summarizeLocalCiTestTimeBudget(files.map(name => ({
    name,
    content: readFileSync(path.join(directory, name), 'utf8'),
  })));
}
