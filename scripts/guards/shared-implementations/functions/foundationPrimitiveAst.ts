import { parse as parseSfc } from '@vue/compiler-sfc';
import ts from 'typescript';

export type FoundationPrimitiveKind =
  | 'isRecord'
  | 'isObjectLike'
  | 'clamp'
  | 'sleep'
  | 'errorToString';

export const FOUNDATION_PRIMITIVE_KINDS: readonly FoundationPrimitiveKind[] = [
  'isRecord',
  'isObjectLike',
  'clamp',
  'sleep',
  'errorToString',
];

export interface ScriptSlice {
  readonly code: string;
  readonly lineOffset: number;
  readonly charOffset: number;
  readonly scriptKind: ts.ScriptKind;
}

export interface StructuralPrimitiveFunctionHit {
  readonly kind: FoundationPrimitiveKind;
  readonly declStart: number;
  readonly bodyStart: number;
  readonly line: number;
}

function scriptKindFromExtensionOrLang(file: string, lang?: string): ts.ScriptKind {
  const normalized = lang?.toLowerCase();
  if (normalized === 'tsx' || (!normalized && file.endsWith('.tsx'))) return ts.ScriptKind.TSX;
  if (normalized === 'jsx' || (!normalized && file.endsWith('.jsx'))) return ts.ScriptKind.JSX;
  if (
    normalized === 'js' ||
    (!normalized && /\.[cm]?js$/u.test(file))
  ) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

export function extractScriptSlices(
  file: string,
  content: string,
): { readonly slices: readonly ScriptSlice[]; readonly parseErrors: readonly string[] } {
  if (file.endsWith('.vue')) {
    const { descriptor, errors } = parseSfc(content, { filename: file });
    const parseErrors = errors.map(error => `${file}: ${String(error)}`);
    if (parseErrors.length > 0) {
      return { slices: [], parseErrors };
    }
    const slices = [descriptor.script, descriptor.scriptSetup]
      .filter((block): block is NonNullable<typeof block> => Boolean(block))
      .map(block => ({
        code: block.content,
        lineOffset: block.loc.start.line - 1,
        charOffset: block.loc.start.offset,
        scriptKind: scriptKindFromExtensionOrLang(file, block.lang),
      }));
    return { slices, parseErrors: [] };
  }
  return {
    slices: [
      {
        code: content,
        lineOffset: 0,
        charOffset: 0,
        scriptKind: scriptKindFromExtensionOrLang(file),
      },
    ],
    parseErrors: [],
  };
}

export function hasPotentialFoundationPrimitiveToken(content: string): boolean {
  return (
    content.includes('typeof') ||
    content.includes('instanceof') ||
    content.includes('Math.') ||
    content.includes('setTimeout')
  );
}

export function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function collectConjuncts(node: ts.Expression, out: ts.Expression[] = []): ts.Expression[] {
  const expr = unwrapExpression(node);
  if (
    ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    collectConjuncts(expr.left, out);
    collectConjuncts(expr.right, out);
  } else {
    out.push(expr);
  }
  return out;
}

function isPureSubjectExpression(node: ts.Expression): boolean {
  const expr = unwrapExpression(node);
  if (ts.isIdentifier(expr)) return true;
  if (expr.kind === ts.SyntaxKind.ThisKeyword) return true;
  if (ts.isPropertyAccessExpression(expr) && !expr.questionDotToken) {
    return isPureSubjectExpression(expr.expression);
  }
  return false;
}

function subjectText(node: ts.Expression, source: ts.SourceFile): string | null {
  const expr = unwrapExpression(node);
  if (!isPureSubjectExpression(expr)) return null;
  return expr.getText(source).replace(/\s+/gu, '');
}

function matchTypeofObjectSubject(node: ts.Expression, source: ts.SourceFile): string | null {
  const expr = unwrapExpression(node);
  if (!ts.isBinaryExpression(expr)) return null;
  const op = expr.operatorToken.kind;
  if (op !== ts.SyntaxKind.EqualsEqualsEqualsToken && op !== ts.SyntaxKind.EqualsEqualsToken) {
    return null;
  }
  const left = unwrapExpression(expr.left);
  const right = unwrapExpression(expr.right);
  if (ts.isTypeOfExpression(left) && ts.isStringLiteral(right) && right.text === 'object') {
    return subjectText(left.expression, source);
  }
  if (ts.isTypeOfExpression(right) && ts.isStringLiteral(left) && left.text === 'object') {
    return subjectText(right.expression, source);
  }
  return null;
}

function isNonNullGuardForSubject(
  node: ts.Expression,
  subject: string,
  source: ts.SourceFile,
): boolean {
  const expr = unwrapExpression(node);
  if (subjectText(expr, source) === subject) return true;
  if (
    ts.isPrefixUnaryExpression(expr) &&
    expr.operator === ts.SyntaxKind.ExclamationToken &&
    ts.isPrefixUnaryExpression(unwrapExpression(expr.operand))
  ) {
    const inner = unwrapExpression(expr.operand) as ts.PrefixUnaryExpression;
    if (inner.operator === ts.SyntaxKind.ExclamationToken) {
      return subjectText(inner.operand, source) === subject;
    }
  }
  if (
    ts.isCallExpression(expr) &&
    ts.isIdentifier(unwrapExpression(expr.expression)) &&
    (unwrapExpression(expr.expression) as ts.Identifier).text === 'Boolean' &&
    expr.arguments.length === 1
  ) {
    return subjectText(expr.arguments[0]!, source) === subject;
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsToken
    ) {
      const left = unwrapExpression(expr.left);
      const right = unwrapExpression(expr.right);
      if (right.kind === ts.SyntaxKind.NullKeyword && subjectText(left, source) === subject) {
        return true;
      }
      if (left.kind === ts.SyntaxKind.NullKeyword && subjectText(right, source) === subject) {
        return true;
      }
    }
  }
  return false;
}

