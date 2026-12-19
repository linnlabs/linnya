import { describe, expect, it } from 'vitest';
import { CommandApprovalPageSnapshotV1Schema } from '@app/schemas/commands';
import type { ToolCardPresentation } from '@linnya/plugin-host-contract/renderer/toolUi';
import type {
  CommandExecutionPresentationData,
  ShellCommandExecutionPresentationData,
} from '../definitions/commandExecutionPresentation';
import { projectCommandExecutionTitle } from './projectCommandExecutionPresentation';
import { resolveCommandExecutionDisplay } from './resolveCommandExecutionDisplay';

const DESCRIPTION = '渲染第三页';

const SOURCE: ShellCommandExecutionPresentationData = {
  kind: 'command_execution',
  source: 'shell',
  state: 'running',
  command: 'linnya-slides render --presentation deck-1',
  interactive: false,
  observation: '',
  incomplete: false,
  incompleteReasons: [],
};

describe('projectCommandExecutionTitle description titles', () => {
  it('有说明时每个结局都使用说明专用标题', () => {
    const cases: readonly {
      readonly overrides: Partial<ShellCommandExecutionPresentationData>;
      readonly key: string;
      readonly fallback: string;
    }[] = [
      {
        overrides: { state: 'starting' },
        key: 'conversation.tool.command.descriptionStarting',
        fallback: `Preparing: ${DESCRIPTION}`,
      },
      {
        overrides: { state: 'running' },
        key: 'conversation.tool.command.descriptionRunning',
        fallback: `In progress: ${DESCRIPTION}`,
      },
      {
        overrides: {
          state: 'completed',
          terminal: { outcome: 'exited', exitCode: 0, signal: null },
        },
        key: 'conversation.tool.command.descriptionCompleted',
        fallback: DESCRIPTION,
      },
      {
        overrides: {
          state: 'completed',
          terminal: { outcome: 'exited', exitCode: 1, signal: null },
        },
        key: 'conversation.tool.command.descriptionCompleted',
        fallback: DESCRIPTION,
      },
      {
        overrides: { state: 'rejected' },
        key: 'conversation.tool.command.descriptionRejected',
        fallback: `Did not run: ${DESCRIPTION}`,
      },
      {
        overrides: { state: 'failed' },
        key: 'conversation.tool.command.descriptionFailed',
        fallback: `Failed: ${DESCRIPTION}`,
      },
      {
        overrides: {
          state: 'completed',
          terminal: {
            outcome: 'terminated',
            reason: 'cancelled',
            exitCode: null,
            signal: 'SIGTERM',
          },
        },
        key: 'conversation.tool.command.descriptionCancelled',
        fallback: `Cancelled: ${DESCRIPTION}`,
      },
      {
        overrides: {
          state: 'completed',
          terminal: { outcome: 'terminated', reason: 'timed_out', exitCode: null, signal: null },
        },
        key: 'conversation.tool.command.descriptionTimedOut',
        fallback: `Timed out: ${DESCRIPTION}`,
      },
      {
        overrides: {
          state: 'completed',
          terminal: { outcome: 'terminated', reason: 'owner_ended', exitCode: null, signal: null },
        },
        key: 'conversation.tool.command.descriptionStopped',
        fallback: `Stopped: ${DESCRIPTION}`,
      },
    ];

    for (const value of cases) {
      expect(
        projectCommandExecutionTitle({
          ...SOURCE,
          description: DESCRIPTION,
          ...value.overrides,
        }).text,
      ).toEqual({
        key: value.key,
        fallback: value.fallback,
        params: { description: DESCRIPTION },
      });
    }
  });

  it('没有说明时保持原命令标题', () => {
    expect(projectCommandExecutionTitle(SOURCE).text).toEqual({
      key: 'conversation.tool.command.shellRunning',
      fallback: `Running command: ${SOURCE.command}`,
      params: { command: SOURCE.command },
    });
    expect(
      projectCommandExecutionTitle({
        ...SOURCE,
        state: 'completed',
        terminal: { outcome: 'exited', exitCode: 0, signal: null },
      }).text,
    ).toEqual({
      key: 'conversation.tool.command.shellCompleted',
      fallback: `Command completed: ${SOURCE.command}`,
      params: { command: SOURCE.command },
    });
  });
});

function approvalSnapshot(status: 'awaiting_reply' | 'processing', description?: string) {
  return CommandApprovalPageSnapshotV1Schema.parse({
    protocol_version: 1,
    kind: 'command_approval_page_snapshot',
    page_ticket: 'page-title-test',
    pending: [
      {
        protocol_version: 1,
        kind: 'command_approval_pending_projection',
        approval_request_id: 'command_approval_00000000-0000-4000-8000-000000000002',
        conversation_id: 'conversation-title-test',
        agent_run_id: 'run-title-test',
        origin_tool_call_id: 'call-title-test',
        command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000003',
        command: 'rm probe.txt',
        ...(description === undefined ? {} : { description }),
        cwd: '/tmp/title-test',
        reasons: [{ type: 'fixed_risk_rule', rule_id: 'delete.file', category: 'delete' }],
        available_choices: ['allow_once', 'deny'],
        requested_at_ms: 100,
        status,
      },
    ],
  });
}

function shellPresentation(
  command: string,
  description?: string,
): ToolCardPresentation<CommandExecutionPresentationData> {
  const data: ShellCommandExecutionPresentationData = {
    ...SOURCE,
    state: 'starting',
    command,
    ...(description === undefined ? {} : { description }),
  };
  return {
    uiKey: 'shell',
    status: 'loading',
    phase: 'start',
    data,
    title: projectCommandExecutionTitle(data),
  };
}

describe('resolveCommandExecutionDisplay approval titles', () => {
  it('审批说明使用说明专用标题，无说明保持原命令标题', () => {
    const identity = {
      conversationId: 'conversation-title-test',
      toolIdentity: { runId: 'run-title-test', toolCallId: 'call-title-test' },
    };
    expect(
      resolveCommandExecutionDisplay({
        presentation: shellPresentation('rm probe.txt', '删除探针文件'),
        ...identity,
        approvals: approvalSnapshot('awaiting_reply', '删除探针文件'),
      }).title.text,
    ).toEqual({
      key: 'conversation.tool.command.descriptionAwaitingApproval',
      fallback: 'Awaiting approval: 删除探针文件',
      params: { description: '删除探针文件' },
    });
    expect(
      resolveCommandExecutionDisplay({
        presentation: shellPresentation('rm probe.txt', '删除探针文件'),
        ...identity,
        approvals: approvalSnapshot('processing', '删除探针文件'),
      }).title.text,
    ).toEqual({
      key: 'conversation.tool.command.descriptionApprovalProcessing',
      fallback: 'Processing approval: 删除探针文件',
      params: { description: '删除探针文件' },
    });
    expect(
      resolveCommandExecutionDisplay({
        presentation: shellPresentation('rm probe.txt'),
        ...identity,
        approvals: approvalSnapshot('awaiting_reply'),
      }).title.text,
    ).toEqual({
      key: 'conversation.tool.command.shellAwaitingApproval',
      fallback: 'Awaiting approval: rm probe.txt',
      params: { command: 'rm probe.txt' },
    });
  });
});
