import { describe, expect, it } from 'vitest'
import type { BlockHistoryUiState } from '../definitions/blockHistory'
import { readHistoryModeBlockIds } from './readHistoryModeBlockIds'

function state(mode: BlockHistoryUiState['mode']): BlockHistoryUiState {
  return {
    mode,
    isLoading: false,
  }
}

describe('readHistoryModeBlockIds', () => {
  it('returns only blocks whose history mode is active', () => {
    expect(readHistoryModeBlockIds({
      'block-a': state('none'),
      'block-b': state('side-by-side'),
      'block-c': state('side-by-side'),
      '': state('side-by-side'),
    })).toEqual(['block-b', 'block-c'])
  })
})
