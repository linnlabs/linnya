import ts from 'typescript';
import { extractScriptSlices } from './foundationPrimitiveAst';

/** 只看真实调用。翻译参数、操作回调里也可能有数字，不能从整行猜时长。 */
function isDuration(value: ts.Expression, constants: ReadonlySet<string>): boolean {
  if (ts.isNumericLiteral(value)) return true;
  if (ts.isParenthesizedExpression(value)) return isDuration(value.expression, constants);
  if (ts.isConditionalExpression(value)) return isDuration(value.whenTrue, constants) || isDuration(value.whenFalse, constants);
  if (ts.isBinaryExpression(value)) return isDuration(value.left, constants) || isDuration(value.right, constants);
  if (ts.isObjectLiteralExpression(value)) {
    return value.properties.some(property => property.name && /^['"]?(?:duration(?:Ms)?|timeout(?:Ms)?)['"]?$/iu.test(property.name.getText()));
  }
  const name = ts.isPropertyAccessExpression(value) ? value.name : value;
  return ts.isIdentifier(name) && (constants.has(name.text) || /(?:duration|timeout|delay)/iu.test(name.text) || /(?:Ms|_MS|^ms)$/u.test(name.text));
}

function hasNoticeDuration(call: ts.CallExpression, showFunctions: ReadonlySet<string>, constants: ReadonlySet<string>): boolean {
  const duration = call.arguments[2];
  if (!duration) return false;
  const callee = call.expression;
  const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
  if (!ts.isIdentifier(name)) return false;
  const known = showFunctions.has(callee.getText()) || /^(?:show(?:Workspace)?Notification|notify)$/u.test(name.text);
  if (!known) {
    if (name.text !== 'show' || !ts.isPropertyAccessExpression(callee)) return false;
    const receiver = callee.expression.getText();
    if (!/(?:notif(?:ication)?s?|notices?)(?:store)?(?:\(\))?$|__APP_NOTIFICATION_STORE__$/iu.test(receiver)) return false;
  }
  return isDuration(duration, constants);
}

function isCopyTimer(call: ts.CallExpression): boolean {
  const callee = call.expression.getText();
  if (/^(?:showCop(?:y|ied)(?:Feedback)?|settleCopyFeedback)$/iu.test(callee)) return call.arguments.length > 1;
  if (call.arguments.length > 1 && /^['"]copied['"]$/iu.test(call.arguments[0]!.getText()) && /(?:show|feedback)/iu.test(callee)) return true;
  if (!/(?:\bsetTimeout|\.start(?:IfIdle)?|\.resetAfter)$/u.test(callee)) return false;
  // 兼顾有名字的 timer，以及匿名回调里直接复位“已复制”的写法。
  return /(?:copied|copy(?:Feedback|Success|Reset))/iu.test(callee) || /\b\w*(?:copied|copyFeedback|copySuccess|copyState)\w*(?:\.value)?\s*=\s*(?:false|null|['"])/iu.test(call.arguments[0]?.getText() ?? '');
}

export function countNotificationCalls(file: string, source: string, kind: 'duration' | 'copy'): number {
  let count = 0;
  for (const slice of extractScriptSlices(file, source).slices) {
    const script = ts.createSourceFile(file, slice.code, ts.ScriptTarget.Latest, true, slice.scriptKind);
    const showFunctions = new Set<string>();
    const constants = new Set<string>();
    function visit(node: ts.Node): void {
      if (ts.isImportSpecifier(node) && node.propertyName?.text === 'showWorkspaceNotification') {
        showFunctions.add(node.name.text);
      }
      if (ts.isVariableDeclaration(node) && node.initializer) {
        if (ts.isIdentifier(node.name) && ts.isNumericLiteral(node.initializer)) constants.add(node.name.text);
        if (ts.isCallExpression(node.initializer) && node.initializer.expression.getText() === 'useNotificationStore') {
          if (ts.isIdentifier(node.name)) showFunctions.add(`${node.name.text}.show`);
          if (ts.isObjectBindingPattern(node.name)) {
            for (const binding of node.name.elements) {
              if ((binding.propertyName ?? binding.name).getText() === 'show') showFunctions.add(binding.name.getText());
            }
          }
        }
      }
      if (ts.isCallExpression(node) && (kind === 'copy' ? isCopyTimer(node) : hasNoticeDuration(node, showFunctions, constants))) {
        count += 1;
      }
      ts.forEachChild(node, visit);
    }
    visit(script);
  }
  return count;
}
