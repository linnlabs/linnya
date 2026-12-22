/**
 * INFERENCE-28：原始文字端口的创建检测。
 *
 * 只看谁创建端口，不看谁调用 generate。能从别处拿到的只有受管端口，请求类型已要求写明用途，用量由 Host 记录。
 */
import ts from 'typescript';
import { AI_CALL_RULE_IDS, TEXT_GENERATION_PORT_FACTORY_NAMES } from '../definitions/aiCallBoundaryRules';
import { unwrapExpression } from '../../shared-implementations/functions/foundationPrimitiveAst';
import {
  createViolation,
  lineOfSliceNode,
  type AiCallBoundaryViolation,
  type ImportBindings,
} from './aiCallBoundarySource';

export function detectTextGenerationPortViolations(
  file: string,
  sourceFile: ts.SourceFile,
  lineOffset: number,
  imports: ImportBindings,
): AiCallBoundaryViolation[] {
  const violations: AiCallBoundaryViolation[] = [];
  const visit = (node: ts.Node): void => {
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
          `业务代码不得创建原始文字端口（${factoryName}），它不记用量。一问一答用 runOneShot，自带批次和重试的任务用 createMeteredTextGenerationPort 或插件推理端口。`,
        ));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
