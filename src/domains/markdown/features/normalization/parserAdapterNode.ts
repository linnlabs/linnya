import { isRecord } from '@linnya/foundation';
/**
 * @file parserAdapterNode.ts
 * @description Node/Electron main 侧的 parser-wasm 适配器。
 */

import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { getProjectRoot } from '../../../../shared/utils/pathManager';
import type { WasmBlockEventLike } from './types';


type StreamingParserInstance = {
  process_chunk: (chunk: string) => Promise<unknown> | unknown;
  finalize_parsing: () => Promise<unknown> | unknown;
  free?: () => void;
};

type WasmParserApi = {
  init: () => Promise<unknown>;
  StreamingParser: new () => StreamingParserInstance;
};

let cachedApiPromise: Promise<WasmParserApi> | null = null;
let cachedSyncParserCtor: (new () => StreamingParserInstance) | null = null;
const NODE_WASM_ENTRY_RELATIVE_PATH = 'packages/parser-wasm/pkg-node/parser_wasm.js';



function isCallable(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === 'function';
}

function isStreamingParserConstructor(value: unknown): value is new () => StreamingParserInstance {
  return typeof value === 'function';
}

function getFunction(value: unknown, key: string): ((...args: unknown[]) => unknown) | null {
  if (!isRecord(value)) return null;
  const candidate = value[key];
  return isCallable(candidate) ? candidate : null;
}

function getConstructor(value: unknown, key: string): (new () => StreamingParserInstance) | null {
  if (!isRecord(value)) return null;
  const candidate = value[key];
  return isStreamingParserConstructor(candidate) ? candidate : null;
}

/**
 * 解析 Electron main / Node 侧可用的 wasm 入口。
 *
 * 中文说明：
 * - 后端只允许加载 `wasm-pack --target nodejs` 的产物；
 * - 明确禁止回退到 `pkg/` 的 web 版 wrapper，否则会在 Node 环境里走 fetch 初始化并失败；
 * - 这样一旦开发链路漏掉 `build:wasm`，错误会被立即暴露，而不是继续把 placeholder 当成真实块文档。
 */
export function resolveNodeParserModulePath(applicationRoot: string = getProjectRoot()): string {
  // App Server 的 cwd 是用户数据目录。只消费 Host 冻结的资源根，发布包对应
  // app.asar.unpacked；不能从当前目录搜索源码，也不能加载 web target 代替 Node wrapper。
  const modulePath = path.resolve(applicationRoot, NODE_WASM_ENTRY_RELATIVE_PATH);
  if (fs.existsSync(modulePath)) return modulePath;
  throw new Error(
    [
      '未找到 Node 侧 parser-wasm 产物（pkg-node）。',
      '后端 Markdown 规范化只允许使用 nodejs target 的 wasm wrapper，不能回退到 web 版 pkg。',
      '请先执行 `npm run build:wasm`，或使用会预构建 wasm 的 Electron 开发流程。',
      '已检查路径：',
      modulePath
    ].join('\n')
  );
}

async function importLocalParserModule(): Promise<unknown> {
  const modulePath = resolveNodeParserModulePath();
  return createRequire(modulePath)(modulePath);
}

export function resetNodeParserApiCacheForTests(): void {
  cachedApiPromise = null;
  cachedSyncParserCtor = null;
}

async function loadParserApi(): Promise<WasmParserApi> {
  if (cachedApiPromise) {
    return cachedApiPromise;
  }

  cachedApiPromise = (async () => {
    const importedModule = await importLocalParserModule();
    const init =
      getFunction(importedModule, 'default') ??
      getFunction(isRecord(importedModule) ? importedModule.default : null, 'default');
    const StreamingParser =
      getConstructor(importedModule, 'StreamingParser') ??
      getConstructor(isRecord(importedModule) ? importedModule.default : null, 'StreamingParser');

    if (!init || !StreamingParser) {
      if (!StreamingParser) {
        throw new Error('未能从 parser-wasm 模块解析出 StreamingParser。');
      }

      // 中文说明：
      // - `wasm-pack --target nodejs` 产物通过 CommonJS `require()` 加载时会在模块初始化阶段自动完成 wasm 启动；
      // - 这类产物通常不会再暴露 default init，因此这里需要接受“无 init、但有 StreamingParser”的合法形态。
      return {
        init: async () => {},
        StreamingParser
      };
    }

    return {
      init: async () => {
        await init();
      },
      StreamingParser
    };
  })().catch((error) => {
    // 中文说明：
    // - 初始化失败后必须清空缓存；
    // - 否则用户补跑 `build:wasm` 后，本进程仍会复用失败 Promise，只能靠重启恢复。
    cachedApiPromise = null;
    throw error;
  });

  return cachedApiPromise;
}

function normalizeBlockEvents(value: unknown): WasmBlockEventLike[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is WasmBlockEventLike => {
    return isRecord(item) && typeof item.block_type === 'string';
  });
}

/**
 * 使用 Node/Electron main 可用的 parser-wasm 解析完整 Markdown。
 */
export async function parseMarkdownToBlocksInNode(markdown: string): Promise<WasmBlockEventLike[]> {
  if (!markdown.trim()) {
    return [];
  }
  const api = await loadParserApi();
  await api.init();

  const parser = new api.StreamingParser();
  try {
    const chunkEvents = await parser.process_chunk(markdown);
    const finalEvents = await parser.finalize_parsing();
    return [
      ...normalizeBlockEvents(chunkEvents),
      ...normalizeBlockEvents(finalEvents)
    ];
  } finally {
    parser.free?.();
  }
}

function loadSyncParserConstructor(): new () => StreamingParserInstance {
  if (cachedSyncParserCtor) return cachedSyncParserCtor;
  const modulePath = resolveNodeParserModulePath();
  const loaded: unknown = createRequire(modulePath)(modulePath);
  const Parser = getConstructor(loaded, 'StreamingParser');
  if (!Parser) throw new Error('Node parser-wasm must expose a synchronous StreamingParser.');
  cachedSyncParserCtor = Parser;
  return Parser;
}

/** Node target 在 require 时完成初始化；VFS 同步只读投影复用同一 Rust parser。 */
export function parseMarkdownToBlocksInNodeSync(markdown: string): WasmBlockEventLike[] {
  if (!markdown.trim()) return [];
  const Parser = loadSyncParserConstructor();
  const parser = new Parser();
  try {
    const chunk = parser.process_chunk(markdown);
    const final = parser.finalize_parsing();
    if (chunk instanceof Promise || final instanceof Promise) {
      throw new Error('Node parser-wasm returned an asynchronous result to the synchronous VFS projection.');
    }
    return [...normalizeBlockEvents(chunk), ...normalizeBlockEvents(final)];
  } finally {
    parser.free?.();
  }
}
