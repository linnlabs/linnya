import { onScopeDispose, ref, shallowRef } from 'vue';
import { errorToString } from '@linnya/foundation';
import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { requestExportArtifactTarget } from '@plugin/renderer/exportArtifact';
import {
  csvChannel,
  csvProgress,
  csvPreview,
  exportedCsv,
  csvImportResult,
} from '../../../shared/features/csv/messages';
import type { BaseCsvPreview } from '../../../shared/definitions/csv';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
export function useCsvTransfer(
  props: { containerId: string; viewId?: string },
  label: (key: string) => string
) {
  const mode = ref<'import' | 'export'>(),
    preview = shallowRef<BaseCsvPreview>(),
    create = ref<string[]>([]),
    busy = ref(false),
    error = ref(''),
    summary = ref(''),
    committed = ref(0);
  let text = '',
    key = '',
    generation = 0;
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
    create.value = [];
    error.value = '';
    summary.value = '';
    committed.value = 0;
  }
  async function choose(event: Event) {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    if (!file) return;
    const ticket = ++generation;
    preview.value = undefined;
    error.value = '';
    create.value = [];
    busy.value = true;
    try {
      const content = await file.text();
      const result = csvPreview.parse(await invoke('preview', { text: content }));
      if (ticket !== generation) return;
      text = content;
      preview.value = result;
      key = crypto.randomUUID();
    } catch (e) {
      if (ticket === generation) error.value = errorToString(e);
    } finally {
      if (ticket === generation) busy.value = false;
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
          await invoke('export', { viewId: props.viewId, targetToken: answer.target.token })
        );
        summary.value = `${result.fileName} · ${result.count} ${label('rows')}`;
        if (result.unresolvedAssetIds.length)
          summary.value += ` · ${label('missingAssets')} ${result.unresolvedAssetIds.length}`;
      } else if (preview.value) {
        off = subscribe();
        const result = csvImportResult.parse(
          await invoke('import', {
            text,
            key,
            // IPC 只接收可结构化复制的值，不能把 Vue 代理数组交给 Preload。
            createColumns: [...create.value],
            expectedRevision: preview.value.revision,
            viewId: props.viewId,
          })
        );
        committed.value = result.committed;
        if (!result.ok) {
          error.value = `${result.committed}/${result.total} · ${result.message}`;
          return;
        }
        summary.value = `${result.committed}/${result.total} ${label('rows')}`;
      }
      mode.value = undefined;
    } catch (e) {
      error.value = errorToString(e);
    } finally {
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
      if (busy.value && key) await invoke('cancel', { key });
      else mode.value = undefined;
    } catch (e) {
      error.value = errorToString(e);
    }
  }
  onScopeDispose(() => {
    generation++;
    off?.();
    if (busy.value && mode.value === 'import' && key) void cancel();
  });
  return { mode, preview, create, busy, error, summary, committed, start, choose, run, cancel };
}
