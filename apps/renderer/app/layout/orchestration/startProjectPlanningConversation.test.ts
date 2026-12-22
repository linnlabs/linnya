import { describe, expect, it, vi } from 'vitest';
import {
  PROJECT_PLANNING_AGENT_CHOICE_ID,
  startProjectPlanningConversation,
  type StartProjectPlanningConversationInput,
} from './startProjectPlanningConversation';

function createInput(description: string) {
  const calls: string[] = [];
  const send = vi.fn<StartProjectPlanningConversationInput['send']>(async () => {
    calls.push('send');
    return true;
  });
  const chooseAgent = vi.fn(async () => {
    calls.push('chooseAgent');
  });
  const input: StartProjectPlanningConversationInput = {
    project: { id: 'project-1', name: 'Demo', description },
    openProjectWorkspace: vi.fn(async () => {
      calls.push('openProjectWorkspace');
      return true;
    }),
    chooseAgent,
    send,
    resolveInitialMessage: (key, params) => `${key}:${JSON.stringify(params)}`,
  };
  return { input, calls, send, chooseAgent };
}

describe('startProjectPlanningConversation', () => {
  it('binds the agent to a fresh project conversation before the first message', async () => {
    const { input, calls, chooseAgent } = createInput('');

    await expect(startProjectPlanningConversation(input)).resolves.toBe(true);

    expect(calls).toEqual(['openProjectWorkspace', 'chooseAgent', 'send']);
    expect(input.openProjectWorkspace).toHaveBeenCalledWith('project-1');
    expect(chooseAgent).toHaveBeenCalledWith(PROJECT_PLANNING_AGENT_CHOICE_ID);
  });

  it('sends a short visible message and passes project metadata', async () => {
    const { input, send } = createInput('  Reduce churn  ');

    await startProjectPlanningConversation(input);

    expect(send).toHaveBeenCalledWith(
      'layout.projectPlanning.initialMessageWithDescription:{"projectName":"Demo","projectDescription":"Reduce churn"}',
      { id: 'project-1', name: 'Demo', description: 'Reduce churn' },
      expect.any(Function),
    );
  });

  it('omits the description clause when the project has none', async () => {
    const { input, send } = createInput('   ');

    await startProjectPlanningConversation(input);

    expect(send.mock.calls[0]?.[0]).toBe('layout.projectPlanning.initialMessage:{"projectName":"Demo"}');
  });

  it('does not send when the agent cannot be persisted', async () => {
    const { input, send, chooseAgent } = createInput('');
    chooseAgent.mockRejectedValueOnce(new Error('persist failed'));

    await expect(startProjectPlanningConversation(input)).rejects.toThrow('persist failed');

    expect(send).not.toHaveBeenCalled();
  });

  it('reports planning as started once the first message is accepted, without waiting for the reply to finish', async () => {
    const { input, send } = createInput('');
    // 回复一直没写完：发送的返回值迟迟不来。
    send.mockImplementationOnce((_text, _project, onAccepted) => {
      onAccepted();
      return new Promise<boolean>(() => undefined);
    });

    await expect(startProjectPlanningConversation(input)).resolves.toBe(true);
  });

  it('reports planning as not started when the turn ends without the message being accepted', async () => {
    const { input, send } = createInput('');
    send.mockResolvedValueOnce(false);

    await expect(startProjectPlanningConversation(input)).resolves.toBe(false);
  });

  it('passes a send failure on to the caller', async () => {
    const { input, send } = createInput('');
    send.mockRejectedValueOnce(new Error('send failed'));

    await expect(startProjectPlanningConversation(input)).rejects.toThrow('send failed');
  });
});
