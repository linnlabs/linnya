import { PresentationRevisionScope } from '../../presentationSourceHistory';
import { describe, expect, it, vi } from 'vitest';
import type { DeckSpec, FreeformElement, SlidesManualEditCommand } from '@plugin/slides/shared';
import type { PresentationDocumentRecord } from '../../../persistence/index.js';
import {
  PresentationDraftConflictError,
  PresentationManualEditCommandConflictError,
} from '../../../persistence/index.js';
import {
  PresentationBuildFailureError,
  createPresentationBuildFailure,
} from '../../presentationBuildFailure/index.js';
import { createManualEditPayloadDigest } from '../functions/createManualEditPayloadDigest.js';
import { PresentationManualEditingRuntime, type PresentationManualEditingRuntimeDeps } from './PresentationManualEditingRuntime.js';

const SOURCE = `const slide = createSlide({ slideKey: "overview" });
slide.add(createText({ editKey: "headline", content: "Original" }));
compose({ title: "Demo", slides: [slide] });
`;

const DECK_SPEC: DeckSpec = {
  title: 'Demo',
  layout: '16x9',
  slides: [{
    slideNumber: 1,
    spec: {
      type: 'freeform',
      elements: [{
        type: 'text',
        content: 'Original',
        position: { x: 0, y: 0, w: 2, h: 1 },
        _authoringRef: { slideKey: 'overview', editKey: 'headline', targetKind: 'text' },
      }],
    },
  }],
};

const COMMAND: SlidesManualEditCommand = {
  commandId: 'command-1',
  documentId: 'deck-1',
  expectedBase: {
    revisionId: 'revision-1',
    revision: 1,
    sourceHash: 'a'.repeat(64),
  },
  operation: {
    op: 'set_text_content', targetKind: 'text',
    target: { slideKey: 'overview', editKey: 'headline' },
    content: 'Updated',
  },
};

