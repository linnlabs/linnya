/**
 * 请求 URL 静态解析，以及 INFERENCE-29/30 的生成接口与供应商直连检测。
 *
 * 界面请求规则只在 Renderer 生产源码生效，供应商直连规则只跳过正式出口目录；
 * 同一份导入绑定、字符串常量和 URL 解析结果供两条规则共用。
 */
import ts from 'typescript';
import {
  AI_CALL_RULE_IDS,
  CONVERSATION_NEXT_ENDPOINT,
  ONE_SHOT_GENERATION_ENDPOINT,
  ONE_SHOT_GENERATION_PATH_SYMBOL,
  PROVIDER_DIRECT_FETCH_OWNER_DIRECTORIES,
  PROVIDER_MODEL_ENDPOINT_PATTERN,
  UI_AGENT_RUN_REQUEST_OWNER_FILES,
  UI_ONE_SHOT_REQUEST_OWNER_DIRECTORY,
} from '../definitions/aiCallBoundaryRules';
import { unwrapExpression } from '../../shared-implementations/functions/foundationPrimitiveAst';
import {
  createViolation,
  isOwnedBy,
  lineOfSliceNode,
  type AiCallBoundaryViolation,
  type ImportBindings,
} from './aiCallBoundarySource';

function collectStringConstants(sourceFile: ts.SourceFile): Map<string, ts.Expression> {
  const constants = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      constants.set(node.name.text, node.initializer);
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name) && node.initializer) {
      constants.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return constants;
}

interface UrlResolverContext {
  readonly constants: ReadonlyMap<string, ts.Expression>;
  readonly oneShotPathNames: ReadonlySet<string>;
}

function resolveUrlTexts(
  input: ts.Expression,
  context: UrlResolverContext,
  seen: Set<string> = new Set(),
): string[] {
  const expression = unwrapExpression(input);
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return [expression.text];
  }
  if (ts.isTemplateExpression(expression)) {
    let values = [expression.head.text];
    for (const span of expression.templateSpans) {
      const partValues = resolveUrlTexts(span.expression, context, seen);
      const parts = partValues.length > 0 ? partValues : [''];
      values = values.flatMap(prefix => parts.map(part => `${prefix}${part}${span.literal.text}`));
    }
    return [...new Set(values)];
  }
  if (ts.isIdentifier(expression)) {
    if (
      expression.text === ONE_SHOT_GENERATION_PATH_SYMBOL ||
      context.oneShotPathNames.has(expression.text)
    ) {
      return [ONE_SHOT_GENERATION_ENDPOINT];
    }
    if (seen.has(expression.text)) return [expression.text];
    const initializer = context.constants.get(expression.text);
    if (!initializer) return [expression.text];
    const nextSeen = new Set(seen);
    nextSeen.add(expression.text);
    return resolveUrlTexts(initializer, context, nextSeen);
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = resolveUrlTexts(expression.left, context, seen);
    const right = resolveUrlTexts(expression.right, context, seen);
    return [...new Set(left.flatMap(leftPart => right.map(rightPart => `${leftPart}${rightPart}`)))];
  }
  if (ts.isConditionalExpression(expression)) {
    return [...new Set([
      ...resolveUrlTexts(expression.whenTrue, context, seen),
      ...resolveUrlTexts(expression.whenFalse, context, seen),
    ])];
  }
  if (ts.isNewExpression(expression)) {
    const callee = unwrapExpression(expression.expression);
    if (
      ts.isIdentifier(callee) &&
      (callee.text === 'URL' || callee.text === 'Request')
    ) {
      return [...new Set(
        (expression.arguments ?? []).flatMap(argument => resolveUrlTexts(argument, context, seen))
      )];
    }
  }
  if (ts.isCallExpression(expression)) {
    const callee = unwrapExpression(expression.expression);
    if (
      ts.isPropertyAccessExpression(callee) &&
      (callee.name.text === 'toString' || callee.name.text === 'trim')
    ) {
      return resolveUrlTexts(callee.expression, context, seen);
    }
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'concat') {
      let values = resolveUrlTexts(callee.expression, context, seen);
      for (const argument of expression.arguments) {
        const parts = resolveUrlTexts(argument, context, seen);
        values = values.flatMap(value => parts.map(part => `${value}${part}`));
      }
      return [...new Set(values)];
    }
    if (
      ts.isIdentifier(callee) &&
      (callee.text === 'String' ||
        callee.text === 'encodeURIComponent' ||
        callee.text === 'decodeURIComponent') &&
      expression.arguments[0]
    ) {
      return resolveUrlTexts(expression.arguments[0], context, seen);
    }
  }
  return [''];
}

