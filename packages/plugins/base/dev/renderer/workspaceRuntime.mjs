import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { GlobalNotificationBar, startNotificationAutoDismissal, useNotificationStore } from '@app/notification';
import '@app/notification/styles/GlobalNotificationBar.css';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';

// 独立页没有桌面宿主。直接挂载宿主的通知区，让开发夹具也能操作撤销和清除标注。
const app = createApp(GlobalNotificationBar).use(createPinia());
app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_key, fallback) => fallback });
const store = useNotificationStore();
app.onUnmount(startNotificationAutoDismissal(store));
app.mount(document.body.appendChild(document.createElement('div')));
if (import.meta.hot) import.meta.hot.dispose(() => app.unmount());

export const showWorkspaceNotification = store.show;
export const hideWorkspaceNotification = store.hide;
