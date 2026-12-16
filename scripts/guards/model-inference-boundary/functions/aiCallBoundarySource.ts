/**
 * AI 调用边界分析的源文件模型与共享 AST 读取。
 *
 * 违规结构、路径归一化和导入绑定由各规则检测器共用，避免同一份 AST 被重复扫描。
 */
import ts from 'typescript';
import {
  ONE_SHOT_GENERATION_PATH_SYMBOL,
  PLUGIN_INFERENCE_PORT_TYPE_NAME,
  TEXT_GENERATION_PORT_FACTORY_NAMES,
  TEXT_GENERATION_PORT_TYPE_NAMES,
  type AiCallBoundaryRuleId,
} from '../definitions/aiCallBoundaryRules';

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

export function normalize(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

export function binaryExtension(filePath: string): string {
  const name = filePath.slice(filePath.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot);
}

export function isOwnedBy(filePath: string, owners: readonly string[]): boolean {
  return owners.some(owner => filePath.startsWith(owner));
}

export function createViolation(
  rule: AiCallBoundaryRuleId,
  file: string,
  line: number,
  detail: string,
): AiCallBoundaryViolation {
  return { rule, file, line, detail };
}

export function lineOfSliceNode(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  lineOffset: number,
): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + lineOffset + 1;
}

export interface ImportBindings {
  readonly factoryAliases: ReadonlyMap<string, string>;
  readonly typeAliases: ReadonlyMap<string, string>;
  readonly oneShotPathAliases: ReadonlySet<string>;
}

export function collectImportBindings(sourceFile: ts.SourceFile): ImportBindings {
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
