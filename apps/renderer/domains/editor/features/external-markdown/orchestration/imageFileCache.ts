import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { ImageFileLookup } from '../definitions/externalMarkdown'
import { requestImageFiles } from '../adapters/imageFilesPort'
import { readRootImage } from '../functions/prepareExternalRoots'

/**
 * 复制事件必须同步写剪贴板，路径却要问 App Server。
 * 所以在选区里出现图片时先查好、按编辑器缓存；复制时只读缓存，还没查到的按“没有写出”说明。
 * 同一地址指向的文件不会变（资产按内容存放、手动插图每次新文件名），缓存不用失效。
 */
const resolved = new WeakMap<object, Map<string, string | null>>()
const inflight = new WeakMap<object, Map<string, Promise<void>>>()

function cacheOf(owner: object): Map<string, string | null> {
  let cache = resolved.get(owner)
  if (!cache) { cache = new Map(); resolved.set(owner, cache) }
  return cache
}

export function imageFileLookup(owner: object): ImageFileLookup {
  const cache = cacheOf(owner)
  return src => cache.get(src)
}

export function collectImageSources(roots: readonly ProseMirrorNode[]): string[] {
  const sources: string[] = []
  for (const root of roots) {
    const image = readRootImage(root)
    if (image && typeof image.attrs.src === 'string' && image.attrs.src) sources.push(image.attrs.src)
  }
  return sources
}

/** 查还没查过的地址；同一地址同时只发一次，等待者共用那次请求。 */
export async function ensureImageFiles(owner: object, sources: readonly string[]): Promise<void> {
  const cache = cacheOf(owner)
  let running = inflight.get(owner)
  if (!running) { running = new Map(); inflight.set(owner, running) }
  const waits: Promise<void>[] = []
  const missing: string[] = []
  for (const src of new Set(sources)) {
    if (cache.has(src)) continue
    const current = running.get(src)
    if (current) waits.push(current)
    else missing.push(src)
  }
  if (missing.length > 0) {
    const request = requestImageFiles(missing).then(files => {
      for (const file of files) cache.set(file.src, file.path)
    }).finally(() => {
      for (const src of missing) running.delete(src)
    })
    for (const src of missing) running.set(src, request)
    waits.push(request)
  }
  await Promise.all(waits)
}
