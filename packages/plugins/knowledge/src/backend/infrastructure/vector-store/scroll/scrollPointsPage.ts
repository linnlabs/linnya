import { isObjectLike } from '@linnya/foundation';
/**
 * @file packages/plugins/knowledge/src/backend/infrastructure/vector-store/scroll/scrollPointsPage.ts
 *
 * @brief Qdrant scroll 分页读取封装
 */

import type { QdrantClient } from '@qdrant/js-client-rest';
import type { PluginLoggerPort } from '@plugin/backend/loggingRuntime';
import type { QdrantScrollOffset } from '../types';
import { isQdrantScrollOffset } from '../guards';

export interface ScrollPointsPageOptions {
  /** 指定需要返回的 payload 字段；默认 true（全量），仅取 doc_id 等场景可传字段白名单避免传输正文。 */
  readonly withPayload?: boolean | readonly string[];
}

export async function scrollPointsPageImpl(
  client: Pick<QdrantClient, 'scroll'>,
  collectionName: string,
  limit: number,
  offset: QdrantScrollOffset | undefined,
  logger: PluginLoggerPort,
  options?: ScrollPointsPageOptions
): Promise<{
  points: Array<{ id: string; payload: Record<string, unknown> }>;
  nextOffset?: QdrantScrollOffset;
}> {
  logger.debug(
    `[QdrantAdapter] Scrolling collection page: ${collectionName}, limit: ${limit}, offset=${offset === undefined ? 'none' : 'present'}`
  );

  const withPayloadOption = options?.withPayload;
  const withPayload: boolean | string[] =
    typeof withPayloadOption === 'boolean'
      ? withPayloadOption
      : withPayloadOption === undefined
        ? true
        : [...withPayloadOption];

  const scrollParams: {
    limit: number;
    with_payload: boolean | string[];
    with_vector: false;
    offset?: QdrantScrollOffset;
  } = {
    limit,
    with_payload: withPayload,
    with_vector: false
  };

  if (offset !== undefined) {
    scrollParams.offset = offset;
  }

  const raw = await client.scroll(collectionName, scrollParams);

  const pointsRaw: unknown = isObjectLike(raw) ? raw['points'] : undefined;
  const nextOffsetRaw: unknown = isObjectLike(raw) ? raw['next_page_offset'] : undefined;

  // Qdrant 在末尾可能返回 null，这里统一转换成 undefined，便于上层判断结束
  const nextOffset =
    isQdrantScrollOffset(nextOffsetRaw) && nextOffsetRaw !== null ? nextOffsetRaw : undefined;

  const points: Array<{ id: string; payload: Record<string, unknown> }> = Array.isArray(pointsRaw)
    ? pointsRaw
        .map((p: unknown) => {
          if (!isObjectLike(p)) return undefined;
          const id = p['id'];
          const payload = p['payload'];
          if (typeof id !== 'string' && typeof id !== 'number') return undefined;
          const normalizedId = typeof id === 'string' ? id : String(id);
          const normalizedPayload: Record<string, unknown> = isObjectLike(payload) ? payload : {};
          return { id: normalizedId, payload: normalizedPayload };
        })
        .filter((x): x is { id: string; payload: Record<string, unknown> } => x !== undefined)
    : [];

  logger.debug(`[QdrantAdapter] Scroll page completed, found ${points.length} points`);
  return {
    points,
    nextOffset
  };
}


