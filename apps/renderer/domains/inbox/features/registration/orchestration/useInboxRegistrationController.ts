import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { InboxAutomationRequest, InboxItem, InboxRule, InboxWork } from '@app/schemas/inbox';
import {
  inboxRegistrationClient,
  type InboxRegistrationClient,
} from '../adapters/inboxRegistrationClient';
import {
  INBOX_REGISTRATION_SAMPLE_PAGE_LIMIT,
  type InboxRegistrationActionOutcome,
  type InboxRegistrationDraftForm,
  type InboxRegistrationPreviewSnapshot,
  type InboxRegistrationProjectOption,
  type InboxRegistrationWorkAction,
} from '../definitions/inboxRegistration';
import type { InboxRegistrationMessageResolver } from '../definitions/inboxRegistrationMessageCatalog';
import { presentAutomationErrorCode } from '../functions/inboxRegistrationPresentation';
import {
  buildRuleSpecFromDraft,
  canPauseRegistrationRule,
  canPreviewRegistrationRule,
  getAllowedWorkActions,
  isActiveRegistrationRule,
  isPreviewValidForEnable,
  isStateConflictErrorCode,
  mergeUniqueInboxSamples,
  mergeUniqueRegistrationWorks,
  upsertRegistrationRule,
  upsertRegistrationWork,
} from '../functions/inboxRegistrationRules';

export interface InboxRegistrationControllerOptions {
  /** 从项目页进入时为当前项目 ID；从全局页进入时为 null，允许用户在项目列表中切换。 */
  readonly projectId: Readonly<Ref<string | null>>;
  /** 页面装配层提供的项目清单，用于全局页选择项目及显示项目名。 */
  readonly projects: Readonly<Ref<readonly InboxRegistrationProjectOption[]>>;
  /** 仅在界面打开/可见时订阅 `onChanged`，关闭或卸载后立即释放监听。 */
  readonly active: Readonly<Ref<boolean>>;
  readonly message: InboxRegistrationMessageResolver;
  readonly itemId?: string;
  /** 可选客户端注入，默认使用真实 Electron preload 客户端，供单测注入替身。 */
  readonly client?: InboxRegistrationClient;
}

/**
 * 项目自动化页“来件登记”编排控制器。
 * 负责项目隔离、打开期订阅 `onChanged`、草稿创建、预览与显式确认启用、
 * 暂停/删除、分页读取运行记录、回执查询/人工确认/不再处理/重试，以及并发与状态冲突防护。
 */
