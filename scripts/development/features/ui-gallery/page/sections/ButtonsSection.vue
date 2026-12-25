<script setup lang="ts">
import { ActionButtons, BaseButton, IconButton, LinkButton } from '@linnya/renderer-ui';
import type { BaseButtonTone, BaseButtonVariant } from '@linnya/renderer-ui';
import {
  AddIcon,
  ChatIcon,
  ChevronIcon,
  CopyIcon,
  DeleteIcon,
  DownloadIcon,
  FullscreenIcon,
  HistoryIcon,
  LinkIcon,
  LinnyaIcon,
  MoreIcon,
  RefreshIcon,
  SettingsIcon,
  UploadIcon,
} from '@linnya/renderer-ui/icons';
import GalleryBlock from '../ui/GalleryBlock.vue';
import GalleryRow from '../ui/GalleryRow.vue';

const VARIANTS: readonly { variant: BaseButtonVariant; text: string; use: string }[] = [
  { variant: 'primary', text: '保存', use: '区域内唯一的主操作' },
  { variant: 'secondary', text: '取消', use: '与主操作并列的次操作' },
  { variant: 'ghost', text: '重置', use: '容器内的次要操作' },
  { variant: 'plain', text: '更多选项', use: '工具栏、标题行的轻操作' },
  { variant: 'danger', text: '删除项目', use: '不可撤销的操作' },
  { variant: 'tint', text: '检查更新', use: '占满宽度的主操作，或与主操作并列的推荐操作' },
  { variant: 'outline', text: '新建知识库', use: '页面级入口' },
];

const OUTLINE_TONES: readonly { tone: BaseButtonTone; text: string }[] = [
  { tone: 'accent', text: '新建' },
  { tone: 'info', text: '导入文件' },
  { tone: 'neutral', text: '打开项目' },
  { tone: 'danger', text: '清空回收站' },
];

const PLAIN_TONES: readonly { tone: BaseButtonTone; text: string }[] = [
  { tone: 'neutral', text: '取消' },
  { tone: 'accent', text: '插入' },
  { tone: 'info', text: '同步' },
  { tone: 'danger', text: '移除' },
];

const ICON_SIZES = ['xs', 'sm', 'md', 'lg'] as const;
</script>

