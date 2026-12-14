import type { Extension } from '@tiptap/core'
import type { SearchOptions } from '../definitions/findReplace'
import type { FindReplaceStore } from '../store/useFindReplaceStore'

export interface FindReplaceNavigateOptions {
  /** 是否在跳转到匹配项后将焦点切回正文；默认 true，查找面板内导航传 false 保持焦点在查找框。 */
  focus?: boolean
}

export interface FindReplaceExtensionOptions {
  store: FindReplaceStore | null
}

export interface FindReplaceExtensionStorage {
  handlerIds: symbol[]
  cancelScroll: (() => void) | null
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findReplace: {
      setActiveMatchIndex: (index: number) => ReturnType
      search: (searchTerm: string, options?: SearchOptions) => ReturnType
      findNext: (options?: FindReplaceNavigateOptions) => ReturnType
      findPrev: (options?: FindReplaceNavigateOptions) => ReturnType
      replaceCurrent: (replaceTerm: string) => ReturnType
      replaceAll: (replaceTerm: string) => ReturnType
      clearSearch: () => ReturnType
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