function makeDocument(): PresentationDocumentRecord {
  return {
    nodeId: 'deck-1',
    currentRevisionId: 'revision-1',
    currentRevision: 1,
    deckSource: SOURCE,
    sourceHash: 'a'.repeat(64),
    deckSpec: DECK_SPEC,
    pptxArtifact: { state: 'ready', revisionId: 'revision-1', buffer: Buffer.from('pptx') },
    title: 'Demo',
    slideCount: 1,
    layout: '16x9',
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeRuntime(options: {
  readonly document?: PresentationDocumentRecord | null;
  readonly receipt?: {
    readonly commandId: string;
    readonly nodeId: string;
    readonly payloadDigest: string;
    readonly revisionId: string;
    readonly revision: number;
    readonly createdAt: number;
  } | null;
  readonly hasDraft?: boolean;
  readonly buildError?: Error;
} = {}) {
  const traceRecord = vi.fn();
  const buildFromSource = vi.fn<PresentationManualEditingRuntimeDeps['builder']['commitManualEditFromSource']>(async () => {
    if (options.buildError) throw options.buildError;
    return {
      versionId: 'revision-2',
      versionNumber: 2,
      deckSpec: DECK_SPEC,
      pptxBuffer: Buffer.from('pptx-2'),
      diagnostics: [],
      parseWarnings: [],
    };
  });
  const buildFromProjectedDeckSpec = vi.fn<PresentationManualEditingRuntimeDeps['builder']['commitManualEditFromProjectedDeckSpec']>(async () => {
    if (options.buildError) throw options.buildError;
    return {
      versionId: 'revision-2',
      versionNumber: 2,
      deckSpec: DECK_SPEC,
      pptxBuffer: Buffer.from('pptx-2'),
    };
  });
  const runtime = new PresentationManualEditingRuntime({
    revisionScope: new PresentationRevisionScope(),
    presentationRepo: {
      getPresentation: vi.fn(async () => options.document === undefined ? makeDocument() : options.document),
      getManualEditReceipt: vi.fn(async () => options.receipt ?? null),
    },
    draftRepo: { has: vi.fn(() => options.hasDraft ?? false) },
    builder: {
      buildDeckSpecFromSource: vi.fn(async () => options.document?.deckSpec ?? DECK_SPEC),
      commitManualEditFromSource: buildFromSource,
      commitManualEditFromProjectedDeckSpec: buildFromProjectedDeckSpec,
    },
    trace: { record: traceRecord },
  });
  return { runtime, buildFromSource, buildFromProjectedDeckSpec, traceRecord };
}

describe('PresentationManualEditingRuntime', () => {
  it('改写源码并携带基线、draft guard 与幂等回执完成提交', async () => {
    const { runtime, buildFromSource, traceRecord } = makeRuntime();

    await expect(runtime.submit(COMMAND)).resolves.toEqual({
      status: 'committed',
      commandId: 'command-1',
      documentId: 'deck-1',
      revisionId: 'revision-2',
      revision: 2,
      history: { revisionId: 'revision-2', undoDepth: 1, redoDepth: 0 },
    });
    expect(buildFromSource).toHaveBeenCalledWith(expect.objectContaining({
      nodeId: 'deck-1',
      expectedBase: COMMAND.expectedBase,
      expectedDraftState: 'absent',
      manualEditReceipt: {
        commandId: 'command-1',
        payloadDigest: createManualEditPayloadDigest(COMMAND),
      },
      origin: 'edit',
    }));
    expect(buildFromSource.mock.calls[0]?.[0].source).toContain('content": "Updated"');
    expect(traceRecord.mock.calls.map(([event]) => event.stage)).toEqual([
      'request_received',
      'scope_acquired',
      'snapshot_validated',
      'source_rewritten',
      'semantic_build_started',
      'revision_committed',
    ]);
  });

  it('插入空白页改写页面结构、沿用主题背景，跳过整稿编译但保留同一回执', async () => {
    const document = makeDocument();
    const { runtime, buildFromSource, buildFromProjectedDeckSpec } = makeRuntime({
      document: { ...document, deckSpec: { ...DECK_SPEC, theme: { colors: { background: '#0B0B0F' } } } },
    });
    const command: SlidesManualEditCommand = { ...COMMAND, operation: { op: 'insert_blank_slide', index: 1 } };

    await expect(runtime.submit(command)).resolves.toMatchObject({ status: 'committed', revision: 2 });
    expect(buildFromSource).not.toHaveBeenCalled();
    expect(buildFromProjectedDeckSpec).toHaveBeenCalledWith(expect.objectContaining({
      expectedBase: COMMAND.expectedBase,
      expectedDraftState: 'absent',
      manualEditReceipt: { commandId: 'command-1', payloadDigest: createManualEditPayloadDigest(command) },
      origin: 'edit',
    }));
    const source = buildFromProjectedDeckSpec.mock.calls[0]?.[0].source;
    expect(source).toContain('const blankSlide1 = createSlide({ slideKey: "blank-slide-1", background: { color: "#0B0B0F" } });');
    expect(source).toContain('slides: [slide, blankSlide1]');
    expect(createManualEditPayloadDigest(command))
      .not.toBe(createManualEditPayloadDigest({ ...command, operation: { op: 'insert_blank_slide', index: 0 } }));
  });

  it.each<SlidesManualEditCommand['operation']>([
    { op: 'insert_objects', index: 0, objects: [{
      kind: 'text', editKey: 'new', content: '文字', style: { fontSize: 28 }, box: { x: 1, y: 1, w: 3, h: 1 },
    }] },
    { op: 'insert_blank_slide', index: 1 },
    { op: 'duplicate_slide', index: 0 },
    { op: 'delete_slide', index: 0 },
    { op: 'move_slide', index: 0, toIndex: 1 },
  ])('非静态页面列表拒绝 $op，保留源码诊断且不提交任何修订', async operation => {
    const document = makeDocument();
    const { runtime, buildFromSource, buildFromProjectedDeckSpec } = makeRuntime({
      document: { ...document, deckSource: 'compose({ title: "Demo", slides: [createSlide(), createSlide()] });',
        deckSpec: { ...DECK_SPEC, slides: [...DECK_SPEC.slides, { slideNumber: 2, spec: { type: 'freeform', elements: [] } }] },
        slideCount: 2 },
    });

    const result = await runtime.submit({ ...COMMAND, operation });
    expect(result).toMatchObject({ status: 'validation_failed', code: 'slides_not_static', message: expect.stringContaining('compose.slides') });
    expect(result).not.toMatchObject({ message: expect.stringContaining('插入空白页') });
    expect(buildFromSource).not.toHaveBeenCalled();
    expect(buildFromProjectedDeckSpec).not.toHaveBeenCalled();
  });

  it('对唯一顶层对象的增量位移跳过 sandbox 与整稿布局', async () => {
    const { runtime, buildFromSource, buildFromProjectedDeckSpec } = makeRuntime();
    const command: SlidesManualEditCommand = {
      ...COMMAND,
      operation: {
        op: 'translate_by',
        target: { slideKey: 'overview', editKey: 'headline' },
        targetKind: 'text',
        delta: { dx: 0.25, dy: -0.1 },
      },
    };

    await expect(runtime.submit(command)).resolves.toMatchObject({
      status: 'committed',
      revisionId: 'revision-2',
      revision: 2,
    });
    expect(buildFromSource).not.toHaveBeenCalled();
    expect(buildFromProjectedDeckSpec).toHaveBeenCalledWith(expect.objectContaining({
      nodeId: 'deck-1',
      source: expect.stringContaining('"dx": 0.25'),
      deckSpec: expect.objectContaining({
        slides: [expect.objectContaining({
          spec: expect.objectContaining({
            elements: [expect.objectContaining({
              position: { x: 0.25, y: -0.1, w: 2, h: 1 },
            })],
          }),
        })],
      }),
    }));
  });

  it('样式和结构操作保持完整编译路径', async () => {
    const operations: readonly SlidesManualEditCommand['operation'][] = [
      {
        op: 'set_text_style',
        target: { slideKey: 'overview', editKey: 'headline' },
        fontSizePt: 30,
        color: '#2563EB',
      },
      {
        op: 'delete_target',
        target: { slideKey: 'overview', editKey: 'headline' },
        targetKind: 'text',
      },
    ];

    for (const operation of operations) {
      const { runtime, buildFromSource, buildFromProjectedDeckSpec, traceRecord } = makeRuntime();
      await expect(runtime.submit({ ...COMMAND, operation })).resolves.toMatchObject({
        status: 'committed',
        revision: 2,
      });
      expect(buildFromSource).toHaveBeenCalledOnce();
      expect(buildFromProjectedDeckSpec).not.toHaveBeenCalled();
      expect(traceRecord).toHaveBeenCalledWith(expect.objectContaining({
        stage: 'semantic_build_started',
        path: 'full_compile',
      }));
    }
  });

  it('整框格式拒绝缺失、重复或错误类型的快照身份，不进入源码提交', async () => {
    const text: Extract<FreeformElement, { type: 'text' }> = { type: 'text', content: 'A', position: { x: 0, y: 0, w: 2, h: 1 },
      _authoringRef: { slideKey: 'overview', editKey: 'headline', targetKind: 'text' } };
    const cases: FreeformElement[][] = [[], [text, text], [{ ...text, type: 'shape', content: 'A',
      _authoringRef: { slideKey: 'overview', editKey: 'headline', targetKind: 'shape' } }]];
    for (const elements of cases) {
      const document = { ...makeDocument(), deckSpec: { ...DECK_SPEC,
        slides: [{ slideNumber: 1, spec: { type: 'freeform' as const, elements } }] } };
      const { runtime, buildFromSource, buildFromProjectedDeckSpec } = makeRuntime({ document });
      expect(await runtime.submit({ ...COMMAND, operation: { op: 'set_text_style',
        target: { slideKey: 'overview', editKey: 'headline' }, fontSizePt: 32 } }))
        .toMatchObject({ status: 'validation_failed', code: 'operation_invalid' });
      expect(buildFromSource).not.toHaveBeenCalled();
      expect(buildFromProjectedDeckSpec).not.toHaveBeenCalled();
    }
  });

  it('同一 command 与 payload 重试时返回原 revision，且不重复构建', async () => {
    const { runtime, buildFromSource } = makeRuntime({
      receipt: {
        commandId: 'command-1',
        nodeId: 'deck-1',
        payloadDigest: createManualEditPayloadDigest(COMMAND),
        revisionId: 'revision-2',
        revision: 2,
        createdAt: 2,
      },
    });

    await expect(runtime.submit(COMMAND)).resolves.toMatchObject({
      status: 'committed',
      revisionId: 'revision-2',
      revision: 2,
    });
    expect(buildFromSource).not.toHaveBeenCalled();
  });

  it.each([
    ['command_reused', { receipt: {
      commandId: 'command-1', nodeId: 'deck-1', payloadDigest: 'different',
      revisionId: 'revision-2', revision: 2, createdAt: 2,
    } }],
    ['stale_base', { document: { ...makeDocument(), currentRevision: 2 } }],
    ['draft_present', { hasDraft: true }],
  ] as const)('把 %s 返回为显式冲突结果', async (reason, options) => {
    const { runtime, buildFromSource } = makeRuntime(options);
    await expect(runtime.submit(COMMAND)).resolves.toMatchObject({ status: 'conflict', reason });
    expect(buildFromSource).not.toHaveBeenCalled();
  });

  it('把可预期的完整构建失败映射为稳定业务结果', async () => {
    const failure = createPresentationBuildFailure({
      code: 'slides.codegen.typecheck',
      summary: '文本修改导致源码类型检查失败。',
      referenceId: 'failure-1',
    });
    const { runtime } = makeRuntime({ buildError: new PresentationBuildFailureError(failure) });

    await expect(runtime.submit(COMMAND)).resolves.toEqual({
      status: 'build_failed',
      commandId: 'command-1',
      documentId: 'deck-1',
      code: 'slides.codegen.typecheck',
      message: '文本修改导致源码类型检查失败。',
      retryable: false,
      referenceId: 'failure-1',
    });
  });

  it.each([
    ['draft_present', new PresentationDraftConflictError('deck-1')],
    ['command_reused', new PresentationManualEditCommandConflictError('command-1')],
  ] as const)('把 commit 时才发现的 %s 保持为显式冲突', async (reason, buildError) => {
    const { runtime } = makeRuntime({ buildError });
    await expect(runtime.submit(COMMAND)).resolves.toMatchObject({
      status: 'conflict',
      reason,
    });
  });
});
