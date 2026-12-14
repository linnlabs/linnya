import type { ComputedRef, Ref } from 'vue'
import type { Store, StoreDefinition } from 'pinia'
import type { FindMatch } from '../definitions/findReplace'

export interface FindReplaceStoreState {
  searchTerm: Ref<string>
  replaceTerm: Ref<string>
  matchCase: Ref<boolean>
  wholeWord: Ref<boolean>
  useRegex: Ref<boolean>
  matches: Ref<FindMatch[]>
  activeMatchIndex: Ref<number>
  isPanelVisible: Ref<boolean>
  focusRequestVersion: Ref<number>
}

export interface FindReplaceStoreGetters {
  hasMatches: ComputedRef<boolean>
  currentMatch: ComputedRef<FindMatch | null>
  matchCount: ComputedRef<number>
  displayPosition: ComputedRef<string>
}

export interface FindReplaceStoreActions {
  showPanel(): void
  hidePanel(): void
  togglePanel(): void
  setSearchTerm(term: string): void
  setReplaceTerm(term: string): void
  setMatchCase(value: boolean): void
  setWholeWord(value: boolean): void
  setUseRegex(value: boolean): void
  setMatches(newMatches: FindMatch[]): void
  setActiveMatchIndex(index: number): void
  nextMatch(): void
  prevMatch(): void
  reset(): void
  resetAll(): void
}

export type FindReplaceStore = Store<
  'findReplace',
  {
    searchTerm: string
    replaceTerm: string
    matchCase: boolean
    wholeWord: boolean
    useRegex: boolean
    matches: FindMatch[]
    activeMatchIndex: number
    isPanelVisible: boolean
    focusRequestVersion: number
  },
  {
    hasMatches: boolean
    currentMatch: FindMatch | null
    matchCount: number
    displayPosition: string
  },
  FindReplaceStoreActions
>

export const useFindReplaceStore: StoreDefinition<
  'findReplace',
  {
    searchTerm: string
    replaceTerm: string
    matchCase: boolean
    wholeWord: boolean
    useRegex: boolean
    matches: FindMatch[]
    activeMatchIndex: number
    isPanelVisible: boolean
    focusRequestVersion: number
  },
  {
    hasMatches: boolean
    currentMatch: FindMatch | null
    matchCount: number
    displayPosition: string
  },
  FindReplaceStoreActions
>
