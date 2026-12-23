/**
 * Supervisor 启动恢复未收口运行写下的暂停原因。
 * 它标记上个进程退出时仍在运行的执行，不是这次运行自己的失败原因。
 */
export const PROCESS_RESTART_PAUSE_REASON = 'application restarted before run reached terminal status';
