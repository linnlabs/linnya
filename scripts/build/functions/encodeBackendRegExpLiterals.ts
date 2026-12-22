import ts from 'typescript';

const wideCharacter = /[\u0100-\uFFFF]/;

function escapeWideCharacters(text: string): string {
  // 正则的 JSON 字符串与注释均按 UTF-16 码元写出，补充平面字符保留两个代理项。
  return text.replace(/[\u0100-\uFFFF]/g, character => (
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  ));
}

/**
 * esbuild 的 ASCII 输出会原样保留正则。少量宽字符会让 V8 按双字节保存整份后端源码。
 * 正则在字符串层转义，保持 RegExp.source 原文。插件入口还保留了普通注释，需单独处理。
 */
export function encodeBackendRegExpLiterals(code: string, options?: { readonly encodeLeadingComments: boolean }): string {
  if (!wideCharacter.test(code)) return code;
  const source = ts.createSourceFile('backend.cjs', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const parts: string[] = [];
  let cursor = 0;
  function visit(node: ts.Node): void {
    // 跳过整段不含目标字符的子树，避免逐个访问大包的全部表达式。
    if (!wideCharacter.test(code.slice(node.pos, node.end))) return;
    if (options?.encodeLeadingComments && ts.isToken(node)) {
      // 只处理语法树确认的前导注释。保留授权说明和 JS 行分隔符，不能碰模板原文或改变自动分号插入。
      for (const { pos, end } of ts.getLeadingCommentRanges(code, node.pos) ?? []) {
        const text = code.slice(pos, end);
        if (!wideCharacter.test(text) || /^\/[*/]!|@license|@preserve|@copyright|[\u2028\u2029]/i.test(text)) continue;
        parts.push(code.slice(cursor, pos), escapeWideCharacters(text));
        cursor = end;
      }
    }
    if (!ts.isRegularExpressionLiteral(node)) {
      // 含注释时还要访问逗号、闭括号等标点，它们也可能是注释后的第一个 token。
      if (options?.encodeLeadingComments) node.getChildren(source).forEach(visit);
      else ts.forEachChild(node, visit);
      return;
    }
    const literal = node.getText(source);
    if (!wideCharacter.test(literal)) return;
    const end = literal.lastIndexOf('/');
    const pattern = escapeWideCharacters(JSON.stringify(literal.slice(1, end)));
    const flags = literal.slice(end + 1);
    parts.push(code.slice(cursor, node.getStart(source)), `(new globalThis.RegExp(${pattern},"${flags}"))`);
    cursor = node.end;
  }
  visit(source);
  parts.push(code.slice(cursor));
  return parts.join('');
}