function isNotArrayGuardForSubject(
  node: ts.Expression,
  subject: string,
  source: ts.SourceFile,
): boolean {
  const expr = unwrapExpression(node);
  const isArrayIsArrayCall = (candidate: ts.Expression): boolean => {
    const unwrapped = unwrapExpression(candidate);
    if (!ts.isCallExpression(unwrapped) || unwrapped.arguments.length !== 1) return false;
    const callee = unwrapExpression(unwrapped.expression);
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.questionDotToken ||
      !ts.isIdentifier(unwrapExpression(callee.expression)) ||
      (unwrapExpression(callee.expression) as ts.Identifier).text !== 'Array' ||
      callee.name.text !== 'isArray'
    ) {
      return false;
    }
    return subjectText(unwrapped.arguments[0]!, source) === subject;
  };

  if (ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken) {
    return isArrayIsArrayCall(expr.operand);
  }
  if (
    ts.isBinaryExpression(expr) &&
    (expr.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      expr.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken)
  ) {
    const left = unwrapExpression(expr.left);
    const right = unwrapExpression(expr.right);
    if (right.kind === ts.SyntaxKind.FalseKeyword && isArrayIsArrayCall(left)) return true;
    if (left.kind === ts.SyntaxKind.FalseKeyword && isArrayIsArrayCall(right)) return true;
  }
  return false;
}

export function matchObjectCheckExpression(
  expression: ts.Expression,
  source: ts.SourceFile,
): { readonly kind: 'isRecord' | 'isObjectLike'; readonly subject: string } | null {
  const parts = collectConjuncts(expression);
  if (parts.length !== 2 && parts.length !== 3) return null;
  let typeofIndex = -1;
  let subject: string | null = null;
  for (let i = 0; i < parts.length; i += 1) {
    const matched = matchTypeofObjectSubject(parts[i]!, source);
    if (matched !== null) {
      if (typeofIndex !== -1) return null;
      typeofIndex = i;
      subject = matched;
    }
  }
  if (typeofIndex === -1 || subject === null) return null;
  const rest = parts.filter((_, idx) => idx !== typeofIndex);
  if (rest.length === 1 && isNonNullGuardForSubject(rest[0]!, subject, source)) {
    return { kind: 'isObjectLike', subject };
  }
  if (
    rest.length === 2 &&
    ((isNonNullGuardForSubject(rest[0]!, subject, source) &&
      isNotArrayGuardForSubject(rest[1]!, subject, source)) ||
      (isNonNullGuardForSubject(rest[1]!, subject, source) &&
        isNotArrayGuardForSubject(rest[0]!, subject, source)))
  ) {
    return { kind: 'isRecord', subject };
  }
  return null;
}

