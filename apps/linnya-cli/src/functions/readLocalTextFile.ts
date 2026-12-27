import { readFileSync } from 'node:fs';
import path from 'node:path';
import { LinnyaCliError } from '../definitions/cli';

/** 同步读取 UTF-8 文本；测试可替换，CLI 默认读本机文件。 */
export type ReadCliTextFile = (path: string) => string;

/** 编码不是 UTF-8 时报错，不把读坏的文字（例如 GBK 的 CSV）悄悄交给 Linnya。 */
export const readCliTextFile: ReadCliTextFile = file =>
  new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));

/**
 * 读本机文件失败时说清楚到底找的是哪个文件。相对路径按 CLI 进程的工作目录解析，
 * 而经 `pnpm linnya:cli` 等脚本入口运行时，工作目录是脚本所在目录，不是调用方的 Shell 目录；
 * 只说“必须是可读文件”时，调用方看不出路径被解析到了别处。
 *
 * @param requirement 说明是谁要读、要什么样的文件，例如 `--args-file must name a readable UTF-8 JSON file`。
 */
export function readLocalTextFile(file: string, requirement: string, read: ReadCliTextFile): string {
  try {
    return read(file);
  } catch (error) {
    const resolved = path.resolve(file);
    const where = path.isAbsolute(file)
      ? resolved
      : `${resolved} (relative to the working directory ${process.cwd()}; pass an absolute path to read another location)`;
    const reason = error instanceof Error ? `: ${error.message}` : '';
    throw new LinnyaCliError('invalid_request', `${requirement}; could not read ${where}${reason}`);
  }
}
