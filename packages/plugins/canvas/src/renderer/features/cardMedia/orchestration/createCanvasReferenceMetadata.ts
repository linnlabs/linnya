import type { DocumentReferencePresentation } from '@app/schemas';
import type { CanvasCard } from '@plugin/canvas/shared';
import type { CanvasCardMediaPort, CanvasReferenceMetadataChange } from '../definitions/cardMedia';
import {
  canvasAvailabilityTargets,
  canvasMutationTargets,
  canvasReferencedDocuments,
  canvasReferencesVisible,
  canvasReferenceTitle,
} from '../functions/canvasReferencedDocuments';
import { createCanvasDocumentTitleState } from '../store/createCanvasDocumentTitleState';
import { createCanvasReferenceGenerations } from '../store/createCanvasReferenceGenerations';

/** 当前引用身份与失效世代（两个世代的含义见 createCanvasReferenceGenerations）。旧异步结果既不能写回标题，也不能落成新位图。 */
export function createCanvasReferenceMetadata(port: CanvasCardMediaPort) {
  const titles = createCanvasDocumentTitleState(),
    values = new Map<string, DocumentReferencePresentation>(),
    generations = createCanvasReferenceGenerations();
  const pending = new Map<string, Promise<DocumentReferencePresentation>>(),
    listeners = new Set<(change: CanvasReferenceMetadataChange) => void>();
  let disposed = false;
  const changed = (change: CanvasReferenceMetadataChange = { kind: 'resolved' }) => {
    for (const listener of listeners) listener(change);
  };
  async function read(id: string): Promise<DocumentReferencePresentation> {
    const cached = values.get(id);
    if (cached) return cached;
    const running = pending.get(id);
    if (running) return running;
    if (!generations.has(id)) generations.renew(id);
    const generation = generations.authorization(id);
    const task = port
      .reference(id)
      .then(result => {
        if (disposed) throw new DOMException('Canvas metadata disposed', 'AbortError');
        if (!generations.has(id)) return result;
        if (generation !== generations.authorization(id)) return read(id);
        values.set(id, result);
        titles.install(id, canvasReferenceTitle(result));
        changed();
        return result;
      })
      .finally(() => {
        if (pending.get(id) === task) pending.delete(id);
      });
    pending.set(id, task);
    return task;
  }
  const invalidate = (ids: readonly string[]) => {
    let invalidated = false;
    for (const id of ids) {
      if (!generations.has(id)) continue;
      generations.renew(id);
      values.delete(id);
      pending.delete(id);
      titles.install(id, null);
      invalidated = true;
      void read(id).catch(failure => {
        if (!disposed)
          changed({
            kind: 'failed',
            error: failure instanceof Error ? failure : new Error(String(failure)),
          });
      });
    }
    if (invalidated) changed({ kind: 'invalidated' });
  };
  /** 正文变了：身份、标题和可见性都不动，只让预览重读。 */
  const refreshContent = (ids: readonly string[]) => {
    const known = ids.filter(generations.has);
    known.forEach(generations.renewContent);
    if (known.length) changed({ kind: 'invalidated' });
  };
  const stop = port.subscribe(event => {
    const targets = canvasMutationTargets(event, generations.ids());
    if (event.type === 'workspace.document.updated') refreshContent(targets);
    else invalidate(targets);
  });
  const stopAvailability = port.subscribeAvailability(nodeTypes =>
    invalidate(canvasAvailabilityTargets(generations.ids(), values, nodeTypes))
  );
  return {
    read,
    version: generations.version,
    authorization: generations.authorization,
    generation: generations.generation,
    titles: () => titles.titles.value,
    key: (card: CanvasCard) =>
      canvasReferencedDocuments(card)
        .map(id => `${id}:${generations.authorization(id)}`)
        .join('|'),
    visible: (card: CanvasCard) => canvasReferencesVisible(card, values),
    async refresh(cards: readonly CanvasCard[]) {
      const ids = [...new Set(cards.flatMap(canvasReferencedDocuments))];
      let index = 0;
      const retained = new Set(ids);
      for (const id of generations.ids())
        if (!retained.has(id)) {
          generations.remove(id);
          values.delete(id);
          pending.delete(id);
          titles.install(id, null);
        }
      // 已知引用在启动并发读取前统一取得世代；逐项返回不应让整组兴趣反复变化。
      for (const id of ids) if (!generations.has(id)) generations.renew(id);
      await Promise.all(
        Array.from({ length: Math.min(8, ids.length) }, async () => {
          while (index < ids.length && !disposed) {
            const id = ids[index++];
            if (id) await read(id);
          }
        })
      );
    },
    subscribe(listener: (change: CanvasReferenceMetadataChange) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      stop();
      stopAvailability();
      listeners.clear();
      pending.clear();
      values.clear();
      generations.clear();
    },
  };
}
