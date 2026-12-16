/**
 * INFERENCE-28：文字生成端口的类型识别与调用检测。
 *
 * 按导入符号和 TypeScript 类型声明判断接收者是否文字端口，不按变量名猜测。
 */
import ts from 'typescript';
import {
  AI_CALL_RULE_IDS,
  PLUGIN_INFERENCE_PORT_TYPE_NAME,
  PLUGIN_INFERENCE_TEXT_GENERATION_MEMBER,
  TEXT_GENERATION_PORT_FACTORY_NAMES,
  TEXT_GENERATION_PORT_METHOD_NAMES,
  TEXT_GENERATION_PORT_TYPE_NAMES,
} from '../definitions/aiCallBoundaryRules';
import { unwrapExpression } from '../../shared-implementations/functions/foundationPrimitiveAst';
import {
  createViolation,
  lineOfSliceNode,
  type AiCallBoundaryViolation,
  type ImportBindings,
} from './aiCallBoundarySource';

const BUILTIN_TYPE_WRAPPER_NAMES: ReadonlySet<string> = new Set([
  'Pick',
  'Readonly',
  'Partial',
  'Required',
]);

function memberNameText(name: ts.PropertyName | ts.BindingName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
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
  if (ts.isUnionTypeNode(reference) || ts.isIntersectionTypeNode(reference)) {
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
  if (BUILTIN_TYPE_WRAPPER_NAMES.has(canonical)) {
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
  if (BUILTIN_TYPE_WRAPPER_NAMES.has(canonical)) {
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

export function detectTextGenerationPortViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
  imports: ImportBindings,
): AiCallBoundaryViolation[] {
  const violations: AiCallBoundaryViolation[] = [];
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
