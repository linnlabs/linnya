import { computed, onScopeDispose, ref, shallowRef } from 'vue';
import { errorToString, sleep } from '@linnya/foundation';
import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { requestExportArtifactTarget } from '@plugin/renderer/exportArtifact';
import {
  csvChannel,
  csvProgress,
  csvPreview,
  exportedCsv,
  csvImportResult,
  csvTransferStatus,
} from '../../../shared/features/csv/messages';
import {
  CSV_PERCENT_READINGS,
  type BaseCsvImportUndo,
  type BaseCsvPercentReading,
  type BaseCsvPreview,
  type BaseCsvSkippedRow,
} from '../../../shared/definitions/csv';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import {
  recordTableUndoStep,
  replaceTopTableUndoStep,
  type TableUndoStep,
} from '../grid';
import {
  csvImportCounts,
  csvMapping,
  csvMatchTargets,
  csvUndoStepFromReceipt,
  type CsvImportFailureSource,
  type CsvRowCounts,
} from './csvPresentation';

export interface UseCsvTransferOptions {
  readonly formatSummary?: (counts: CsvRowCounts) => string;
  readonly formatFailure?: (result: CsvImportFailureSource) => string;
}

export function useCsvTransfer(
  props: { containerId: string; viewId?: string },
  label: (key: string) => string,
  options?: UseCsvTransferOptions
) {
  const mode = ref<'import' | 'export'>(),
    preview = shallowRef<BaseCsvPreview>(),
    initial = shallowRef<BaseCsvPreview>(),
    choices = shallowRef<Record<string, string>>({}),
    percentReadings = shallowRef<Record<string, BaseCsvPercentReading>>({}),
    // 按哪一列匹配已有记录；null 表示不匹配，全部新增。
    matchField = ref<string | null>(null),
    skipInvalid = ref(false),
    skipped = shallowRef<readonly BaseCsvSkippedRow[]>([]),
    importResult = shallowRef<CsvRowCounts | null>(null),
    writing = ref(false),
    mappingValid = ref(false),
    busy = ref(false),
    error = ref(''),
    summary = ref(''),
    committed = ref(0),
    fileName = ref('');
  // 只有真正在写入时才显示进度和“停止导入”；读文件做预检时 preview 已清空，不算导入中。
  const importing = computed(() => writing.value);
  // 写进百分比列的列里有不带 % 的数而还没选读法时不能导入，见 BaseCsvMapping.percentPlain。
  const percentPending = computed(
    () =>
      preview.value?.columns.some(c => c.plainPercentCells > 0 && !percentReadings.value[c.name]) ??
      false
  );
  const mapping = () =>
    csvMapping(choices.value, percentReadings.value, initial.value, matchField.value);
  let text = '',
    key = '',
    generation = 0,
    resumableUndo:
      | {
          readonly key: string;
          readonly step: Extract<TableUndoStep, { readonly kind: 'addRows' }>;
        }
      | undefined;

  function recordCsvUndo(importKey: string, undo: BaseCsvImportUndo) {
    const step = csvUndoStepFromReceipt(undo);
    if (!step) return;
    if (resumableUndo && resumableUndo.key === importKey && step.kind === 'addRows') {
      const merged: Extract<TableUndoStep, { readonly kind: 'addRows' }> = {
        kind: 'addRows',
        rows: [...resumableUndo.step.rows, ...step.rows],
      };
      if (replaceTopTableUndoStep(props.containerId, resumableUndo.step, merged)) {
        resumableUndo = { key: importKey, step: merged };
        return;
      }
    }
    recordTableUndoStep(props.containerId, step);
    resumableUndo = step.kind === 'addRows' ? { key: importKey, step } : undefined;
  }
  async function invoke(op: string, extra: object = {}) {
    const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, csvChannel, {
      op,
      containerId: props.containerId,
      ...extra,
    });
    if (!reply.success) throw new Error(reply.error);
    return reply.data;
  }
  function start(type: 'import' | 'export') {
    generation++;
    mode.value = type;
    preview.value = undefined;
    initial.value = undefined;
    choices.value = {};
    percentReadings.value = {};
    matchField.value = null;
    skipped.value = [];
    importResult.value = null;
    skipInvalid.value = false;
    mappingValid.value = false;
    error.value = '';
    summary.value = '';
    committed.value = 0;
    fileName.value = '';
    resumableUndo = undefined;
  }
  async function choose(event: Event) {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    if (!file) return;
    // 清空选择，用户改完同一个文件后再选一次仍会触发 change。
    event.target.value = '';
    fileName.value = file.name;
    const ticket = ++generation;
    committed.value = 0;
    preview.value = undefined;
    error.value = '';
    initial.value = undefined;
    choices.value = {};
    percentReadings.value = {};
    matchField.value = null;
    skipped.value = [];
    importResult.value = null;
    skipInvalid.value = false;
    mappingValid.value = false;
    busy.value = true;
    try {
      const content = await file.text();
      const result = csvPreview.parse(await invoke('preview', { text: content }));
      if (ticket !== generation) return;
      text = content;
      initial.value = result;
      preview.value = result;
      mappingValid.value = true;
      key = crypto.randomUUID();
      resumableUndo = undefined;
    } catch (e) {
      if (ticket === generation) error.value = errorToString(e);
    } finally {
      if (ticket === generation) busy.value = false;
    }
  }
  async function refresh() {
    const ticket = ++generation;
    error.value = '';
    // 切换匹配列或修改映射后问题清单会改变，需重新确认是否跳过。
    skipInvalid.value = false;
    mappingValid.value = false;
    busy.value = true;
    try {
      const result = csvPreview.parse(await invoke('preview', { text, ...mapping() }));
      if (ticket === generation) {
        preview.value = result;
        mappingValid.value = true;
        key = crypto.randomUUID();
        resumableUndo = undefined;
      }
    } catch (e) {
      if (ticket === generation) error.value = errorToString(e);
    } finally {
      if (ticket === generation) busy.value = false;
    }
  }
  async function setChoice(name: string, value: unknown) {
    if (typeof value !== 'string' || importing.value || committed.value > 0) return;
    choices.value = { ...choices.value, [name]: value };
    // 匹配列被改映到别处或跳过后不能继续用于匹配，回到全部新增。
    const field = matchField.value;
    if (
      field &&
      initial.value &&
      !csvMatchTargets(initial.value, choices.value).some(t => t.fieldId === field)
    ) {
      matchField.value = null;
    }
    await refresh();
  }
  async function setMatch(value: unknown) {
    if (importing.value || committed.value > 0) return;
    matchField.value = typeof value === 'string' && value ? value : null;
    await refresh();
  }
  /** 读法不改变哪些格子读得出，不必重新预检；换一个幂等键，免得和上一次未完成的导入撞摘要。 */
  function setPercentReading(name: string, value: unknown) {
    const reading = CSV_PERCENT_READINGS.find(r => r === value);
    if (!reading || importing.value || committed.value > 0) return;
    percentReadings.value = { ...percentReadings.value, [name]: reading };
    key = crypto.randomUUID();
    resumableUndo = undefined;
  }
  let transferKey: string | undefined;
  async function transfer(op: 'import' | 'export', jobKey: string, request: object) {
    transferKey = jobKey;
    try {
      await invoke(op, { ...request, key: jobKey });
      for (;;) {
        const reply = csvTransferStatus.parse(await invoke('status', { key: jobKey }));
        if (reply.state === 'finished') return reply.result;
        if (reply.state === 'failed') throw new Error(reply.message);
        await sleep(200);
      }
    } finally {
      if (transferKey === jobKey) transferKey = undefined;
      // 会话关闭时后端已经释放任务，无须把清理失败盖过实际操作回执。
      void invoke('release', { key: jobKey }).catch(() => undefined);
    }
  }
  async function run() {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      if (mode.value === 'export') {
        const answer = await requestExportArtifactTarget({
          pluginId: basePluginMeta.id,
          extension: 'csv',
          mediaType: 'text/csv',
          suggestedFileName: 'table.csv',
          labels: { title: label('export'), buttonLabel: label('save'), filterName: 'CSV' },
        });
        if (answer.status === 'cancelled') return;
        const result = exportedCsv.parse(
          await transfer('export', crypto.randomUUID(), {
            viewId: props.viewId,
            targetToken: answer.target.token,
          })
        );
        summary.value = `${result.fileName} · ${result.count} ${label('rows')}`;
        if (result.unresolvedAssetIds.length)
          summary.value += ` · ${label('missingAssets')} ${result.unresolvedAssetIds.length}`;
      } else if (preview.value) {
        writing.value = true;
        off = subscribe();
        const importKey = key;
        const result = csvImportResult.parse(
          await transfer('import', importKey, {
            text,
            // IPC 只接收可结构化复制的值，不能把 Vue 代理数组交给 Preload。
            createColumns: [],
            ...mapping(),
            skipInvalidRows: skipInvalid.value,
            expectedRevision: preview.value.revision,
            viewId: props.viewId,
          })
        );
        committed.value = result.committed;
        skipped.value = result.skipped;
        // 中途停止或失败前已提交的分段也要进入撤销历史，免得只能手工删行。
        if (result.undo) {
          recordCsvUndo(importKey, result.undo);
        }
        if (!result.ok) {
          error.value = options?.formatFailure
            ? options.formatFailure(result)
            : `${result.committed} / ${result.total} · ${result.message}`;
          return;
        }
        const counts = csvImportCounts(result);
        importResult.value = counts;
        summary.value = options?.formatSummary
          ? options.formatSummary(counts)
          : `${result.committed} / ${result.total} ${label('rows')}`;
      }
      if (!skipped.value.length) mode.value = undefined;
    } catch (e) {
      error.value = errorToString(e);
    } finally {
      writing.value = false;
      off?.();
      off = undefined;
      busy.value = false;
    }
  }
  let off: (() => void) | undefined;
  const subscribe = () =>
    onRendererPluginPush(basePluginMeta.id, csvProgress, msg => {
      if (
        typeof msg === 'object' &&
        msg &&
        'key' in msg &&
        msg.key === key &&
        'committed' in msg &&
        typeof msg.committed === 'number'
      )
        committed.value = msg.committed;
    });
  async function cancel() {
    try {
      if (transferKey) await invoke('cancel', { key: transferKey });
      else mode.value = undefined;
    } catch (e) {
      error.value = errorToString(e);
    }
  }
  // 弹窗的关闭钮、Esc 和遮罩只在空闲时生效；写入中要关掉只能走“停止导入”，免得用户以为已经取消。
  function dismiss() {
    if (!busy.value) mode.value = undefined;
  }
  onScopeDispose(() => {
    generation++;
    off?.();
    if (transferKey) void cancel();
  });
  return {
    mode,
    preview,
    initial,
    choices,
    percentReadings,
    percentPending,
    setPercentReading,
    matchField,
    setMatch,
    skipInvalid,
    skipped,
    importResult,
    setChoice,
    mappingValid,
    busy,
    importing,
    error,
    summary,
    committed,
    fileName,
    start,
    choose,
    run,
    cancel,
    dismiss,
  };
}
