import { parseAst } from 'vite';

const nonAscii = /[\u0080-\uFFFF]/;

interface SyntaxNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

/** 语法树里还混着字符串、数字和正则明细对象，带类型和起止位置的才是节点。 */
function isSyntaxNode(value: object): value is SyntaxNode {
  return 'type' in value && typeof value.type === 'string'
    && 'start' in value && typeof value.start === 'number'
    && 'end' in value && typeof value.end === 'number';
}

/**
 * 反斜杠要成对读：`\中` 是多余的转义，整体换成转义值；`\\中` 里靠后的反斜杠属于正文，不能并进来。
 * 补充平面字符按两个代理项写出，u 模式会重新合成同一个码点。
 */
function escapeNonAsciiCharacters(literal: string): string {
  return literal.replace(/\\[\s\S]|[\u0080-\uFFFF]/g, token => (
    nonAscii.test(token)
      ? `\\u${token.charCodeAt(token.length - 1).toString(16).padStart(4, '0')}`
      : token
  ));
}

/**
 * Main 由 import() 装载，哪怕只剩一个非 ASCII 的 Latin-1 字符，V8 也会用双字节保存整份源码。
 * 界面共用这一阈值。后端入口和分块通过 require 加载，Latin-1 仍可单字节保存。
 * 后端改用 RegExp 构造器来保住 source 原文；界面逐字处理文本时会反复执行正则，构造器实测慢一倍以上，
 * 所以这里保留字面量：匹配结果不变，只有 source 变成转义写法。
 * 只动正则：字符串和普通模板已由 esbuild 转义，带标签模板的原文一改就会变值。
 */
export function escapeNonAsciiRegExpLiterals(code: string): string {
  if (!nonAscii.test(code)) return code;
  const parts: string[] = [];
  let cursor = 0;
  // 语法树按源码顺序列出表达式，边走边拼。
  function visit(value: unknown): void {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== 'object' || value === null || !isSyntaxNode(value)) return;
    const text = code.slice(value.start, value.end);
    // 整段都是 ASCII 就不再往下走，几百万字符的脚本也只访问少量节点。
    if (!nonAscii.test(text)) return;
    if (value.type === 'Literal' && 'regex' in value) {
      parts.push(code.slice(cursor, value.start), escapeNonAsciiCharacters(text));
      cursor = value.end;
      return;
    }
    const children: unknown[] = Object.values(value);
    children.forEach(visit);
  }
  visit(parseAst(code));
  parts.push(code.slice(cursor));
  return parts.join('');
}
