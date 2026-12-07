/** 供定时任务宿主与语义周期字段共用，单独的入口让只读 DTO 的调用方无需加载 Croner。 */
export {
  clockFor,
  compileSchedule,
  nextScheduledTime,
  previewSchedule,
  type CompiledSchedule,
} from './scheduled-tasks/functions/scheduleTime';