export function matchErrorToStringExpression(
  expression: ts.Expression,
  source: ts.SourceFile,
): { readonly subject: string } | null {
  const expr = unwrapExpression(expression);
  if (!ts.isConditionalExpression(expr)) return null;
  const cond = unwrapExpression(expr.condition);
  if (
    !ts.isBinaryExpression(cond) ||
    cond.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword
  ) {
    return null;
  }
  const errorTarget = unwrapExpression(cond.right);
  if (!ts.isIdentifier(errorTarget) || errorTarget.text !== 'Error') return null;
  const subject = subjectText(cond.left, source);
  if (subject === null) return null;

  const whenTrue = unwrapExpression(expr.whenTrue);
  if (
    !ts.isPropertyAccessExpression(whenTrue) ||
    whenTrue.questionDotToken ||
    whenTrue.name.text !== 'message' ||
    subjectText(whenTrue.expression, source) !== subject
  ) {
    return null;
  }

  const whenFalse = unwrapExpression(expr.whenFalse);
  if (!ts.isCallExpression(whenFalse) || whenFalse.arguments.length !== 1) return null;
  const callee = unwrapExpression(whenFalse.expression);
  const isStringCallee =
    (ts.isIdentifier(callee) && callee.text === 'String') ||
    (ts.isPropertyAccessExpression(callee) &&
      !callee.questionDotToken &&
      ts.isIdentifier(unwrapExpression(callee.expression)) &&
      (unwrapExpression(callee.expression) as ts.Identifier).text === 'globalThis' &&
      callee.name.text === 'String');
  if (!isStringCallee) return null;
  if (subjectText(whenFalse.arguments[0]!, source) !== subject) return null;
  return { subject };
}

function readNumericLiteral(node: ts.Expression): number | null {
  const expr = unwrapExpression(node);
  if (ts.isNumericLiteral(expr)) return Number(expr.text);
  if (
    ts.isPrefixUnaryExpression(expr) &&
    (expr.operator === ts.SyntaxKind.MinusToken || expr.operator === ts.SyntaxKind.PlusToken) &&
    ts.isNumericLiteral(unwrapExpression(expr.operand))
  ) {
    const value = Number((unwrapExpression(expr.operand) as ts.NumericLiteral).text);
    return expr.operator === ts.SyntaxKind.MinusToken ? -value : value;
  }
  return null;
}

function isPureScalarOperand(node: ts.Expression): boolean {
  if (readNumericLiteral(node) !== null) return true;
  return isPureSubjectExpression(node);
}

function scalarOperandText(node: ts.Expression, source: ts.SourceFile): string | null {
  if (!isPureScalarOperand(node)) return null;
  return unwrapExpression(node).getText(source).replace(/\s+/gu, '');
}

function matchMathMinMaxCall(
  node: ts.Expression,
  method: 'min' | 'max',
): readonly [ts.Expression, ts.Expression] | null {
  const expr = unwrapExpression(node);
  if (!ts.isCallExpression(expr) || expr.arguments.length !== 2) return null;
  const callee = unwrapExpression(expr.expression);
  if (
    !ts.isPropertyAccessExpression(callee) ||
    callee.questionDotToken ||
    !ts.isIdentifier(unwrapExpression(callee.expression)) ||
    (unwrapExpression(callee.expression) as ts.Identifier).text !== 'Math' ||
    callee.name.text !== method
  ) {
    return null;
  }
  return [expr.arguments[0]!, expr.arguments[1]!];
}

export interface ClampMatch {
  readonly outerMethod: 'max' | 'min';
  readonly outerBound: ts.Expression;
  readonly innerCandidates: readonly [ts.Expression, ts.Expression];
  readonly boundsOrderGuaranteed: boolean;
}

/**
 * 识别与 `clamp(value, min, max)`（`Math.max(min, Math.min(max, value))`）语义一致的嵌套 min/max：
 * - 外层 `Math.max`、内层 `Math.min`（且非字面量反向区间）在任意运行输入下与 `clamp` 行为一致；
 * - 外层 `Math.min`、内层 `Math.max` 在 `min > max` 时返回 `max` 而非 `min`，仅当上下界均为字面量且 `min <= max` 时才等价。
 */
