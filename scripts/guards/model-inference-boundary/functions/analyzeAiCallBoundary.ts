/**
 * AI 调用边界规则的纯函数分析。
 *
 * 输入是仓库相对路径与文件内容，输出可逐条报告的行号违规；不读文件系统。
 * 规则检测使用 TypeScript AST 与现有 import 解析能力，注释和普通说明字符串不会命中。
 */
import ts from 'typescript';
import { readSourceImports } from '../../../source-analysis/readSourceImports';
import { extractScriptSlices, unwrapExpression } from '../../shared-implementations/functions/foundationPrimitiveAst';
import {
  AI_CALL_RULE_IDS,
  AI_SDK_IMPORT_OWNER_DIRECTORIES,
  CONVERSATION_NEXT_ENDPOINT,
  ONE_SHOT_GENERATION_ENDPOINT,
  ONE_SHOT_GENERATION_PATH_SYMBOL,
  PLUGIN_INFERENCE_PORT_TYPE_NAME,
  PLUGIN_INFERENCE_TEXT_GENERATION_MEMBER,
  PROVIDER_DIRECT_FETCH_OWNER_DIRECTORIES,
  PROVIDER_MODEL_ENDPOINT_PATTERN,
  TEXT_GENERATION_PORT_FACTORY_NAMES,
  TEXT_GENERATION_PORT_METHOD_NAMES,
  TEXT_GENERATION_PORT_OWNERS,
  TEXT_GENERATION_PORT_TYPE_NAMES,
  UI_AGENT_RUN_REQUEST_OWNER_FILES,
  UI_ONE_SHOT_REQUEST_OWNER_DIRECTORY,
  type AiCallBoundaryRuleId,
  type AiCallLegacyRuleId,
} from '../definitions/aiCallBoundaryRules';
import type { AiCallLegacyAllowlistEntry } from '../definitions/aiCallLegacyAllowlist';

export interface AiCallSource {
  readonly file: string;
  readonly content: string;
}

