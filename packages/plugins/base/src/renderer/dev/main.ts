import { createApp } from 'vue';
import '@linnya/renderer-ui/tokens.css';
import BaseTable from '../features/baseDocument/BaseTable.vue';
import '../features/baseDocument/baseTable.css';
import { baseText } from '../features/localization/messages';
import { createMemoryRowWindowSource } from './memoryRowWindowSource';

declare global {
  interface Window {
    baseFixture: ReturnType<typeof createMemoryRowWindowSource>;
  }
}

const params = new URLSearchParams(location.search);
const fixture = createMemoryRowWindowSource({
  rows: Number(params.get('rows') ?? 100000),
  columns: Number(params.get('columns') ?? 12),
  delayMs: Number(params.get('delayMs') ?? 0),
});
// 探针和根组件共享同一个实例，写入、通知和再次读取都观察同一份数据。
window.baseFixture = fixture;
createApp(BaseTable, { table: fixture, emptyText: baseText('base.document.empty').fallback }).mount(
  '#app'
);
