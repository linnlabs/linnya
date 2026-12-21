import ts from 'typescript';

const wideCharacter = /[\u0100-\uFFFF]/;

/**
 * esbuild 的 ASCII 输出会原样保留正则。少量宽字符会让 V8 按双字节保存整份后端源码。
 * 只在 JS 语法树标出的正则内处理，并把转义放在字符串层，保持 RegExp.source 原文。
 */
export function encodeBackendRegExpLiterals(code: string): string {
  if (!wideCharacter.test(code)) return code;
  const source = ts.createSourceFile('backend.cjs', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const parts: string[] = [];
  let cursor = 0;
  function visit(node: ts.Node): void {
    // 跳过整段不含目标字符的子树，避免逐个访问大包的全部表达式。
    if (!wideCharacter.test(code.slice(node.pos, node.end))) return;
    if (!ts.isRegularExpressionLiteral(node)) {
      ts.forEachChild(node, visit);
      return;
    }
    const literal = node.getText(source);
    if (!wideCharacter.test(literal)) return;
    const end = literal.lastIndexOf('/');
    // 按 UTF-16 码元转义，非 BMP 字符的两个代理项分别保留，反斜杠由 JSON 处理。
    const pattern = JSON.stringify(literal.slice(1, end)).replace(/[\u0100-\uFFFF]/g, character => (
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
    ));
    const flags = literal.slice(end + 1);
    parts.push(code.slice(cursor, node.getStart(source)), `(new globalThis.RegExp(${pattern},"${flags}"))`);
    cursor = node.end;
  }
  visit(source);
  parts.push(code.slice(cursor));
  return parts.join('');
}
