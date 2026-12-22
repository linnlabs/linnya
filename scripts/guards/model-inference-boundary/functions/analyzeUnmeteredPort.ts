/**
 * INFERENCE-28：不记用量的原始模型端口的创建检测。
 *
 * 只看谁创建端口，不看谁发起请求。能从别处拿到的只有受管端口，请求类型已要求写明用途，用量由 Host 记录。
 */
import ts from 'typescript';
import { AI_CALL_RULE_IDS, UNMETERED_PORT_OWNERS } from '../definitions/aiCallBoundaryRules';
import { unwrapExpression } from '../../shared-implementations/functions/foundationPrimitiveAst';
import {
  createViolation,
  isOwnedBy,
  lineOfSliceNode,
  type AiCallBoundaryViolation,
  type ImportBindings,
} from './aiCallBoundarySource';

export function detectUnmeteredPortViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
  imports: ImportBindings,
): AiCallBoundaryViolation[] {
  const violations: AiCallBoundaryViolation[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = unwrapExpression(node.expression);
      let factoryName: string | undefined;
      if (ts.isIdentifier(callee)) {
        factoryName = imports.factoryAliases.get(callee.text) ?? callee.text;
      } else if (ts.isPropertyAccessExpression(callee)) {
        factoryName = callee.name.text;
      }
      const owners = factoryName === undefined ? undefined : UNMETERED_PORT_OWNERS.get(factoryName);
      if (owners && !isOwnedBy(file, owners)) {
        violations.push(createViolation(
          AI_CALL_RULE_IDS.unmeteredPort,
          file,
          lineOfSliceNode(sourceFile, node, lineOffset),
          `业务代码不得创建原始模型端口（${factoryName}），它不记用量。一问一答用 runOneShot，其他请求用宿主注入的受管端口（createMetered… 创建）或插件推理端口。`,
        ));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
