import type { Extension } from '@tiptap/core'
import type { SearchOptions } from '../definitions/findReplace'
import type { FindReplaceStore } from '../store/useFindReplaceStore'

export interface FindReplaceNavigateOptions {
  /** 是否在跳转到匹配项后将焦点切回正文；默认 true，查找面板内导航传 false 保持焦点在查找框。 */
  focus?: boolean
}

export interface FindReplaceClearOptions {
  /** 是否在关闭查找并清除高亮后把焦点归还正文（有匹配收在匹配词末尾，无匹配回到打开前位置）。 */
  restoreFocus?: boolean
}

export interface FindReplaceOriginSelection {
  kind: 'text' | 'node'
  pos: number
}

export interface FindReplaceExtensionOptions {
  store: FindReplaceStore | null
}

export interface FindReplaceExtensionStorage {
  handlerIds: symbol[]
  cancelScroll: (() => void) | null
  originSelection: FindReplaceOriginSelection | null
  sessionActive: boolean
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findReplace: {
      captureSearchOrigin: () => ReturnType
      setActiveMatchIndex: (index: number) => ReturnType
      search: (searchTerm: string, options?: SearchOptions) => ReturnType
      findNext: (options?: FindReplaceNavigateOptions) => ReturnType
      findPrev: (options?: FindReplaceNavigateOptions) => ReturnType
      replaceCurrent: (replaceTerm: string) => ReturnType
      replaceAll: (replaceTerm: string) => ReturnType
      clearSearch: (options?: FindReplaceClearOptions) => ReturnType
    }
  }
}

export declare const FindReplaceExtension: Extension<
  FindReplaceExtensionOptions,
  FindReplaceExtensionStorage
>

export declare function createFindReplaceExtension(
  store: FindReplaceStore,
): Extension<FindReplaceExtensionOptions, FindReplaceExtensionStorage>
