import { createRequire } from 'node:module';
import vm from 'node:vm';

import { build, type Plugin } from 'esbuild';
import { describe, expect, it } from 'vitest';

import { zodLocalePlugin } from './zodLocalePlugin';

const SOURCE = `
  import { z } from 'zod';
  const schema = z.object({
    name: z.string().min(2),
    count: z.number().int().positive(),
    kind: z.enum(['a', 'b']),
    link: z.url(),
    when: z.union([z.iso.date(), z.null()]),
  }).strict();
  export const issues = schema.safeParse({ name: '', count: -1.5, kind: 'c', link: 'x', when: 3, extra: 1 }).error.issues;
`;

async function bundle(plugins: Plugin[]): Promise<string> {
  const result = await build({
    stdin: { contents: SOURCE, resolveDir: import.meta.dirname },
    bundle: true, platform: 'node', format: 'cjs', write: false, plugins,
  });
  return result.outputFiles[0].text;
}

function readIssues(code: string): unknown {
  const module: { exports: { issues?: unknown } } = { exports: {} };
  vm.runInThisContext(`(function (module, exports, require) {${code}\n})`)(
    module, module.exports, createRequire(import.meta.url),
  );
  return module.exports.issues;
}

describe('zodLocalePlugin', () => {
  it('去掉其他语言的文案后，校验结果和英文报错都不变', async () => {
    const [complete, english] = await Promise.all([bundle([]), bundle([zodLocalePlugin()])]);
    // 荷兰语文案代表“其他语言”。前一条不成立，说明 zod 或 esbuild 已经自己解决，这个插件可以删了。
    expect(complete).toContain('Ongeldige');
    expect(english).not.toContain('Ongeldige');
    expect(readIssues(english)).toEqual(readIssues(complete));
    expect(JSON.stringify(readIssues(english))).toContain('Too small: expected string to have >=2 characters');
  });
});
