import { net, protocol } from 'electron';
import { pathToFileURL } from 'node:url';
import type { AppServerProcessIdentity } from '../../infra/adapters/app-server-process';
import { Logger } from '../../shared/logger';
import { isMediaFileMissing } from '../../features/system/media/functions/resolveManagedReadPath';
import { assertReadablePath } from '../ipc/handlers/system/media-path-rules';
import {
  getMediaProtocolPrivilegedScheme,
  MEDIA_PROTOCOL_SCHEME,
} from './definitions/privilegedSchemes';

const mediaScheme = MEDIA_PROTOCOL_SCHEME;
const mediaLoadHost = 'load';
const supportedOperations = ['image', 'generated-image', 'doc-image', 'audio'] as const;
let isMediaProtocolHandlerRegistered = false;
const logger = new Logger('MediaProtocol');
type MediaBackend = Pick<AppServerProcessIdentity, 'apiPort' | 'rendererSessionToken'>;

function textResponse(message: string, status: number): Response {
  return new Response(message, { status });
}

function decodeBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }

  try {
    const padding = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
    return Buffer.from(`${value}${padding}`, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

function isSupportedOperation(value: string): value is (typeof supportedOperations)[number] {
  return supportedOperations.some(operation => operation === value);
}

/**
 * 需要按业务归属核对的图片由 App Server 读取：数据库和对话目录准入都只属于它，
 * Main 只把解码后的内容转给固定端点，不解析、不当路径用，也不能初始化第二个数据库 owner。
 */
const backendImageEndpoints = {
  'asset-image': (assetId: string) => `/api/v1/markdown/assets/images/${encodeURIComponent(assetId)}/content`,
  'conversation-image': (request: string) => `/api/v1/conversation/file-images/content?request=${encodeURIComponent(request)}`,
} as const;

function isBackendImageOperation(value: string): value is keyof typeof backendImageEndpoints {
  return value === 'asset-image' || value === 'conversation-image';
}

function buildFileFetchOptions(request: Pick<Request, 'headers'>): { headers?: Headers } {
  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) {
    return {};
  }

  const headers = new Headers();
  headers.set('range', rangeHeader);
  return { headers };
}

export function registerMediaProtocolSchemeAsPrivileged(): void {
  protocol.registerSchemesAsPrivileged([getMediaProtocolPrivilegedScheme()]);
}

export async function handleMediaProtocolRequest(request: Pick<Request, 'url' | 'headers'>, backend: MediaBackend): Promise<Response> {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return textResponse('bad request', 400);
  }

  if (url.protocol !== `${mediaScheme}:` || url.hostname !== mediaLoadHost) {
    return textResponse('not found', 404);
  }

  const pathSegments = url.pathname.split('/').filter((segment) => segment.length > 0);
  if (pathSegments.length !== 2 || url.search) {
    return textResponse('not found', 404);
  }

  const [operation, encodedPath] = pathSegments;
  if (isBackendImageOperation(operation)) {
    const reference = decodeBase64Url(encodedPath);
    if (!reference) return textResponse('bad request', 400);
    try {
      return await net.fetch(`http://127.0.0.1:${backend.apiPort}${backendImageEndpoints[operation](reference)}`, {
        headers: { 'x-api-token': backend.rendererSessionToken },
        redirect: 'error',
      });
    } catch (error) {
      // 不记引用内容：对话图片的引用里有用户的文件名。
      logger.error('图片后端请求失败', { operation, errorName: error instanceof Error ? error.name : typeof error });
      return textResponse('image backend unavailable', 502);
    }
  }
  if (!isSupportedOperation(operation)) {
    return textResponse('forbidden', 403);
  }

  const decodedPath = decodeBase64Url(encodedPath);
  if (!decodedPath) {
    return textResponse('bad request', 400);
  }

  try {
    const { filePath } = await assertReadablePath(decodedPath, operation);
    return await net.fetch(pathToFileURL(filePath).toString(), buildFileFetchOptions(request));
  } catch (error) {
    if (isMediaFileMissing(error)) {
      return textResponse('not found', 404);
    }
    return textResponse('forbidden', 403);
  }
}

export function registerMediaProtocolHandler(backend: MediaBackend): void {
  if (isMediaProtocolHandlerRegistered) {
    return;
  }
  isMediaProtocolHandlerRegistered = true;

  protocol.handle(mediaScheme, request => handleMediaProtocolRequest(request, backend));
}