<template>
  <div class="gallery-section">
    <GalleryBlock title="BaseButton 层级" note="variant 表达操作在区域里的层级，而不是想要什么颜色。">
      <GalleryRow v-for="item in VARIANTS" :key="item.variant" :label="`${item.variant} · ${item.use}`">
        <BaseButton :variant="item.variant" size="sm">{{ item.text }}</BaseButton>
        <BaseButton :variant="item.variant" size="md">{{ item.text }}</BaseButton>
        <BaseButton :variant="item.variant" size="lg">{{ item.text }}</BaseButton>
        <BaseButton :variant="item.variant" size="md" disabled>{{ item.text }}</BaseButton>
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="色调与形状">
      <GalleryRow label="outline 色调">
        <BaseButton v-for="item in OUTLINE_TONES" :key="item.tone" variant="outline" :tone="item.tone" size="lg" shape="pill">
          <template #icon><AddIcon v-if="item.tone === 'accent'" /><UploadIcon v-else-if="item.tone === 'info'" /><DeleteIcon v-else-if="item.tone === 'danger'" /><SettingsIcon v-else /></template>
          {{ item.text }}
        </BaseButton>
      </GalleryRow>
      <GalleryRow label="plain 色调">
        <BaseButton v-for="item in PLAIN_TONES" :key="item.tone" variant="plain" :tone="item.tone" size="sm">{{ item.text }}</BaseButton>
      </GalleryRow>
      <GalleryRow label="ghost 的 danger · 面板里单独一个的删除入口">
        <BaseButton variant="ghost" tone="danger" size="sm"><template #icon><DeleteIcon /></template>删除</BaseButton>
        <BaseButton variant="ghost" tone="danger" size="md"><template #icon><DeleteIcon /></template>删除</BaseButton>
        <BaseButton variant="ghost" tone="danger" size="md" disabled><template #icon><DeleteIcon /></template>删除</BaseButton>
      </GalleryRow>
      <GalleryRow label="带图标">
        <BaseButton variant="primary" size="md"><template #icon><AddIcon /></template>新建对话</BaseButton>
        <BaseButton variant="secondary" size="md"><template #icon><DownloadIcon /></template>导出</BaseButton>
        <BaseButton variant="ghost" size="md"><template #icon><RefreshIcon /></template>重新生成</BaseButton>
      </GalleryRow>
      <GalleryRow label="占满宽度">
        <div class="gallery-field gallery-stack">
          <BaseButton variant="tint" size="lg" block>检查更新</BaseButton>
          <BaseButton variant="outline" tone="accent" size="lg" block><template #icon><AddIcon /></template>新建知识库</BaseButton>
        </div>
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="IconButton" note="静止为三级文字色，悬停提亮并出现底色；active 用强调色浅底。">
      <GalleryRow v-for="size in ICON_SIZES" :key="size" :label="`${size}`">
        <IconButton :size="size" label="复制"><CopyIcon /></IconButton>
        <IconButton :size="size" label="刷新"><RefreshIcon /></IconButton>
        <IconButton :size="size" label="更多操作"><MoreIcon /></IconButton>
        <IconButton :size="size" label="设置" active><SettingsIcon /></IconButton>
        <IconButton :size="size" label="删除" tone="danger"><DeleteIcon /></IconButton>
        <IconButton :size="size" label="不可用" disabled><DownloadIcon /></IconButton>
      </GalleryRow>
      <GalleryRow label="subtle">
        <IconButton size="lg" variant="subtle" label="添加"><AddIcon /></IconButton>
      </GalleryRow>
      <GalleryRow label="overlay">
        <div class="buttons__media">
          <IconButton variant="overlay" size="md" label="全屏"><FullscreenIcon /></IconButton>
          <IconButton variant="overlay" size="md" label="下载"><DownloadIcon /></IconButton>
          <IconButton variant="overlay" size="md" label="删除"><DeleteIcon /></IconButton>
        </div>
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="LinkButton" note="无内边距、无边框、透明底的行内文字按钮；字体、字号、行高与对齐继承外层。">
      <GalleryRow label="色调（inherit / secondary / muted / accent）">
        <LinkButton underline="hover">季度总结报告.md</LinkButton>
        <LinkButton tone="secondary" underline="always">清理</LinkButton>
        <LinkButton tone="muted">
          <template #icon><ChevronIcon direction="left" /></template>
          返回插件列表
        </LinkButton>
        <LinkButton tone="muted">
          展开全部
          <template #trailing><ChevronIcon direction="down" /></template>
        </LinkButton>
        <LinkButton tone="accent" underline="hover">
          <template #icon><LinkIcon /></template>
          获取 API Key
        </LinkButton>
      </GalleryRow>
      <GalleryRow label="截断与禁用">
        <div class="buttons__link-narrow">
          <LinkButton underline="hover">
            讨论 2026 年第四季度产品路线图与里程碑排期
            <template #trailing><ChatIcon /></template>
          </LinkButton>
        </div>
        <LinkButton tone="secondary" underline="always" disabled>清理中</LinkButton>
        <LinkButton tone="accent" underline="hover" disabled>导出 JSON</LinkButton>
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="ActionButtons" note="对话框、表单底部的主次按钮组：次操作在左、主操作在右。">
      <GalleryRow label="默认"><ActionButtons primary-action-text="保存" secondary-action-text="取消" /></GalleryRow>
      <GalleryRow label="危险"><ActionButtons primary-variant="danger" primary-action-text="删除" secondary-action-text="取消" /></GalleryRow>
      <GalleryRow label="轻强调"><ActionButtons primary-variant="accent" primary-action-text="开始分析" secondary-action-text="稍后" /></GalleryRow>
      <GalleryRow label="胶囊 · ghost 次操作"><ActionButtons shape="pill" secondary-variant="ghost" primary-action-text="确认" secondary-action-text="返回" /></GalleryRow>
      <GalleryRow label="主操作不可用"><ActionButtons is-primary-action-disabled primary-action-text="发送" secondary-action-text="取消" /></GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="tint 作推荐操作" note="新建项目弹窗、文件树空状态、审阅面板里的推荐操作。">
      <GalleryRow label="新建项目 · 由 Linnya 创建">
        <ActionButtons primary-variant="accent" :show-secondary-action="false" primary-action-text="AI 辅助创建">
          <template #primary-content><LinnyaIcon class="buttons__linnya" /><span>AI 辅助创建</span></template>
        </ActionButtons>
        <ActionButtons primary-action-text="创建" secondary-action-text="取消" />
      </GalleryRow>
      <GalleryRow label="文件树空状态">
        <div class="gallery-field">
          <ActionButtons class="buttons__full" primary-variant="accent" :show-secondary-action="false" primary-action-text="让 Linnya 初始化项目" :primary-button-attributes="{ class: 'buttons__full-button' }">
            <template #primary-content><LinnyaIcon class="buttons__linnya" /><span>让 Linnya 初始化项目</span></template>
          </ActionButtons>
        </div>
      </GalleryRow>
      <GalleryRow label="审阅面板">
        <BaseButton variant="tint" size="md"><template #icon><HistoryIcon /></template>查看 3 条审阅历史</BaseButton>
      </GalleryRow>
    </GalleryBlock>
  </div>
</template>

<style>
.buttons__linnya {
  width: 14px;
  height: 14px;
}

.buttons__full,
.buttons__full-button {
  width: 100%;
}

.buttons__link-narrow {
  display: flex;
  width: 180px; /* scale-exempt: 演示截断的固定窄容器 */
  min-width: 0;
  overflow: hidden;
}

.buttons__media {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  gap: var(--space-1);
  width: 280px; /* scale-exempt: 版面尺寸 */
  height: 120px; /* scale-exempt: 版面尺寸 */
  padding: var(--space-2);
  border-radius: var(--radius-lg);
  /* 图片覆盖层按钮叠在内容上，示意内容用固定深色渐变，不随主题变化。 */
  background: linear-gradient(
    150deg,
    color-mix(in srgb, var(--color-accent) 45%, var(--color-black)),
    color-mix(in srgb, var(--color-black) 85%, var(--color-white))
  );
}
</style>
