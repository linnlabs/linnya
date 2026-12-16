/**
 * AI 调用边界规则的入口：脚本切片、规则分派与 Provider SDK 导入检查。
 *
 * 输入是仓库相对路径与文件内容，输出可逐条报告的行号违规；不读文件系统。
 * 规则检测使用 TypeScript AST 与现有 import 解析能力，注释和普通说明字符串不会命中。
 */
import ts from 'typescript';
import { readSourceImports } from '../../../source-analysis/readSourceImports';
import { extractScriptSlices } from '../../shared-implementations/functions/foundationPrimitiveAst';
import {
  AI_CALL_RULE_IDS,
  AI_SDK_IMPORT_OWNER_DIRECTORIES,
  TEXT_GENERATION_PORT_OWNERS,
} from '../definitions/aiCallBoundaryRules';
import {
  binaryExtension,
  collectImportBindings,
  createViolation,
  isOwnedBy,
  normalize,
  type AiCallBoundaryViolation,
} from './aiCallBoundarySource';
import { detectGenerationRequestViolations } from './analyzeGenerationRequests';
import { detectTextGenerationPortViolations } from './analyzeTextGenerationPort';

export type {
  AiCallBoundaryViolation,
  AiCallSource,
} from './aiCallBoundarySource';

const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.vue', '.mjs', '.cjs']);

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
    const imports = collectImportBindings(sourceFile);
    if (!isOwnedBy(file, TEXT_GENERATION_PORT_OWNERS)) {
      violations.push(...detectTextGenerationPortViolations(file, sourceFile, slice.lineOffset, imports));
    }
    violations.push(...detectGenerationRequestViolations(file, sourceFile, slice.lineOffset, imports));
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