export function useInboxRegistrationController(options: InboxRegistrationControllerOptions) {
  const client = options.client ?? inboxRegistrationClient;

  // 全局页下用户手选的项目；从具体项目页进入时直接跟随 props.projectId。
  const manualProjectId = ref<string | null>(null);
  const selectedProjectId = computed<string | null>(() => {
    if (options.projectId.value !== null) return options.projectId.value;
    if (
      manualProjectId.value !== null
      && options.projects.value.some(project => project.id === manualProjectId.value)
    ) {
      return manualProjectId.value;
    }
    return options.projects.value[0]?.id ?? null;
  });

  const apiAvailable = computed(() => client.isAvailable());
  const allRules = shallowRef<readonly InboxRule[]>([]);
  const activeRules = computed<readonly InboxRule[]>(() => allRules.value.filter(isActiveRegistrationRule));
  const works = shallowRef<readonly InboxWork[]>([]);
  const nextCursor = ref<string | null>(null);

  const loadState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const loadError = ref('');
  const loadMoreError = ref('');
  const actionError = ref('');
  const loadingMoreWorks = ref(false);

  // 样本原件列表（使用 inbox.list status: 'all'，支持分页加载）。
  const samples = shallowRef<readonly InboxItem[]>([]);
  const samplesNextCursor = ref<string | null>(null);
  const samplesLoadState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const samplesError = ref('');
  const loadingMoreSamples = ref(false);

  // 预览快照与操作互斥标记，防止重复提交与过期预览被误启用。
  const preview = shallowRef<InboxRegistrationPreviewSnapshot | null>(null);
  const proposing = ref(false);
  const previewing = ref(false);
  const enabling = ref(false);
  const busyRuleIds = shallowRef<ReadonlySet<string>>(new Set());
  const busyWorkIds = shallowRef<ReadonlySet<string>>(new Set());

  let projectEpoch = 0;
  let requestGeneration = 0;
  let sampleGeneration = 0;
  let reloadInFlight = false;
  let reloadQueued = false;

  function isCurrent(generation: number, projectId: string): boolean {
    return generation === requestGeneration
      && options.active.value
      && selectedProjectId.value === projectId;
  }

  function setRuleBusy(ruleId: string, busy: boolean): void {
    const next = new Set(busyRuleIds.value);
    if (busy) next.add(ruleId);
    else next.delete(ruleId);
    busyRuleIds.value = next;
  }

  function setWorkBusy(workId: string, busy: boolean): void {
    const next = new Set(busyWorkIds.value);
    if (busy) next.add(workId);
    else next.delete(workId);
    busyWorkIds.value = next;
  }

  function clearPreview(): void {
    preview.value = null;
  }

  /** 刷新规则后若正在预览的规则被删除、状态变化或版本变更，立刻作废旧预览，防止沿用旧 binding。 */
  function reconcilePreviewWithRules(nextRules: readonly InboxRule[]): void {
    const current = preview.value;
    if (!current) return;
    const rule = nextRules.find(item => item.id === current.subscriptionId);
    if (!rule || !canPreviewRegistrationRule(rule) || rule.version !== current.version) {
      preview.value = null;
    }
  }

  function resetProjectState(): void {
    projectEpoch += 1;
    requestGeneration += 1;
    sampleGeneration += 1;
    reloadInFlight = false;
    reloadQueued = false;
    allRules.value = [];
    works.value = [];
    nextCursor.value = null;
    loadState.value = 'idle';
    loadError.value = '';
    loadMoreError.value = '';
    actionError.value = '';
    loadingMoreWorks.value = false;
    samples.value = [];
    samplesNextCursor.value = null;
    samplesLoadState.value = 'idle';
    samplesError.value = '';
    loadingMoreSamples.value = false;
    preview.value = null;
    proposing.value = false;
    previewing.value = false;
    enabling.value = false;
    busyRuleIds.value = new Set();
    busyWorkIds.value = new Set();
  }

  function setSelectedProjectId(nextProjectId: string | null): void {
    if (options.projectId.value !== null) return;
    if (manualProjectId.value === nextProjectId) return;
    manualProjectId.value = nextProjectId;
  }

  function readPage(project_id: string, cursor?: string) {
    return client.automation({ action: 'list', project_id,
      ...(options.itemId ? { item_id: options.itemId } : {}), ...(cursor ? { cursor } : {}) });
  }

  async function reload(silent = false): Promise<void> {
    const projectId = selectedProjectId.value;
    if (!projectId || !options.active.value || !client.isAvailable()) return;

    // 连续收到 onChanged 时合并为一次尾随刷新，避免并发竞态。
    if (silent && reloadInFlight) {
      reloadQueued = true;
      return;
    }

    const generation = ++requestGeneration;
    reloadInFlight = true;
    reloadQueued = false;
    loadMoreError.value = '';
    if (!silent) {
      actionError.value = '';
      loadState.value = 'loading';
      loadError.value = '';
    }

    try {
      const response = await readPage(projectId);
      if (!isCurrent(generation, projectId)) return;
      if (response.kind === 'error') {
        const text = presentAutomationErrorCode(response.code, options.message);
        if (!silent || loadState.value !== 'ready') {
          loadState.value = 'error';
          loadError.value = text;
        } else {
          actionError.value = text;
        }
        return;
      }
      if (response.kind !== 'list') {
        loadState.value = 'error';
        loadError.value = options.message('inboxRegistration.loadFailed');
        return;
      }
      allRules.value = response.rules;
      works.value = response.jobs;
      nextCursor.value = response.next_cursor;
      reconcilePreviewWithRules(response.rules);
      loadState.value = 'ready';
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return;
      console.warn('[inbox-registration] 读取来件登记列表失败', { projectId, error });
      if (!silent || loadState.value !== 'ready') {
        loadState.value = 'error';
        loadError.value = options.message('inboxRegistration.loadFailed');
      }
    } finally {
      if (generation === requestGeneration) {
        reloadInFlight = false;
        if (reloadQueued && options.active.value && selectedProjectId.value === projectId) {
          reloadQueued = false;
          void reload(true);
        }
      }
    }
  }

  async function loadMoreWorks(): Promise<void> {
    const projectId = selectedProjectId.value;
    const cursor = nextCursor.value;
    if (!projectId || !cursor || loadingMoreWorks.value || !client.isAvailable()) return;

    const generation = requestGeneration;
    loadingMoreWorks.value = true;
    loadMoreError.value = '';
    try {
      const response = await readPage(projectId, cursor);
      if (!isCurrent(generation, projectId)) return;
      if (response.kind === 'error') {
        loadMoreError.value = presentAutomationErrorCode(response.code, options.message);
        if (response.code === 'invalid_cursor') {
          nextCursor.value = null;
        }
        return;
      }
      if (response.kind !== 'list') return;
      allRules.value = response.rules;
      works.value = mergeUniqueRegistrationWorks(works.value, response.jobs);
      nextCursor.value = response.next_cursor;
      reconcilePreviewWithRules(response.rules);
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return;
      console.warn('[inbox-registration] 分页读取来件登记运行记录失败', { projectId, error });
      loadMoreError.value = options.message('inboxRegistration.works.loadMoreFailed', {
        reason: errorToString(error),
      });
    } finally {
      if (generation === requestGeneration) {
        loadingMoreWorks.value = false;
      }
    }
  }

  /** 读取当前项目全部状态的收件箱原件供草稿与预览选择（status: 'all'）。 */
  async function loadSamples(append = false): Promise<void> {
    const projectId = selectedProjectId.value;
    if (!projectId || !client.isAvailable()) return;
    if (append) {
      if (!samplesNextCursor.value || loadingMoreSamples.value) return;
      loadingMoreSamples.value = true;
    } else {
      samplesLoadState.value = 'loading';
      samplesError.value = '';
      samplesNextCursor.value = null;
    }
    const generation = append ? sampleGeneration : ++sampleGeneration;
    const cursor = append ? samplesNextCursor.value ?? undefined : undefined;
    try {
      const page = await client.listItems({
        project_id: projectId,
        status: 'all',
        limit: INBOX_REGISTRATION_SAMPLE_PAGE_LIMIT,
        ...(cursor ? { cursor } : {}),
      });
      if (generation !== sampleGeneration || selectedProjectId.value !== projectId) return;
      const incoming = page.items.filter(item => item.direction === 'incoming');
      samples.value = append ? mergeUniqueInboxSamples(samples.value, incoming) : incoming;
      samplesNextCursor.value = page.next_cursor;
      samplesLoadState.value = 'ready';
    } catch (error: unknown) {
      if (generation !== sampleGeneration || selectedProjectId.value !== projectId) return;
      console.warn('[inbox-registration] 读取收件箱样本原件失败', { projectId, append, error });
      samplesError.value = options.message('inboxRegistration.draft.sampleLoadFailed');
      if (!append) {
        samplesLoadState.value = 'error';
      }
    } finally {
      if (generation === sampleGeneration) {
        loadingMoreSamples.value = false;
      }
    }
  }

  type Action = Exclude<InboxAutomationRequest, { action: 'list' }>;

  // 只有切换项目会使动作回执过期。同项目的变更通知可能先于 IPC 响应到达，
  // 如果用列表刷新代次判断写操作是否成功，已经创建的草稿会被误报为失败。
  async function perform(input: Action): Promise<InboxRegistrationActionOutcome> {
    const { project_id, action } = input;
    const epoch = projectEpoch;
    const current = () => epoch === projectEpoch && selectedProjectId.value === project_id;
    if (!current() || !client.isAvailable()) return { ok: false };
    const ruleId = 'subscription_id' in input ? input.subscription_id : null;
    const workId = 'work_id' in input ? input.work_id : null;
    if ((ruleId && busyRuleIds.value.has(ruleId)) || (workId && busyWorkIds.value.has(workId))) return { ok: false };
    const dialog = action === 'enable' || action === 'preview' || action === 'propose';
    function setBusy(value: boolean) {
      if (action === 'propose') proposing.value = value;
      if (action === 'preview') previewing.value = value;
      if (action === 'enable') enabling.value = value;
      if (ruleId) setRuleBusy(ruleId, value);
      if (workId) setWorkBusy(workId, value);
    }
    function failed(error: string, conflict = false) {
      if (!dialog) actionError.value = error;
      if (conflict) void reload(true);
      return { ok: false, error, conflict };
    }
    actionError.value = '';
    setBusy(true);
    try {
      const response = await client.automation(input);
      if (!current()) return { ok: false };
      if (response.kind === 'error') {
        const conflict = isStateConflictErrorCode(response.code);
        if (action === 'enable' && (conflict || response.code === 'preview_required' || response.code === 'invalid_sample')) {
          clearPreview();
        }
        return failed(presentAutomationErrorCode(response.code, options.message), conflict);
      }
      if (response.kind === 'rule') {
        allRules.value = upsertRegistrationRule(allRules.value, response.rule);
        reconcilePreviewWithRules(allRules.value);
        return { ok: true, rule: response.rule };
      }
      if (response.kind === 'job') {
        works.value = upsertRegistrationWork(works.value, response.job);
        return { ok: true, work: response.job };
      }
      if (response.kind === 'preview' && input.action === 'preview') {
        const snapshot: InboxRegistrationPreviewSnapshot = {
          projectId: project_id, subscriptionId: input.subscription_id, itemId: input.item_id, version: input.version,
          result: response.result, binding: response.binding, alsoDelivers: response.also_delivers,
        };
        preview.value = snapshot;
        reconcilePreviewWithRules(allRules.value);
        return preview.value ? { ok: true, preview: snapshot } : { ok: false };
      }
      return failed(options.message('inboxRegistration.actionFailed', { reason: response.kind }));
    } catch (error: unknown) {
      if (!current()) return { ok: false };
      console.warn('[inbox-registration] 来件登记操作失败', { projectId: project_id, action, error });
      return failed(options.message('inboxRegistration.actionFailed', { reason: errorToString(error) }));
    } finally {
      if (current()) setBusy(false);
    }
  }

  async function proposeRule(
    sample: Pick<InboxItem, 'source' | 'account'> | null, form: InboxRegistrationDraftForm,
  ): Promise<InboxRegistrationActionOutcome> {
    const project_id = selectedProjectId.value;
    if (!project_id || proposing.value) return { ok: false };
    const built = buildRuleSpecFromDraft(sample, form, options.message);
    if (!built.ok) return { ok: false, error: built.error };
    return perform({ action: 'propose', project_id, spec: built.spec });
  }

  function reference(rule: InboxRule) {
    return { project_id: rule.project_id, subscription_id: rule.id, version: rule.version };
  }

  async function previewRule(rule: InboxRule, itemId: string): Promise<InboxRegistrationActionOutcome> {
    const item_id = itemId.trim();
    if (!item_id || !canPreviewRegistrationRule(rule) || previewing.value || enabling.value) return { ok: false };
    clearPreview();
    return perform({ action: 'preview', ...reference(rule), item_id });
  }

  async function enableRule(rule: InboxRule, itemId: string | null): Promise<InboxRegistrationActionOutcome> {
    const projectId = selectedProjectId.value;
    if (!projectId || enabling.value || previewing.value) return { ok: false };
    const sample = preview.value;
    if (!isPreviewValidForEnable(sample, { projectId, rule, itemId })) {
      return { ok: false, error: options.message('inboxRegistration.error.preview_required') };
    }
    return perform({ action: 'enable', ...reference(rule), item_id: sample.itemId, binding: sample.binding });
  }

  async function pauseRule(rule: InboxRule): Promise<InboxRegistrationActionOutcome> {
    if (!canPauseRegistrationRule(rule)) return { ok: false };
    return perform({ action: 'pause', ...reference(rule) });
  }

  async function removeRule(rule: InboxRule): Promise<InboxRegistrationActionOutcome> {
    if (!isActiveRegistrationRule(rule)) return { ok: false };
    return perform({ action: 'remove', ...reference(rule) });
  }

  async function runWorkAction(work: InboxWork, action: InboxRegistrationWorkAction): Promise<InboxRegistrationActionOutcome> {
    if (!getAllowedWorkActions(work).includes(action)) return { ok: false };
    return perform({ action, project_id: work.project_id, work_id: work.id, attempt: work.attempt });
  }

  watch(
    options.active,
    (isActive, _prev, onCleanup) => {
      if (!isActive || !client.isAvailable()) return;
      const dispose = client.onChanged(changedProjectId => {
        if (changedProjectId === selectedProjectId.value && options.active.value) {
          void reload(true);
        }
      });
      onCleanup(() => {
        dispose();
      });
    },
    { immediate: true },
  );

  // 切换项目或打开状态变化时隔离项目数据，切换后旧预览与在途请求全部作废。
  watch(
    [options.active, selectedProjectId],
    ([isActive, projectId], [wasActive, prevProjectId]) => {
      if (!projectId) {
        resetProjectState();
        return;
      }
      if (projectId !== prevProjectId) {
        resetProjectState();
        if (isActive) {
          void reload(false);
        }
        return;
      }
      if (isActive && !wasActive) {
        void reload(loadState.value === 'ready');
      }
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    projectEpoch += 1;
    requestGeneration += 1;
    sampleGeneration += 1;
  });

  return {
    apiAvailable,
    selectedProjectId,
    allRules,
    activeRules,
    works,
    nextCursor,
    loadState,
    loadError,
    loadMoreError,
    actionError,
    loadingMoreWorks,
    samples,
    samplesNextCursor,
    samplesLoadState,
    samplesError,
    loadingMoreSamples,
    preview,
    proposing,
    previewing,
    enabling,
    busyRuleIds,
    busyWorkIds,
    setSelectedProjectId,
    reload,
    loadMoreWorks,
    loadSamples,
    clearPreview,
    proposeRule,
    previewRule,
    enableRule,
    pauseRule,
    removeRule,
    runWorkAction,
  };
}
