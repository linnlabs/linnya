import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ref } from 'vue';

import {
  clearRendererInteractiveToolPortForTest,
  concludeInteractiveToolInteraction,
  registerRendererInteractiveToolPort,
} from './interactiveTool';
import {
  clearRendererDocumentMutationHandlersForTest,
  notifyRendererDocumentMutationHandlers,
  registerRendererDocumentMutationHandler,
} from './documentMutationPort';
import {
  clearRendererToolRefreshHandlersForTest,
  registerRendererToolRefreshHandler,
  useRegisteredRendererToolRefreshTriggers,
} from './toolRefreshPort';
import {
  addComposerReference,
  clearRendererComposerCommandPortForTest,
  registerRendererComposerCommandPort,
  removeComposerReference,
} from './composerCommandPort';
import {
  clearRendererConversationSubrunInvocationPortForTest,
  registerRendererConversationSubrunInvocationPort,
  startConversationSubruns,
} from './conversationSubrunInvocationPort';
import {
  clearRendererWindowPastePortForTest,
  registerRendererWindowPastePort,
  triggerPaste,
} from './windowPaste';

describe('renderer SDK ports', () => {
  beforeEach(() => {
    clearRendererInteractiveToolPortForTest();
    clearRendererDocumentMutationHandlersForTest();
    clearRendererToolRefreshHandlersForTest();
    clearRendererComposerCommandPortForTest();
    clearRendererConversationSubrunInvocationPortForTest();
    clearRendererWindowPastePortForTest();
  });

  it('fails fast when composer command port is not registered', () => {
    expect(() => addComposerReference({
      text: 'Node A',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toThrow(/composer command port 尚未注册/);
  });

  it('forwards composer reference commands and returns the generated reference id', () => {
    const addReference = vi.fn(() => 'reference-1');
    const removeReference = vi.fn();
    registerRendererComposerCommandPort({ addReference, removeReference, focusInput: async () => true });

    const input = {
      text: 'Node A',
      pluginId: 'fixture-plugin',
      kind: 'node',
      uri: 'linnya://fixture-plugin/document-1#node/node-a',
    };
    expect(addComposerReference(input)).toBe('reference-1');
    removeComposerReference('reference-1');

    expect(addReference).toHaveBeenCalledWith(input);
    expect(removeReference).toHaveBeenCalledWith('reference-1');
  });

  it('rejects duplicate composer command port registration', () => {
    const port = {
      addReference: vi.fn(() => 'reference-1'),
      removeReference: vi.fn(),
      focusInput: async () => true,
    };
    registerRendererComposerCommandPort(port);

    expect(() => registerRendererComposerCommandPort(port)).toThrow(/重复注册/);
  });

  it('releases composer command port via its disposer and ignores stale disposers', () => {
    const firstPort = {
      addReference: vi.fn(() => 'first-ref'),
      removeReference: vi.fn(),
      focusInput: async () => true,
    };
    const secondPort = {
      addReference: vi.fn(() => 'second-ref'),
      removeReference: vi.fn(),
      focusInput: async () => false,
    };
    const disposeFirst = registerRendererComposerCommandPort(firstPort);
    disposeFirst();

    expect(() => addComposerReference({
      text: 'Node A',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toThrow(/composer command port 尚未注册/);

    const disposeSecond = registerRendererComposerCommandPort(secondPort);
    // 旧 disposer 重复调用不得影响已接管的新端口。
    disposeFirst();
    expect(addComposerReference({
      text: 'Node B',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toBe('second-ref');

    disposeSecond();
  });

  it('rejects duplicate subrun invocation port registration and releases via disposer', () => {
    const firstStart = vi.fn(() => ({ runId: 'run-1', completion: Promise.resolve(), cancel: vi.fn() }));
    const secondStart = vi.fn(() => ({ runId: 'run-2', completion: Promise.resolve(), cancel: vi.fn() }));
    const disposeFirst = registerRendererConversationSubrunInvocationPort({ start: firstStart });

    expect(() => registerRendererConversationSubrunInvocationPort({ start: secondStart })).toThrow(/重复注册/);

    disposeFirst();
    const disposeSecond = registerRendererConversationSubrunInvocationPort({ start: secondStart });
    disposeFirst();
    const handle = startConversationSubruns({
      pluginId: 'fixture-plugin',
      workerId: 'item-research',
      prompt: 'Research',
      activityFeature: 'fixture_research',
      subruns: [{ description: 'Item', prompt: 'Research Item' }],
    });
    expect(handle.runId).toBe('run-2');
    disposeSecond();
  });

  it('forwards conversation subrun invocations and returns the run handle', async () => {
    const completion = Promise.resolve();
    const handle = { runId: 'run-1', completion, cancel: vi.fn() };
    const start = vi.fn(() => handle);
    registerRendererConversationSubrunInvocationPort({ start });
    const request = {
      pluginId: 'fixture-plugin',
      workerId: 'item-research',
      prompt: 'Research selected items',
      activityFeature: 'fixture_research',
      subruns: [{ description: 'Node A', prompt: 'Research Node A' }],
    };

    expect(startConversationSubruns(request)).toBe(handle);
    expect(start).toHaveBeenCalledWith(request);
    await completion;
  });

  it('fails fast when interactive tool port is not registered', () => {
    expect(() => concludeInteractiveToolInteraction({
      observation: 'approved',
      toolCallId: 'tool-call-1',
      toolName: 'ppt_plan',
      data: { ok: true },
      interactionResponse: { status: 'approved' },
    })).toThrow(/interactive tool port 尚未注册/);
  });

  it('forwards interactive tool completion through the registered port', async () => {
    const conclude = vi.fn(async () => undefined);
    registerRendererInteractiveToolPort({
      concludeInteractiveToolInteraction: conclude,
    });

    await concludeInteractiveToolInteraction({
      observation: 'approved',
      toolCallId: 'tool-call-1',
      toolName: 'ppt_plan',
      data: { ok: true },
      interactionResponse: {
        status: 'approved',
        response: { ok: true },
      },
    });

    expect(conclude).toHaveBeenCalledWith({
      observation: 'approved',
      toolCallId: 'tool-call-1',
      toolName: 'ppt_plan',
      data: { ok: true },
      interactionResponse: {
        status: 'approved',
        response: { ok: true },
      },
    });
  });

  it('installs every renderer tool refresh trigger so each handler can react to later tool name updates', () => {
    const firstTrigger = vi.fn();
    const secondTrigger = vi.fn();

    registerRendererToolRefreshHandler({
      id: 'fixture-plugin-a',
      shouldHandle: (toolName) => toolName === 'fixture_create_node',
      useTrigger: firstTrigger,
    });
    registerRendererToolRefreshHandler({
      id: 'fixture-plugin',
      shouldHandle: (toolName) => toolName === 'write_file',
      useTrigger: secondTrigger,
    });

    const params = {
      toolName: ref('Unknown Tool'),
      toolArgs: ref({}),
      toolResult: ref({}),
      status: ref('loading'),
      messageId: ref('msg-1'),
      conversationId: ref('conversation-1'),
    };

    useRegisteredRendererToolRefreshTriggers(params);

    expect(firstTrigger).toHaveBeenCalledWith(params);
    expect(secondTrigger).toHaveBeenCalledWith(params);
  });

  it('dispatches document mutations to matching renderer handlers only', async () => {
    const firstHandler = vi.fn(async () => undefined);
    const secondHandler = vi.fn(async () => undefined);
    registerRendererDocumentMutationHandler({
      id: 'fixture-plugin-a',
      nodeType: 'fixture-document-a',
      activeDocumentType: 'fixture-editor-a',
      handleMutation: firstHandler,
    });
    registerRendererDocumentMutationHandler({
      id: 'fixture-plugin-b',
      nodeType: 'fixture-document-b',
      activeDocumentType: 'fixture-editor-b',
      handleMutation: secondHandler,
    });

    await notifyRendererDocumentMutationHandlers({
      mutationId: 'mutation-1',
      projectId: 'project-1',
      documentId: 'document-1',
      nodeType: 'fixture-document-a',
      activeDocumentType: 'fixture-editor-a',
      mutationKind: 'version',
      versionNumber: 2,
    });

    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(firstHandler).toHaveBeenCalledWith({
      mutationId: 'mutation-1',
      projectId: 'project-1',
      documentId: 'document-1',
      nodeType: 'fixture-document-a',
      activeDocumentType: 'fixture-editor-a',
      mutationKind: 'version',
      versionNumber: 2,
    });
    expect(secondHandler).not.toHaveBeenCalled();
  });
});

describe('renderer window paste port', () => {
  it('fails fast when window paste port is not registered', () => {
    expect(() => triggerPaste()).toThrow(/window paste port 尚未注册/);
  });

  it('forwards trigger requests and releases registrations through the disposer', async () => {
    const trigger = vi.fn(async () => ({ ok: true as const }));
    const dispose = registerRendererWindowPastePort({ triggerPaste: trigger });
    await expect(triggerPaste()).resolves.toEqual({ ok: true });
    expect(trigger).toHaveBeenCalledOnce();
    dispose();
    expect(() => triggerPaste()).toThrow(/window paste port 尚未注册/);
  });

  it('rejects duplicate window paste port registration', () => {
    const trigger = vi.fn(async () => ({ ok: true as const }));
    registerRendererWindowPastePort({ triggerPaste: trigger });
    expect(() => registerRendererWindowPastePort({ triggerPaste: trigger })).toThrow(/重复注册/);
  });
});