function isFetchLikeName(name: string): boolean {
  return (
    name === 'fetch' ||
    name === 'fetchFn' ||
    name === 'fetchImplementation' ||
    /^fetch[A-Z_]/u.test(name) ||
    name.endsWith('Fetch')
  );
}

function isFetchLikeCall(expression: ts.Expression): boolean {
  const callee = unwrapExpression(expression);
  if (ts.isIdentifier(callee)) return isFetchLikeName(callee.text);
  if (ts.isPropertyAccessExpression(callee)) return isFetchLikeName(callee.name.text);
  return false;
}

export function detectGenerationRequestViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
  imports: ImportBindings,
): AiCallBoundaryViolation[] {
  const checksUiRequests = file.startsWith('apps/renderer/');
  const checksProviderFetch = !isOwnedBy(file, PROVIDER_DIRECT_FETCH_OWNER_DIRECTORIES);
  if (!checksUiRequests && !checksProviderFetch) return [];

  const violations: AiCallBoundaryViolation[] = [];
  const context: UrlResolverContext = {
    constants: collectStringConstants(sourceFile),
    oneShotPathNames: imports.oneShotPathAliases,
  };
  const conversationEndpointPattern = new RegExp(
    `(?:^|/)${CONVERSATION_NEXT_ENDPOINT.replace(/^\//u, '').replaceAll('/', '\\/')}(?:$|[/?#])`,
    'u',
  );

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isFetchLikeCall(node.expression)) {
      const urlArgument = node.arguments[0];
      if (urlArgument) {
        const urlTexts = resolveUrlTexts(urlArgument, context);
        if (checksUiRequests) {
          const requestsOneShot = urlTexts.some(url => url.includes(ONE_SHOT_GENERATION_ENDPOINT));
          const requestsConversation = urlTexts.some(url => conversationEndpointPattern.test(url));
          const line = lineOfSliceNode(sourceFile, node, lineOffset);
          if (requestsOneShot && !file.startsWith(UI_ONE_SHOT_REQUEST_OWNER_DIRECTORY)) {
            violations.push(createViolation(
              AI_CALL_RULE_IDS.uiGenerationRequest,
              file,
              line,
              `界面端一次性生成接口请求只能出现在 ${UI_ONE_SHOT_REQUEST_OWNER_DIRECTORY}；请调用 @app/model-inference。`,
            ));
          }
          if (
            requestsConversation &&
            !UI_AGENT_RUN_REQUEST_OWNER_FILES.has(file)
          ) {
            violations.push(createViolation(
              AI_CALL_RULE_IDS.uiGenerationRequest,
              file,
              line,
              `界面端 /conversation/next 请求只能由 ${[...UI_AGENT_RUN_REQUEST_OWNER_FILES].join('、')} 发起；其它生成请求请改走统一入口。`,
            ));
          }
        }
        if (checksProviderFetch) {
          const matchedEndpoint = urlTexts
            .find(url => PROVIDER_MODEL_ENDPOINT_PATTERN.test(url));
          if (matchedEndpoint) {
            violations.push(createViolation(
              AI_CALL_RULE_IDS.directProviderFetch,
              file,
              lineOfSliceNode(sourceFile, node, lineOffset),
              `业务代码不得直接 fetch 供应商模型接口（${matchedEndpoint}）；请经对应出口实现调用。`,
            ));
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
