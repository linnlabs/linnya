import { Extension } from '@tiptap/core';
import { Plugin } from 'prosemirror-state';
import { STREAMING_PLUGIN_KEY } from './definitions/streamingPluginKey';
import { mapStreamingStatePositions } from './functions/mapStreamingStatePositions';

export { STREAMING_PLUGIN_KEY };

export const StreamingMarkdown = Extension.create({
  name: 'streamingMarkdown',

  addProseMirrorPlugins() {
    return [new Plugin({
      key: STREAMING_PLUGIN_KEY,
      state: {
        init: () => ({
          isActiveStream: false,
          streamingError: null,
          currentInsertPos: null,
          initialBlockContext: null,
          hasProcessedFirstEventYet: false,
        }),
        apply(tr, state) {
          const update = tr.getMeta(STREAMING_PLUGIN_KEY);
          if (update) return { ...state, ...update };
          // 用户可以在请求期间输入或撤销，后续分片应跟随文档中的原插入位置。
          return state.isActiveStream && tr.docChanged ? mapStreamingStatePositions(state, tr.mapping) : state;
        },
      },
    })];
  },

  addCommands() {
    return {
      setStreamingState: update => ({ tr }) => {
        tr.setMeta(STREAMING_PLUGIN_KEY, update);
        return true;
      },
    };
  },
});