export interface AiCallBoundaryViolation {
  readonly rule: AiCallBoundaryRuleId;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.vue', '.mjs', '.cjs']);

function normalize(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

function binaryExtension(filePath: string): string {
  const name = filePath.slice(filePath.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot);
}

function isOwnedBy(filePath: string, owners: readonly string[]): boolean {
  return owners.some(owner => filePath.startsWith(owner));
}

function createViolation(
  rule: AiCallBoundaryRuleId,
  file: string,
  line: number,
  detail: string,
): AiCallBoundaryViolation {
  return { rule, file, line, detail };
}

function lineOfSliceNode(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  lineOffset: number,
): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + lineOffset + 1;
}

interface ImportBindings {
  readonly factoryAliases: ReadonlyMap<string, string>;
  readonly typeAliases: ReadonlyMap<string, string>;
  readonly oneShotPathAliases: ReadonlySet<string>;
}

function memberNameText(name: ts.PropertyName | ts.BindingName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

function collectImportBindings(sourceFile: ts.SourceFile): ImportBindings {
  const factoryAliases = new Map<string, string>();
  const typeAliases = new Map<string, string>();
  const oneShotPathAliases = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const importedName = element.propertyName?.text ?? element.name.text;
          const localName = element.name.text;
          if (TEXT_GENERATION_PORT_FACTORY_NAMES.has(importedName)) {
            factoryAliases.set(localName, importedName);
          }
          if (
            TEXT_GENERATION_PORT_TYPE_NAMES.has(importedName) ||
            importedName === PLUGIN_INFERENCE_PORT_TYPE_NAME
          ) {
            typeAliases.set(localName, importedName);
          }
          if (importedName === ONE_SHOT_GENERATION_PATH_SYMBOL) {
            oneShotPathAliases.add(localName);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { factoryAliases, typeAliases, oneShotPathAliases };
}

interface LocalTypeInfo {
  readonly interfaces: ReadonlyMap<string, ReadonlyMap<string, ts.TypeNode>>;
  readonly aliases: ReadonlyMap<string, ts.TypeNode>;
}

function collectLocalTypeInfo(sourceFile: ts.SourceFile): LocalTypeInfo {
  const interfaces = new Map<string, Map<string, ts.TypeNode>>();
  const aliases = new Map<string, ts.TypeNode>();
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node)) {
      const existing = interfaces.get(node.name.text) ?? new Map<string, ts.TypeNode>();
      for (const member of node.members) {
        if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) continue;
        const memberName = memberNameText(member.name);
        if (memberName && member.type) existing.set(memberName, member.type);
      }
      interfaces.set(node.name.text, existing);
    } else if (ts.isTypeAliasDeclaration(node)) {
      aliases.set(node.name.text, node.type);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { interfaces, aliases };
}

function hasParameterPropertyModifier(parameter: ts.ParameterDeclaration): boolean {
  return parameter.modifiers?.some(modifier =>
    modifier.kind === ts.SyntaxKind.PrivateKeyword ||
    modifier.kind === ts.SyntaxKind.PublicKeyword ||
    modifier.kind === ts.SyntaxKind.ProtectedKeyword ||
    modifier.kind === ts.SyntaxKind.ReadonlyKeyword
  ) ?? false;
}

function collectClassFields(node: ts.ClassLikeDeclaration): Map<string, ts.TypeNode> {
  const fields = new Map<string, ts.TypeNode>();
  for (const member of node.members) {
    if (ts.isPropertyDeclaration(member) && member.type) {
      const name = memberNameText(member.name);
      if (name) fields.set(name, member.type);
    }
    if (ts.isConstructorDeclaration(member)) {
      for (const parameter of member.parameters) {
        if (!parameter.type || !hasParameterPropertyModifier(parameter)) continue;
        if (!ts.isIdentifier(parameter.name)) continue;
        fields.set(parameter.name.text, parameter.type);
      }
    }
  }
  return fields;
}

interface TypeAnalysisContext {
  readonly sourceFile: ts.SourceFile;
  readonly imports: ImportBindings;
  readonly localTypes: LocalTypeInfo;
}

type TypeReference = ts.TypeNode | string;

interface TypeScope {
  readonly values: Map<string, ts.TypeNode>;
  readonly classFields: Map<string, ts.TypeNode>;
}

function canonicalTypeName(name: string, context: TypeAnalysisContext): string {
  return context.imports.typeAliases.get(name) ?? name;
}

function entityNameText(name: ts.EntityName): string {
  return ts.isIdentifier(name) ? name.text : name.getText();
}

function literalTypeIncludes(node: ts.TypeNode, expected: string): boolean {
  if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) {
    return node.literal.text === expected;
  }
  if (ts.isUnionTypeNode(node)) {
    return node.types.some(part => literalTypeIncludes(part, expected));
  }
  return false;
}

function resolveMemberType(
  reference: TypeReference | null,
  memberName: string,
  context: TypeAnalysisContext,
  seen: Set<string>,
): TypeReference | null {
  if (reference === null) return null;
  if (typeof reference === 'string') {
    const canonical = canonicalTypeName(reference, context);
    if (
      canonical === PLUGIN_INFERENCE_PORT_TYPE_NAME &&
      memberName === PLUGIN_INFERENCE_TEXT_GENERATION_MEMBER
    ) {
      return 'TextGenerationPort';
    }
    return null;
  }
  if (ts.isParenthesizedTypeNode(reference)) {
    return resolveMemberType(reference.type, memberName, context, seen);
  }
  if (ts.isUnionTypeNode(reference)) {
    for (const part of reference.types) {
      const resolved = resolveMemberType(part, memberName, context, seen);
      if (resolved) return resolved;
    }
    return null;
  }
  if (ts.isIntersectionTypeNode(reference)) {
    for (const part of reference.types) {
      const resolved = resolveMemberType(part, memberName, context, seen);
      if (resolved) return resolved;
    }
    return null;
  }
  if (ts.isTypeLiteralNode(reference)) {
    for (const member of reference.members) {
      if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) continue;
      if (memberNameText(member.name) !== memberName) continue;
      return member.type ?? null;
    }
    return null;
  }
  if (!ts.isTypeReferenceNode(reference)) return null;
  const rawName = entityNameText(reference.typeName);
  const canonical = canonicalTypeName(rawName, context);
  if (seen.has(canonical)) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(canonical);

  const alias = context.localTypes.aliases.get(rawName) ?? context.localTypes.aliases.get(canonical);
  if (alias) return resolveMemberType(alias, memberName, context, nextSeen);
  const localInterface =
    context.localTypes.interfaces.get(rawName) ?? context.localTypes.interfaces.get(canonical);
  if (localInterface) return localInterface.get(memberName) ?? null;
  if (
    canonical === PLUGIN_INFERENCE_PORT_TYPE_NAME &&
    memberName === PLUGIN_INFERENCE_TEXT_GENERATION_MEMBER
  ) {
    return 'TextGenerationPort';
  }
  if (canonical === 'Pick' || canonical === 'Readonly' || canonical === 'Partial' || canonical === 'Required') {
    const target = reference.typeArguments?.[0];
    if (!target) return null;
    if (canonical === 'Pick') {
      const keys = reference.typeArguments?.[1];
      if (!keys || !literalTypeIncludes(keys, memberName)) return null;
    }
    return resolveMemberType(target, memberName, context, nextSeen);
  }
  return null;
}

