// @vitest-environment jsdom

import { renderToString } from 'vue/server-renderer';
import { createSSRApp } from 'vue';
import { createPinia } from 'pinia';
import { it, expect, vi } from 'vitest';
import BaseDocumentPage from '../base/src/renderer/features/baseDocument/BaseDocumentPage.vue';
import { openedTable } from '../base/src/renderer/features/baseDocument/openedTable';
import { layoutSchema } from '../base/src/shared/features/baseDocument/layout';

const receive = vi.hoisted(() => vi.fn<(props: unknown) => void>());
vi.mock('../base/src/renderer/features/grid', async importOriginal => {
  const original = await importOriginal<typeof import('../base/src/renderer/features/grid')>();
  const { defineComponent, h } = await import('vue');
  // 用已声明列菜单能力的消费者验收页面边界；网格手势由其实现自己的测试。
  return {
    ...original,
    BaseGrid: defineComponent({
      props: { table: Object, columns: Array, hiddenColumns: Array, invalidReferences: Array },
      setup(props) {
        receive(props);
        return () => h('p', { role: 'status' }, '待复核字段已失效');
      },
    }),
  };
});
it('delivers hidden choices with their original identities and leaves the single notice to the grid', async () => {
  const option = { id: 'pending', name: '待审', category: 'review', color: 'blue' };
  const ref = { columnId: 'gone', label: '旧分类', usage: 'filter' };
  openedTable.value = {
    documentId: 'quotes',
    layout: layoutSchema.parse({
      formatVersion: 2,
      revision: 7,
      columns: [
        {
          columnId: 'product',
          label: '品名',
          type: 'text',
          tagId: 'register',
          settings: { multiline: true },
        },
        { columnId: 'stage', type: 'status', tagId: 'register', options: [option] },
      ],
      views: [
        {
          id: 'v',
          name: '报价',
          type: 'grid',
          visibleColumns: [{ columnId: 'product', width: 210 }],
          invalidReferences: [ref],
          filter: { kind: 'all', terms: [] },
          order: { hasSort: false, sorts: [] },
          group: null,
          rowHeight: 36,
        },
      ],
    }),
  };
  try {
    const html = await renderToString(createSSRApp(BaseDocumentPage).use(createPinia()));
    const hiddenColumns = [
      expect.objectContaining({ id: 'stage', tagId: 'register', options: [option] }),
    ];
    expect(receive).toHaveBeenCalledWith(
      expect.objectContaining({
        table: expect.objectContaining({
          columnIds: ['product'],
          hiddenColumns,
          invalidReferences: [ref],
        }),
        columns: [
          expect.objectContaining({
            id: 'product',
            width: 210,
            settings: { multiline: true },
            tagId: 'register',
          }),
        ],
        hiddenColumns,
      })
    );
    expect(html.match(/role="status"/gu)).toHaveLength(1);
  } finally {
    openedTable.value = null;
  }
});
