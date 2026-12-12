<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { mountCommandApprovalPage } from '../orchestration/useCommandApproval';

// 审批订阅跟随整页生命周期，界面由当前对话中的 CommandApprovalPanel 渲染。
defineOptions({ render: () => null });

const lifetime = new AbortController();

onMounted(() => {
  // openPage 仍在 IPC 往返中时也要能结束本页，不能等待响应后才取得清理函数。
  void mountCommandApprovalPage(undefined, lifetime.signal);
});

onBeforeUnmount(() => lifetime.abort());
</script>
