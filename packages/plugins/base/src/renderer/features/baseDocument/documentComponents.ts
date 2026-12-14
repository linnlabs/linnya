// 三种视图在同一页内同步切换，集中在一个异步入口，避免切换页签时再次等待组件。
export { default as BaseDocumentPage } from './BaseDocumentPage.vue';
export { BaseBoardView } from '../board';
export { BaseGalleryView } from '../gallery';
export { BaseViewTabs } from '../viewTabs';
export { readFirstWindow } from './firstWindow';
