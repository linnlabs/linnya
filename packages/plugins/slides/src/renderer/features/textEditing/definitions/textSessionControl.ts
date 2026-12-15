/**
 * 作用于当前文字输入会话本身的控件（例如失败横幅里的“放弃未保存的文字”）带这个属性。
 * 按下它不算点在输入框外：否则编辑器会先结束输入、把草稿再提交一次，控件自己的动作就落空了。
 * 带这个属性的控件要自己收起输入会话，并在按下时阻止默认行为，保留输入框焦点。
 */
export const TEXT_SESSION_CONTROL_ATTRIBUTE = 'data-slides-text-session-control';
