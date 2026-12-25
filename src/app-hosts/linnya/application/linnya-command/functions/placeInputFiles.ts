import path from 'node:path';
import type { BackendPluginCliInputFile } from '@linnya/plugin-host-contract/backend';

import { LINNYA_COMMAND_INPUT_DIRECTORY, type LinnyaCommandInputFile } from '../definitions/linnyaCommandRuntime';

const MAX_STEM_LENGTH = 60;
const MAX_EXTENSION_LENGTH = 20;

export type LinnyaCommandInputPlacement =
  /** 这些文件在终端那台机器上，内容还没送来；路径是 argv 里的写法。 */
  | { readonly status: 'missing'; readonly paths: readonly string[] }
  | { readonly status: 'placed'; readonly argv: string[]; readonly inputFiles: LinnyaCommandInputFile[] };

/** 留下看得出是哪份文件的名称：保留字母、数字和常用符号，其余换成 `_`，不以点开头。 */
function plainFileName(filePath: string): { readonly stem: string; readonly extension: string } {
  const { name, ext } = path.parse(filePath);
  const plain = (text: string, maxLength: number) =>
    Array.from(text.replace(/[^\p{L}\p{N}._-]/gu, '_')).slice(0, maxLength).join('');
  return {
    stem: plain(name, MAX_STEM_LENGTH).replace(/^\./u, '_') || 'input',
    extension: plain(ext, MAX_EXTENSION_LENGTH),
  };
}

/**
 * 给终端送来的每份文件选一个会话目录里的位置，并把 argv 里的本机路径换过去。
 * 对话里留下的就是换过的命令行：文件仍在那段对话里，之后可以原样再运行。
 *
 * `conversation:/` 开头的写法指对话里已有的文件，不用终端送；其余都按终端那台机器上的路径理解。
 */
export function placeInputFiles(
  argv: readonly string[],
  declared: readonly BackendPluginCliInputFile[],
  texts: ReadonlyMap<string, string>,
): LinnyaCommandInputPlacement {
  const local = declared.filter(file => !file.path.startsWith('conversation:'));
  const missing = new Set<string>();
  const placed = new Map<string, LinnyaCommandInputFile>();
  const taken = new Set<string>();
  for (const { path: filePath } of local) {
    if (placed.has(filePath)) continue;
    const text = texts.get(filePath);
    if (text === undefined) {
      missing.add(filePath);
      continue;
    }
    const { stem, extension } = plainFileName(filePath);
    let name = `${stem}${extension}`;
    // 不分大小写的文件系统上，只差大小写的两个名称是同一个文件。
    for (let suffix = 2; taken.has(name.toLowerCase()); suffix += 1) name = `${stem}-${suffix}${extension}`;
    taken.add(name.toLowerCase());
    placed.set(filePath, { name, text });
  }
  if (missing.size) return { status: 'missing', paths: [...missing] };

  const positionOf = (value: string, option: string | undefined): string | undefined => {
    const file = local.some(item => item.option === option && item.path === value) ? placed.get(value) : undefined;
    return file && `${LINNYA_COMMAND_INPUT_DIRECTORY}/${file.name}`;
  };
  return {
    status: 'placed',
    argv: argv.map((token, index) => {
      const separate = positionOf(token, argv[index - 1]);
      if (separate) return separate;
      const assignment = token.indexOf('=');
      if (assignment === -1) return token;
      const option = token.slice(0, assignment);
      const joined = positionOf(token.slice(assignment + 1), option);
      return joined ? `${option}=${joined}` : token;
    }),
    inputFiles: [...placed.values()],
  };
}
