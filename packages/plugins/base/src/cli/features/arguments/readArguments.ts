import { z } from 'zod';
import { closestIssues, readableIssues } from '../../../backend/features/inputIssues/readableIssues';

/**
 * 命令行参数或规格文件不合格。message 已经写清是哪个参数、哪个位置、该怎么填，
 * 入口只需补上这条命令的用法；不要再把 zod 错误原样交给调用方。
 */
export class CliInputError extends Error {}

/** `--file` 的值。能读哪里的文件归宿主管：对话里是会话目录，外部终端里是本机文件；这里只要求写了路径。 */
export const inputFilePath = z.string().min(1);

function read<S extends z.ZodType>(
  schema: S,
  value: unknown,
  describe: (issues: readonly z.core.$ZodIssue[]) => string
): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new CliInputError(describe(parsed.error.issues));
  return parsed.data;
}
/** 把收到的原值写进位置说明；空串单独说，否则调用方看不出“「」”是什么。 */
function received(value: string) {
  return value === '' ? '（空）' : `「${value}」`;
}
/** 位置参数按出现顺序读；问题写成“第 N 个参数”，与用法行逐个对得上。 */
export function readPositionals<S extends z.ZodType>(schema: S, args: readonly string[]) {
  return read(schema, args, issues =>
    closestIssues(issues)
      .map(issue => {
        const [index, ...rest] = issue.path;
        if (typeof index !== 'number')
          // 元组本身的问题只有个数不对。
          return `参数个数不对，收到 ${args.length} 个`;
        return readableIssues(
          [{ ...issue, path: rest }],
          `第 ${index + 1} 个参数${received(args[index])}`
        );
      })
      .join('；')
  );
}
/** --name 选项的值；问题带上选项名，空值也能看出是哪一个。 */
export function readOption<S extends z.ZodType>(
  name: string,
  schema: S,
  value: string | undefined
) {
  return read(schema, value, issues =>
    value === undefined ? `缺少 --${name}` : readableIssues(issues, `--${name}${received(value)}`)
  );
}
/** 以 JSON 传入的参数先说是不是合法 JSON；label 是“--fields”或“第 5 个参数”这样的位置。 */
export function readJson(label: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new CliInputError(`${label}：不是合法的 JSON（${error.message}）`);
  }
}
/** 以 JSON 传入的选项：先说是不是合法 JSON，再说内容哪里不对。 */
export function readJsonOption<S extends z.ZodType>(name: string, schema: S, value: string) {
  const json = readJson(`--${name}`, value);
  return read(schema, json, issues => readableIssues(issues, `--${name}`));
}
/** 规格文件的内容；路径从文件根算起，调用方据此直接改文件。 */
export function readFileContent<S extends z.ZodType>(locator: string, schema: S, value: unknown) {
  return read(schema, value, issues => readableIssues(issues, `文件 ${locator}`));
}