function typeContainsTextGenerationPort(
  reference: TypeReference | null,
  context: TypeAnalysisContext,
  seen: Set<string>,
): boolean {
  if (reference === null) return false;
  if (typeof reference === 'string') {
    return TEXT_GENERATION_PORT_TYPE_NAMES.has(canonicalTypeName(reference, context));
  }
  if (ts.isParenthesizedTypeNode(reference)) {
    return typeContainsTextGenerationPort(reference.type, context, seen);
  }
  if (ts.isTypeOperatorNode(reference)) {
    return typeContainsTextGenerationPort(reference.type, context, seen);
  }
  if (ts.isUnionTypeNode(reference) || ts.isIntersectionTypeNode(reference)) {
    return reference.types.some(part => typeContainsTextGenerationPort(part, context, seen));
  }
  if (!ts.isTypeReferenceNode(reference)) return false;
  const rawName = entityNameText(reference.typeName);
  const canonical = canonicalTypeName(rawName, context);
  if (TEXT_GENERATION_PORT_TYPE_NAMES.has(canonical)) return true;
  if (seen.has(canonical)) return false;
  const nextSeen = new Set(seen);
  nextSeen.add(canonical);
  const alias = context.localTypes.aliases.get(rawName) ?? context.localTypes.aliases.get(canonical);
  if (alias) return typeContainsTextGenerationPort(alias, context, nextSeen);
  if (canonical === 'Pick' || canonical === 'Readonly' || canonical === 'Partial' || canonical === 'Required') {
    const target = reference.typeArguments?.[0];
    return target ? typeContainsTextGenerationPort(target, context, nextSeen) : false;
  }
  return false;
}

function resolveReturnType(
  reference: TypeReference | null,
  context: TypeAnalysisContext,
): TypeReference | null {
  if (reference === null || typeof reference === 'string') return null;
  if (ts.isParenthesizedTypeNode(reference)) return resolveReturnType(reference.type, context);
  if (ts.isFunctionTypeNode(reference)) return reference.type;
  if (ts.isTypeReferenceNode(reference)) {
    const rawName = entityNameText(reference.typeName);
    const canonical = canonicalTypeName(rawName, context);
    const alias = context.localTypes.aliases.get(rawName) ?? context.localTypes.aliases.get(canonical);
    return alias ? resolveReturnType(alias, context) : null;
  }
  return null;
}

function inferExpressionType(
  input: ts.Expression,
  scope: TypeScope,
  context: TypeAnalysisContext,
): TypeReference | null {
  const node = unwrapExpression(input);
  if (ts.isIdentifier(node)) return scope.values.get(node.text) ?? null;
  if (ts.isPropertyAccessExpression(node)) {
    const base = unwrapExpression(node.expression);
    if (base.kind === ts.SyntaxKind.ThisKeyword) return scope.classFields.get(node.name.text) ?? null;
    const baseType = inferExpressionType(node.expression, scope, context);
    if (!baseType) return null;
    return resolveMemberType(baseType, node.name.text, context, new Set());
  }
  if (ts.isCallExpression(node)) {
    const calleeType = inferExpressionType(node.expression, scope, context);
    return resolveReturnType(calleeType, context);
  }
  return null;
}