export function matchClampExpression(
  expression: ts.Expression,
  source: ts.SourceFile,
): ClampMatch | null {
  const outerMax = matchMathMinMaxCall(expression, 'max');
  if (outerMax) {
    const inner0 = matchMathMinMaxCall(outerMax[0], 'min');
    const inner1 = matchMathMinMaxCall(outerMax[1], 'min');
    if ((inner0 !== null) !== (inner1 !== null)) {
      const inner = (inner0 ?? inner1)!;
      const minBound = inner0 ? outerMax[1] : outerMax[0];
      if (
        matchMathMinMaxCall(minBound, 'max') === null &&
        isPureScalarOperand(minBound) &&
        isPureScalarOperand(inner[0]) &&
        isPureScalarOperand(inner[1])
      ) {
        const minText = scalarOperandText(minBound, source);
        const c0Text = scalarOperandText(inner[0], source);
        const c1Text = scalarOperandText(inner[1], source);
        if (
          minText &&
          c0Text &&
          c1Text &&
          minText !== c0Text &&
          minText !== c1Text &&
          c0Text !== c1Text
        ) {
          const minLit = readNumericLiteral(minBound);
          const lit0 = readNumericLiteral(inner[0]);
          const lit1 = readNumericLiteral(inner[1]);
          if (
            minLit !== null &&
            ((lit0 !== null && minLit > lit0) || (lit1 !== null && minLit > lit1))
          ) {
            return null;
          }
          return {
            outerMethod: 'max',
            outerBound: minBound,
            innerCandidates: inner,
            boundsOrderGuaranteed: true,
          };
        }
      }
    }
  }

  const outerMin = matchMathMinMaxCall(expression, 'min');
  if (outerMin) {
    const inner0 = matchMathMinMaxCall(outerMin[0], 'max');
    const inner1 = matchMathMinMaxCall(outerMin[1], 'max');
    if ((inner0 !== null) !== (inner1 !== null)) {
      const inner = (inner0 ?? inner1)!;
      const maxBound = inner0 ? outerMin[1] : outerMin[0];
      if (
        matchMathMinMaxCall(maxBound, 'min') === null &&
        isPureScalarOperand(maxBound) &&
        isPureScalarOperand(inner[0]) &&
        isPureScalarOperand(inner[1])
      ) {
        const maxText = scalarOperandText(maxBound, source);
        const c0Text = scalarOperandText(inner[0], source);
        const c1Text = scalarOperandText(inner[1], source);
        if (
          maxText &&
          c0Text &&
          c1Text &&
          maxText !== c0Text &&
          maxText !== c1Text &&
          c0Text !== c1Text
        ) {
          const maxLit = readNumericLiteral(maxBound);
          const lit0 = readNumericLiteral(inner[0]);
          const lit1 = readNumericLiteral(inner[1]);
          const hasGuaranteedLiteralBounds =
            maxLit !== null &&
            ((lit0 !== null && lit1 === null && lit0 <= maxLit) ||
              (lit1 !== null && lit0 === null && lit1 <= maxLit));
          if (hasGuaranteedLiteralBounds) {
            return {
              outerMethod: 'min',
              outerBound: maxBound,
              innerCandidates: inner,
              boundsOrderGuaranteed: true,
            };
          }
        }
      }
    }
  }
  return null;
}

