import { registerMessageCatalogs, unregisterMessageCatalogOwner, useLocalization } from '@app/localization';

const zh = {
  installed: '已安装的 Skill', install: '从文件夹安装…', refresh: '刷新',
  groupUser: '我的 Skill', groupBuiltin: '内置', groupPlugin: '插件',
  tagUser: '我的 Skill', tagBuiltin: '内置', tagPlugin: '插件',
  emptyUser: '暂无自定义 Skill。可在对话中由 Agent 将常用流程整理为 Skill，或从文件夹安装。',
  unavailable: '不可用',
  chooseFolder: '选择包含 SKILL.md 的文件夹', pickerUnavailable: '当前环境无法打开文件夹选择器。',
  sourceTitle: '{name} · {count} 个文件',
  installTitle: '安装 Skill', installConfirm: '安装',
  installMessage: '安装后，Agent 将在适用任务中自动调用。请仅安装可信来源的 Skill。',
  replaceTitle: '替换已有 Skill', replaceConfirm: '替换',
  replaceMessage: 'Skill「{name}」已安装。继续操作将使用所选文件夹完整替换当前内容，包含本地修改。',
  upgrade: '从文件夹升级…', upgradeTitle: '升级 Skill', upgradeConfirm: '升级',
  upgradeMessage: '将使用所选文件夹完整替换当前内容（包含本地修改），此操作无法撤销。',
  upgradeMismatch: '所选文件夹中的 Skill 名称为「{found}」，与当前 Skill「{name}」不一致。',
  remove: '卸载', removeTitle: '卸载 Skill「{name}」', removeConfirm: '卸载',
  removeMessage: '将永久删除该 Skill 的全部文件，后续可重新安装。',
  save: '保存', saveHint: '保存后从下一次对话生效', readonly: '内置与插件 Skill 为只读。',
  files: '文件', unsaved: '未保存',
  viewFiles: '查看文件', editContent: '编辑 Skill 内容', viewContent: '查看 Skill 内容',
  selectSkill: '请选择 Skill 以查看详情。',
  remoteImage: '远程图片',
  previewHint: '点击编辑', fileCount: '{count} 个文件', readFailed: '文件读取失败，请重新选择后重试。',
  discardTitle: '放弃未保存的修改', discardConfirm: '放弃修改', keepEditing: '继续编辑',
  discardMessage: '关闭或切换后，当前未保存的内容会丢失。',
  cancel: '取消',
  installedSuccess: '已安装 Skill「{name}」。', upgradedSuccess: '已升级 Skill「{name}」。',
  removedSuccess: '已卸载 Skill「{name}」。', savedSuccess: '已保存。',
  failed: '操作失败，请检查文件内容后重试。',
};
const en: Record<keyof typeof zh, string> = {
  installed: 'Installed skills', install: 'Install from folder…', refresh: 'Refresh',
  groupUser: 'My skills', groupBuiltin: 'Built-in', groupPlugin: 'Plugins',
  tagUser: 'My skill', tagBuiltin: 'Built-in', tagPlugin: 'Plugin',
  emptyUser: 'No custom skills yet. Ask the agent in a conversation to create a skill from a workflow, or install one from a folder.',
  unavailable: 'Unavailable',
  chooseFolder: 'Choose a folder that contains SKILL.md', pickerUnavailable: 'The folder picker is not available here.',
  sourceTitle: '{name} · {count} files',
  installTitle: 'Install skill', installConfirm: 'Install',
  installMessage: 'After installing, the agent uses it automatically when a task fits. Only install skills from sources you trust.',
  replaceTitle: 'Replace existing skill', replaceConfirm: 'Replace',
  replaceMessage: 'Skill "{name}" is already installed. Continuing replaces its current content with this folder, including your local edits.',
  upgrade: 'Upgrade from folder…', upgradeTitle: 'Upgrade skill', upgradeConfirm: 'Upgrade',
  upgradeMessage: 'The current content, including your local edits, will be replaced by this folder. This cannot be undone.',
  upgradeMismatch: 'The skill in this folder is named "{found}", which does not match the current skill "{name}".',
  remove: 'Uninstall', removeTitle: 'Uninstall skill "{name}"', removeConfirm: 'Uninstall',
  removeMessage: 'All files of this skill will be deleted permanently. You can install it again later.',
  save: 'Save', saveHint: 'Takes effect from the next conversation', readonly: 'Built-in and plugin skills are read-only.',
  files: 'Files', unsaved: 'Unsaved',
  viewFiles: 'View files', editContent: 'Edit skill content', viewContent: 'View skill content',
  selectSkill: 'Select a skill to view its details.',
  remoteImage: 'Remote image',
  previewHint: 'Click to edit', fileCount: '{count} files', readFailed: 'Could not read the file. Select it again to retry.',
  discardTitle: 'Discard unsaved changes', discardConfirm: 'Discard changes', keepEditing: 'Keep editing',
  discardMessage: 'Unsaved content is lost when you close or switch.',
  cancel: 'Cancel',
  installedSuccess: 'Installed skill "{name}".', upgradedSuccess: 'Upgraded skill "{name}".',
  removedSuccess: 'Uninstalled skill "{name}".', savedSuccess: 'Saved.',
  failed: 'The operation failed. Check the file content and try again.',
};

export type SkillMessageKey = keyof typeof zh;
export type SkillMessageResolver = (key: SkillMessageKey, params?: Record<string, string | number>) => string;

let registered = false;
import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner('skills');
  registered = false;
});
export function useSkillMessages(): SkillMessageResolver {
  if (!registered) {
    const entries = (values: Record<SkillMessageKey, string>) => Object.fromEntries(
      Object.entries(values).map(([key, value]) => [`skills.${key}`, value]));
    registerMessageCatalogs({ owner: 'skills', catalogs: { 'zh-CN': entries(zh), 'en-US': entries(en) } });
    registered = true;
  }
  const { message } = useLocalization();
  return (key, params) => message(`skills.${key}`, zh[key], params);
}