function isFunctionWithBody(
  node: ts.Node,
): node is ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration | ts.ConstructorDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function detectTextGenerationPortViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
): AiCallBoundaryViolation[] {
  const violations: AiCallBoundaryViolation[] = [];
  const imports = collectImportBindings(sourceFile);
  const context: TypeAnalysisContext = {
    sourceFile,
    imports,
    localTypes: collectLocalTypeInfo(sourceFile),
  };
  const rootScope: TypeScope = { values: new Map(), classFields: new Map() };

  const visit = (node: ts.Node, scope: TypeScope): void => {
    if (ts.isClassLike(node)) {
      const classScope: TypeScope = {
        values: new Map(scope.values),
        classFields: collectClassFields(node),
      };
      for (const member of node.members) visit(member, classScope);
      return;
    }
    if (isFunctionWithBody(node)) {
      const functionScope: TypeScope = {
        values: new Map(scope.values),
        classFields: scope.classFields,
      };
      for (const parameter of node.parameters) {
        if (parameter.type && ts.isIdentifier(parameter.name)) {
          functionScope.values.set(parameter.name.text, parameter.type);
        }
        if (parameter.initializer) visit(parameter.initializer, functionScope);
      }
      if (node.body) visit(node.body, functionScope);
      return;
    }
    if (ts.isBlock(node)) {
      const blockScope: TypeScope = {
        values: new Map(scope.values),
        classFields: scope.classFields,
      };
      for (const statement of node.statements) visit(statement, blockScope);
      return;
    }
    if (ts.isVariableDeclaration(node)) {
      if (ts.isIdentifier(node.name) && node.type) {
        scope.values.set(node.name.text, node.type);
      }
      ts.forEachChild(node, child => visit(child, scope));
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      let factoryName: string | undefined;
      if (ts.isIdentifier(callee)) {
        factoryName = imports.factoryAliases.get(callee.text) ?? callee.text;
      } else if (ts.isPropertyAccessExpression(callee)) {
        factoryName = callee.name.text;
      }
      if (factoryName && TEXT_GENERATION_PORT_FACTORY_NAMES.has(factoryName)) {
        violations.push(createViolation(
          AI_CALL_RULE_IDS.textGenerationPort,
          file,
          lineOfSliceNode(sourceFile, node, lineOffset),
          `业务代码不得直接取得文字生成端口（${factoryName}）；只能在一次性执行器、推理适配器或 Agent 运行时装配处取得。`,
        ));
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        TEXT_GENERATION_PORT_METHOD_NAMES.has(callee.name.text)
      ) {
        const receiverType = inferExpressionType(callee.expression, scope, context);
        if (typeContainsTextGenerationPort(receiverType, context, new Set())) {
          violations.push(createViolation(
            AI_CALL_RULE_IDS.textGenerationPort,
            file,
            lineOfSliceNode(sourceFile, node, lineOffset),
            `业务代码不得直接调用文字生成端口（${callee.name.text}）；请走一次性入口或保留为存量迁移项。`,
          ));
        }
      }
    }
    ts.forEachChild(node, child => visit(child, scope));
  };

  visit(sourceFile, rootScope);
  return violations;
}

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

function detectUiGenerationRequestViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
): AiCallBoundaryViolation[] {
  if (!file.startsWith('apps/renderer/')) return [];
  const violations: AiCallBoundaryViolation[] = [];
  const imports = collectImportBindings(sourceFile);
  const constants = collectStringConstants(sourceFile);
  const context: UrlResolverContext = {
    constants,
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
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

function detectDirectProviderFetchViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
): AiCallBoundaryViolation[] {
  if (isOwnedBy(file, PROVIDER_DIRECT_FETCH_OWNER_DIRECTORIES)) return [];
  const violations: AiCallBoundaryViolation[] = [];
  const imports = collectImportBindings(sourceFile);
  const context: UrlResolverContext = {
    constants: collectStringConstants(sourceFile),
    oneShotPathNames: imports.oneShotPathAliases,
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isFetchLikeCall(node.expression)) {
      const urlArgument = node.arguments[0];
      if (urlArgument) {
        const matchedEndpoint = resolveUrlTexts(urlArgument, context)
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
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

export function analyzeAiCallBoundaryFile(
  filePath: string,
  content: string,
): AiCallBoundaryViolation[] {
  const file = normalize(filePath);
  if (!SCRIPT_EXTENSIONS.has(binaryExtension(file))) return [];
  const violations: AiCallBoundaryViolation[] = [];
  const { slices } = extractScriptSlices(file, content);
  for (const slice of slices) {
    const sourceFile = ts.createSourceFile(
      file,
      slice.code,
      ts.ScriptTarget.Latest,
      true,
      slice.scriptKind,
    );
    if (!isOwnedBy(file, TEXT_GENERATION_PORT_OWNERS)) {
      violations.push(...detectTextGenerationPortViolations(file, sourceFile, slice.lineOffset));
    }
    violations.push(...detectUiGenerationRequestViolations(file, sourceFile, slice.lineOffset));
    violations.push(...detectDirectProviderFetchViolations(file, sourceFile, slice.lineOffset));
  }
  return violations.sort((left, right) =>
    left.line - right.line || left.rule.localeCompare(right.rule, 'en')
  );
}

/** INFERENCE-04：Provider SDK 只能由 Host capability 与正式 adapter package 导入。 */
export function findAiSdkImportViolations(
  filePath: string,
  content: string,
): AiCallBoundaryViolation[] {
  const file = normalize(filePath);
  if (!SCRIPT_EXTENSIONS.has(binaryExtension(file))) return [];
  if (isOwnedBy(file, AI_SDK_IMPORT_OWNER_DIRECTORIES)) return [];
  return readSourceImports(file, content)
    .filter(entry => entry.specifier === 'ai' || entry.specifier.startsWith('@ai-sdk/'))
    .map(entry => createViolation(
      AI_CALL_RULE_IDS.sdkImport,
      file,
      entry.line,
      'Vercel AI SDK 只能由 Linnya Host ai-sdk capability 或正式 provider adapter package 导入。',
    ));
}

function entryKey(rule: AiCallLegacyRuleId, file: string): string {
  return `${rule}\t${file}`;
}

/**
 * 校验规则命中与只减不增存量名单：名单外新增、超出基线、过期条目和未收紧的减少都失败。
 */
export function evaluateAiCallBoundary(
  sources: readonly AiCallSource[],
  allowlist: readonly AiCallLegacyAllowlistEntry[],
): AiCallBoundaryViolation[] {
  const normalizedSources = sources.map(source => ({
    file: normalize(source.file),
    content: source.content,
  }));
  const files = new Set(normalizedSources.map(source => source.file));
  const hitsByKey = new Map<string, AiCallBoundaryViolation[]>();
  for (const source of normalizedSources) {
    for (const hit of analyzeAiCallBoundaryFile(source.file, source.content)) {
      if (hit.rule === AI_CALL_RULE_IDS.sdkImport) continue;
      const key = entryKey(hit.rule, hit.file);
      const hits = hitsByKey.get(key) ?? [];
      hits.push(hit);
      hitsByKey.set(key, hits);
    }
  }

  const entriesByKey = new Map<string, AiCallLegacyAllowlistEntry>();
  for (const entry of allowlist) {
    entriesByKey.set(entryKey(entry.rule, normalize(entry.file)), entry);
  }

  const violations: AiCallBoundaryViolation[] = [];
  for (const [key, hits] of hitsByKey) {
    const entry = entriesByKey.get(key);
    if (!entry) {
      violations.push(...hits.map(hit => createViolation(
        hit.rule,
        hit.file,
        hit.line,
        `${hit.detail} 该文件与规则未登记在存量名单。`,
      )));
      continue;
    }
    if (hits.length > entry.count) {
      violations.push(...hits.slice(entry.count).map(hit => createViolation(
        hit.rule,
        hit.file,
        hit.line,
        `${hit.detail} 超出存量基线（基线 ${entry.count} 处，当前 ${hits.length} 处）；只减不增。`,
      )));
    }
  }

  for (const entry of allowlist) {
    const file = normalize(entry.file);
    const key = entryKey(entry.rule, file);
    if (!files.has(file)) {
      violations.push(createViolation(
        entry.rule,
        file,
        1,
        '存量名单条目已过期：文件不存在，请从 aiCallLegacyAllowlist.ts 删除该条。',
      ));
      continue;
    }
    const hits = hitsByKey.get(key) ?? [];
    if (hits.length === 0) {
      violations.push(createViolation(
        entry.rule,
        file,
        1,
        '存量名单条目已过期：不再命中该规则，请从 aiCallLegacyAllowlist.ts 删除该条。',
      ));
      continue;
    }
    if (hits.length < entry.count) {
      violations.push(createViolation(
        entry.rule,
        file,
        1,
        `存量命中已减少：基线 count=${entry.count}，当前 ${hits.length}；请把 count 收紧为 ${hits.length} 或删除该条。`,
      ));
    }
  }

  return violations.sort((left, right) =>
    left.file.localeCompare(right.file, 'en') ||
    left.line - right.line ||
    left.rule.localeCompare(right.rule, 'en')
  );
}