export function matchSleepExpression(
  expression: ts.Expression,
  source: ts.SourceFile,
): { readonly delayText: string } | null {
  const expr = unwrapExpression(expression);
  if (!ts.isNewExpression(expr) || !expr.arguments || expr.arguments.length !== 1) return null;
  const ctor = unwrapExpression(expr.expression);
  if (!ts.isIdentifier(ctor) || ctor.text !== 'Promise') return null;

  const executor = unwrapExpression(expr.arguments[0]!);
  if (!ts.isArrowFunction(executor) && !ts.isFunctionExpression(executor)) return null;
  if (executor.asteriskToken) return null;
  const modifiers = ts.canHaveModifiers(executor) ? ts.getModifiers(executor) : undefined;
  if (modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  if (executor.parameters.length !== 1) return null;
  const resolveParam = executor.parameters[0]!;
  if (
    !ts.isIdentifier(resolveParam.name) ||
    resolveParam.dotDotDotToken ||
    resolveParam.initializer
  ) {
    return null;
  }
  const resolveName = resolveParam.name.text;

  let callNode: ts.Expression | null = null;
  if (!ts.isBlock(executor.body)) {
    callNode = executor.body;
  } else if (executor.body.statements.length === 1) {
    const statement = executor.body.statements[0]!;
    if (ts.isExpressionStatement(statement)) callNode = statement.expression;
    else if (ts.isReturnStatement(statement) && statement.expression) {
      callNode = statement.expression;
    }
  }
  if (!callNode) return null;

  const call = unwrapExpression(callNode);
  if (!ts.isCallExpression(call) || call.arguments.length !== 2) return null;
  const callee = unwrapExpression(call.expression);
  const isSetTimeout =
    (ts.isIdentifier(callee) && callee.text === 'setTimeout') ||
    (ts.isPropertyAccessExpression(callee) &&
      !callee.questionDotToken &&
      ts.isIdentifier(unwrapExpression(callee.expression)) &&
      ((unwrapExpression(callee.expression) as ts.Identifier).text === 'window' ||
        (unwrapExpression(callee.expression) as ts.Identifier).text === 'globalThis') &&
      callee.name.text === 'setTimeout');
  if (!isSetTimeout) return null;

  const firstArg = unwrapExpression(call.arguments[0]!);
  if (!ts.isIdentifier(firstArg) || firstArg.text !== resolveName) return null;

  const delayText = scalarOperandText(call.arguments[1]!, source);
  if (!delayText || delayText === resolveName) return null;
  return { delayText };
}

type FunctionLikeWithBody =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration;

function isFunctionLikeWithBody(node: ts.Node): node is FunctionLikeWithBody {
  return (
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)) &&
    Boolean(node.body)
  );
}

function soleReturnExpression(fn: FunctionLikeWithBody): ts.Expression | null {
  if (!fn.body) return null;
  if (!ts.isBlock(fn.body)) return fn.body;
  if (fn.body.statements.length !== 1) return null;
  const statement = fn.body.statements[0]!;
  return ts.isReturnStatement(statement) && statement.expression ? statement.expression : null;
}

function simpleParamNames(fn: FunctionLikeWithBody): string[] | null {
  const names: string[] = [];
  for (const param of fn.parameters) {
    if (!ts.isIdentifier(param.name) || param.dotDotDotToken || param.initializer) return null;
    names.push(param.name.text);
  }
  return names;
}

export function classifyStructuralPrimitiveFunction(
  fn: FunctionLikeWithBody,
  source: ts.SourceFile,
): FoundationPrimitiveKind | null {
  if (fn.asteriskToken) return null;
  const modifiers = ts.canHaveModifiers(fn) ? ts.getModifiers(fn) : undefined;
  const isAsync = modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
  const params = simpleParamNames(fn);
  if (!params) return null;
  const bodyExpr = soleReturnExpression(fn);
  if (!bodyExpr) return null;

  if (!isAsync && params.length === 1) {
    const paramName = params[0]!;
    const objectCheck = matchObjectCheckExpression(bodyExpr, source);
    if (objectCheck && objectCheck.subject === paramName) return objectCheck.kind;

    const errorCheck = matchErrorToStringExpression(bodyExpr, source);
    if (errorCheck && errorCheck.subject === paramName) return 'errorToString';
  }

  if (!isAsync && params.length >= 1 && params.length <= 3) {
    const clampMatch = matchClampExpression(bodyExpr, source);
    if (clampMatch && clampMatch.boundsOrderGuaranteed) {
      const innerTexts = [
        scalarOperandText(clampMatch.innerCandidates[0], source)!,
        scalarOperandText(clampMatch.innerCandidates[1], source)!,
      ];
      const outerText = scalarOperandText(clampMatch.outerBound, source)!;
      const allOperands = new Set([outerText, ...innerTexts]);
      if (
        innerTexts.some(text => params.includes(text)) &&
        params.every(param => allOperands.has(param))
      ) {
        return 'clamp';
      }
    }
  }

  if (params.length <= 1) {
    const sleepMatch = matchSleepExpression(bodyExpr, source);
    if (sleepMatch) {
      if (params.length === 1 && sleepMatch.delayText === params[0]) return 'sleep';
      if (params.length === 0) return 'sleep';
    }
  }

  return null;
}

