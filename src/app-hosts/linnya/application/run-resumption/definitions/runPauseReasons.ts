/** Host 自己写进运行登记的暂停原因。其余原因是 Linnkit 的 `ENGINE_ERROR_CODES`。 */

/** 用户在对话里暂停，或更新应用前统一暂停。 */
export const USER_PAUSE_REASON = 'user_pause';

/** 应用退出时还没结束的运行，下次启动恢复时收口成这个原因。 */
export const APPLICATION_RESTART_PAUSE_REASON = 'application restarted before run reached terminal status';
