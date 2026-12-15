import type { z } from 'zod';

type Issue = z.core.$ZodIssue;
type Path = readonly PropertyKey[];

const typeNames: Record<string, string> = {
  string: '文字',
  number: '数字',
  int: '整数',
  boolean: 'true 或 false',
  array: '数组',
  object: '对象',
  null: 'null',
};
const typeName = (type: string) => typeNames[type] ?? type;

/** 把路径写成调用方在 JSON 里找得到的样子：options[0].name。 */
export function formatIssuePath(path: Path) {
  return path
    .map((key, i) =>
      typeof key === 'number' ? `[${key}]` : `${i === 0 ? '' : '.'}${String(key)}`
    )
    .join('');
}
function sizeLimit(issue: Extract<Issue, { code: 'too_small' | 'too_big' }>) {
  const small = issue.code === 'too_small';
  const bound = small ? issue.minimum : issue.maximum;
  // 非包含边界（gt/lt）换成调用方习惯的“至少/至多”需要加减一，只对整数计数有意义。
  const strict = issue.inclusive === false;
  switch (issue.origin) {
    case 'string':
      return small && bound === 1 ? '不能为空' : `${small ? '至少' : '至多'} ${bound} 个字`;
    case 'array':
    case 'set':
      return `${small ? '至少' : '至多'} ${bound} 项`;
    default:
      return `${small ? (strict ? '应大于' : '不能小于') : strict ? '应小于' : '不能大于'} ${bound}`;
  }
}
function explain(issue: Issue): { path: Path; text: string } {
  switch (issue.code) {
    case 'invalid_type':
      return { path: issue.path, text: `缺少或不是${typeName(issue.expected)}` };
    case 'too_small':
    case 'too_big':
      return { path: issue.path, text: sizeLimit(issue) };
    case 'invalid_format':
      // 命令行的版本号、偏移量都用这个正则读非负整数。
      return {
        path: issue.path,
        text: issue.pattern === '/^\\d+$/u' ? '应为非负整数' : `格式不对（应为 ${issue.format}）`,
      };
    case 'invalid_value':
      return {
        path: issue.path,
        text: `只能是 ${issue.values.map(v => JSON.stringify(v)).join('、')} 之一`,
      };
    case 'unrecognized_keys':
      return { path: issue.path, text: `不认识的键 ${issue.keys.join('、')}` };
    case 'invalid_union':
      // 能展开的已在 closestIssues 里换成分支的问题；剩下的是判别键不在允许的种类里。
      return { path: issue.path, text: '不符合任何一种允许的写法' };
    case 'not_multiple_of':
      return { path: issue.path, text: `应为 ${issue.divisor} 的倍数` };
    case 'invalid_key':
    case 'invalid_element':
    case 'custom':
      return { path: issue.path, text: issue.message };
  }
}
/** 联合类型每个分支都不匹配时，换成问题最少的那个分支，调用方照着改最省事。 */
export function closestIssues(issues: readonly Issue[]): Issue[] {
  return issues.flatMap(issue => {
    if (issue.code !== 'invalid_union') return [issue];
    const closest = issue.errors
      .filter(branch => branch.length)
      .sort((a, b) => a.length - b.length)[0];
    if (!closest) return [issue];
    return closestIssues(closest.map(inner => ({ ...inner, path: [...issue.path, ...inner.path] })));
  });
}
/**
 * 校验失败给调用方的说明：每处问题一行，写清位置和该怎么填，而不是 zod 的 JSON 原文。
 * prefix 是路径前面的说法（例如“--revision”或“第 2 个参数”）；路径为空时只用它。
 */
export function readableIssues(issues: readonly Issue[], prefix = '') {
  return closestIssues(issues)
    .map(issue => {
      const { path, text } = explain(issue);
      const where = [prefix, formatIssuePath(path)].filter(Boolean).join(' 的 ');
      return where ? `${where}：${text}` : text;
    })
    .join('；');
}
