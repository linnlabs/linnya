import { createChildRunDeliveryReader, DocumentObservationUnavailableError } from '@plugin/backend/childRunDelivery';
import { RunInputQuoteError } from '@plugin/backend/runInputQuote';
import { executeResearchCommand } from '../../decision-research';
import type { BackendPluginCliContribution } from '@plugin/backend/pluginCli';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { ZodError } from 'zod';
import { parseDecisionCli, parseDecisionFilePayload } from '../functions/parseDecisionCli';
import { executeDecisionCommand } from './executeDecisionCommand';
import { DecisionFailure, writeDecisionArtifact } from '../../decision-record';
import { readDecisionInputFile } from '../adapters/readDecisionInputFile';
import { readReportProvenance } from '../adapters/readReportProvenance';

interface DecisionHostContext {
  readonly databaseService: { getDb(): PluginSqliteDatabasePort };
}

function readHostContext(value: unknown): DecisionHostContext {
  if (typeof value !== 'object' || value === null) throw new Error('Decision CLI requires a project context.');
  const databaseService: unknown = Reflect.get(value, 'databaseService');
  if (!isDatabaseService(databaseService)) throw new Error('Decision CLI requires the workspace database.');
  return { databaseService };
}

function isDatabaseService(value: unknown): value is DecisionHostContext['databaseService'] {
  return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'getDb') === 'function';
}

export const decisionPluginCli: BackendPluginCliContribution = {
  prepare({ argv, conversationRoot }) {
    let command;
    try { command = parseDecisionCli(argv); }
    catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Invalid arguments.';
      return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${message}\n` } };
    }
    if (command.kind === 'help') {
      return { status: 'completed', result: { exitCode: 0, stdout: command.text, stderr: '' } };
    }
    return {
      status: 'ready',
      plan: {
        ...(command.kind === 'file' && { inputFiles: [{ option: '--input', path: command.filePath }] }),
        access: {
          internalDataAccess: 'required',
          conversationFiles: command.kind === 'read' || command.kind === 'list' || command.kind === 'simulate' || command.kind === 'compare' || command.kind === 'check' ? 'none' : 'write',
          externalFiles: 'denied', network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
        },
        async execute(context) {
          context.signal.throwIfAborted();
          const host = readHostContext(context.hostContext);
          // 事务内没有 await；取消检查在提交前，成功提交后交付真实结果。
          try {
            if (!context.conversationId) throw new DecisionFailure('invalid_model', 'This Host does not provide the calling conversation identity. Restart with the updated Host.');
            const database = host.databaseService.getDb();
            const projectId = context.projectId;
            if (!projectId) throw new DecisionFailure('invalid_model', 'The Host did not provide a conversation project. This prototype requires a project and the updated Host bridge.');
            const resolved = command.kind === 'file'
              ? parseDecisionFilePayload(command, await readDecisionInputFile(conversationRoot, command.filePath, context.signal))
              : command;
            context.signal.throwIfAborted();
            let output: unknown;
            if (resolved.kind === 'research_prepare' || resolved.kind === 'research_read' || resolved.kind === 'research_receive' || resolved.kind === 'research_list') {
              const runId = context.agentRunId;
              if (typeof runId !== 'string' || !runId) throw new DecisionFailure('invalid_model', 'Managed research requires an active Agent run.');
              output = await executeResearchCommand(resolved, {
                db: database, projectId, conversationId: context.conversationId, runId,
                reader: await createChildRunDeliveryReader(context), signal: context.signal,
              });
            } else {
              const provenance = resolved.kind === 'action_resolve'
                ? await readReportProvenance(context, resolved.resolution.sourceQuote)
                : resolved.kind === 'action_withdraw' ? await readReportProvenance(context, resolved.withdrawal.sourceQuote)
                  : resolved.kind === 'action_progress' ? await readReportProvenance(context, resolved.progress.sourceQuote)
                    : resolved.kind === 'action_review' ? await readReportProvenance(context, resolved.review.sourceQuote) : undefined;
              context.signal.throwIfAborted();
              const result = executeDecisionCommand(resolved, database, projectId, provenance);
              output = typeof result === 'object' && result !== null && 'kind' in result && (result.kind === 'decision_report' || result.kind === 'decision_delivery')
                ? await writeDecisionArtifact(conversationRoot, result, context.signal) : result;
            }
            return { exitCode: 0, stdout: `${JSON.stringify(output)}\n`, stderr: '' };
          } catch (error: unknown) {
            if (error instanceof ZodError || error instanceof SyntaxError) {
              return { exitCode: 2, stdout: '', stderr: `decision.invalid_input: ${error.message}\n` };
            }
            if (error instanceof DocumentObservationUnavailableError) {
              return { exitCode: 3, stdout: '', stderr: `decision.not_found: ${error.message}\n` };
            }
            if (error instanceof RunInputQuoteError) {
              return { exitCode: 3, stdout: '', stderr: `decision.input_quote_${error.code}: ${error.message}\n` };
            }
            if (!(error instanceof DecisionFailure)) throw error;
            return { exitCode: 3, stdout: '', stderr: `decision.${error.code}: ${error.message}\n` };
          }
        },
      },
    };
  },
};