export function classifyInlinePrimitiveExpression(
  node: ts.Expression,
  source: ts.SourceFile,
): FoundationPrimitiveKind | null {
  const objectCheck = matchObjectCheckExpression(node, source);
  if (objectCheck) return objectCheck.kind;
  const errorCheck = matchErrorToStringExpression(node, source);
  if (errorCheck) return 'errorToString';
  const clampMatch = matchClampExpression(node, source);
  if (clampMatch && clampMatch.boundsOrderGuaranteed) return 'clamp';
  const sleepMatch = matchSleepExpression(node, source);
  if (sleepMatch) return 'sleep';
  return null;
}

export function collectStructuralPrimitiveFunctionHits(
  file: string,
  content: string,
): StructuralPrimitiveFunctionHit[] {
  if (
    file.startsWith('packages/parser-wasm/pkg/') ||
    !hasPotentialFoundationPrimitiveToken(content)
  ) {
    return [];
  }
  const { slices } = extractScriptSlices(file, content);
  const hits: StructuralPrimitiveFunctionHit[] = [];

  for (const slice of slices) {
    const sourceFile = ts.createSourceFile(
      file,
      slice.code,
      ts.ScriptTarget.Latest,
      true,
      slice.scriptKind,
    );
    const visit = (node: ts.Node): void => {
      if (isFunctionLikeWithBody(node)) {
        const kind = classifyStructuralPrimitiveFunction(node, sourceFile);
        if (kind) {
          const declNode = ts.isVariableDeclaration(node.parent)
            ? ts.isVariableDeclarationList(node.parent.parent)
              ? node.parent.parent
              : node.parent
            : node;
          const declStart = slice.charOffset + declNode.getStart(sourceFile);
          const bodyStart = slice.charOffset + node.body!.getStart(sourceFile);
          const line =
            sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
            slice.lineOffset +
            1;
          hits.push({ kind, declStart, bodyStart, line });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return hits;
}

export function collectInlinePrimitiveExpressionHits(
  file: string,
  content: string,
): Readonly<Record<FoundationPrimitiveKind, readonly number[]>> {
  const linesByKind: Record<FoundationPrimitiveKind, number[]> = {
    isRecord: [],
    isObjectLike: [],
    clamp: [],
    sleep: [],
    errorToString: [],
  };
  if (
    file.startsWith('packages/foundation/') ||
    file.startsWith('packages/parser-wasm/pkg/') ||
    !hasPotentialFoundationPrimitiveToken(content)
  ) {
    return linesByKind;
  }

  const { slices } = extractScriptSlices(file, content);
  for (const slice of slices) {
    const sourceFile = ts.createSourceFile(
      file,
      slice.code,
      ts.ScriptTarget.Latest,
      true,
      slice.scriptKind,
    );
    const wholeFunctionExprs = new Set<ts.Expression>();

    const collectDefinitions = (node: ts.Node): void => {
      if (isFunctionLikeWithBody(node)) {
        const kind = classifyStructuralPrimitiveFunction(node, sourceFile);
        if (kind) {
          const bodyExpr = soleReturnExpression(node);
          if (bodyExpr) {
            wholeFunctionExprs.add(unwrapExpression(bodyExpr));
          }
        }
      }
      ts.forEachChild(node, collectDefinitions);
    };
    collectDefinitions(sourceFile);

    const visitInline = (node: ts.Node, insideConjunction: boolean): void => {
      if (ts.isExpression(node)) {
        if (
          ts.isParenthesizedExpression(node) ||
          ts.isAsExpression(node) ||
          ts.isNonNullExpression(node) ||
          ts.isTypeAssertionExpression(node) ||
          ts.isSatisfiesExpression(node)
        ) {
          visitInline(node.expression, insideConjunction);
          return;
        }
        const isConjunction =
          ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
        if (!wholeFunctionExprs.has(node) && !(isConjunction && insideConjunction)) {
          const kind = classifyInlinePrimitiveExpression(node, sourceFile);
          if (kind) {
            const line =
              sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
              slice.lineOffset +
              1;
            linesByKind[kind].push(line);
          }
        }
        ts.forEachChild(node, child => visitInline(child, isConjunction));
        return;
      }
      ts.forEachChild(node, child => visitInline(child, false));
    };
    visitInline(sourceFile, false);
  }

  return linesByKind;
}
