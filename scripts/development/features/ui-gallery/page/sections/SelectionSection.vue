<script setup lang="ts">
import { ref } from 'vue';
import {
  CustomCheckbox,
  CustomRadio,
  NavList,
  NavListItem,
  OptionGroup,
  SegmentedTabs,
  Switch,
  StatusBadge,
  TagChip,
  type SegmentedTabItem,
} from '@linnya/renderer-ui';
import { AddIcon, AppsIcon, ClockIcon, FolderIcon, GridIcon, GroupListIcon, TagIcon } from '@linnya/renderer-ui/icons';
import GalleryBlock from '../ui/GalleryBlock.vue';
import GalleryRow from '../ui/GalleryRow.vue';

const autoSave = ref(true);
const webSearch = ref(false);
const sources = ref<Array<string | number | boolean>>(['docs']);
const density = ref('comfortable');
const switchOn = ref(true);
const switchOff = ref(false);
const filter = ref('all');
const view = ref('files');
const fontScale = ref<'small' | 'standard' | 'large'>('standard');
const layout = ref<'list' | 'grid'>('list');
const tags = ref(['路线图', '季度复盘', '投资人']);
const navEntry = ref('plugins');
const navTag = ref('research');
const NAV_TAGS = [
  { id: 'research', name: '调研', count: 12 },
  { id: 'weekly', name: '周报', count: 4 },
  { id: 'long', name: '二零二六年第四季度市场与竞争格局专题研究', count: 1 },
];

const FILTER_TABS: SegmentedTabItem[] = [
  { id: 'all', label: '全部', count: 24 },
  { id: 'documents', label: '文档', count: 12 },
  { id: 'canvas', label: '画布', count: 3 },
  { id: 'slides', label: '演示稿', count: 9 },
  { id: 'archived', label: '已归档', disabled: true },
];

const VIEW_TABS: SegmentedTabItem[] = [
  { id: 'files', label: '文件' },
  { id: 'conversations', label: '对话' },
  { id: 'knowledge', label: '知识库' },
];

const FONT_SCALES = [
  { value: 'small', label: '小' },
  { value: 'standard', label: '标准' },
  { value: 'large', label: '大' },
] as const;

const LAYOUTS = [
  { value: 'list', label: '列表', icon: GroupListIcon },
  { value: 'grid', label: '网格', icon: GridIcon },
] as const;

function removeTag(tag: string) {
  tags.value = tags.value.filter(item => item !== tag);
}
</script>

<template>
  <div class="gallery-section">
    <GalleryBlock title="复选与单选">
      <GalleryRow label="CustomCheckbox">
        <CustomCheckbox v-model="autoSave">自动保存</CustomCheckbox>
        <CustomCheckbox v-model="webSearch">联网搜索</CustomCheckbox>
        <CustomCheckbox :model-value="true" disabled>不可更改</CustomCheckbox>
        <CustomCheckbox :model-value="false" disabled>不可选择</CustomCheckbox>
      </GalleryRow>
      <GalleryRow label="多选与说明" align="start">
        <div class="gallery-stack">
          <CustomCheckbox v-model="sources" value="docs">
            项目文档
            <template #description>回答时引用项目里的文档与画布。</template>
          </CustomCheckbox>
          <CustomCheckbox v-model="sources" value="knowledge">
            知识库
            <template #description>检索已关联的知识库原文。</template>
          </CustomCheckbox>
        </div>
      </GalleryRow>
      <GalleryRow label="CustomRadio">
        <CustomRadio v-model="density" value="comfortable" name="density">宽松</CustomRadio>
        <CustomRadio v-model="density" value="compact" name="density">紧凑</CustomRadio>
        <CustomRadio v-model="density" value="locked" name="density" disabled>不可选择</CustomRadio>
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="开关">
      <GalleryRow label="Switch">
        <Switch v-model="switchOn" ariaLabel="开启" />
        <Switch v-model="switchOff" ariaLabel="关闭" />
        <Switch :model-value="true" disabled ariaLabel="开启且禁用" />
        <Switch :model-value="false" disabled ariaLabel="关闭且禁用" />
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="导航列表" note="侧栏入口、设置导航与主从列表共用的一种行；语义（按钮、页签、选项）由调用方给。">
      <GalleryRow label="侧栏入口" align="start">
        <NavList class="gallery-field" aria-label="侧栏入口">
          <NavListItem @click="navEntry = 'new'">
            <template #icon><AddIcon /></template>
            新对话
          </NavListItem>
          <NavListItem :selected="navEntry === 'plugins'" :aria-current="navEntry === 'plugins' ? 'page' : undefined" @click="navEntry = 'plugins'">
            <template #icon><AppsIcon /></template>
            插件
          </NavListItem>
          <NavListItem :selected="navEntry === 'tasks'" :aria-current="navEntry === 'tasks' ? 'page' : undefined" @click="navEntry = 'tasks'">
            <template #icon><ClockIcon /></template>
            定时任务
            <template #trailing>3</template>
          </NavListItem>
          <NavListItem disabled>
            <template #icon><FolderIcon /></template>
            禁用
          </NavListItem>
        </NavList>
      </GalleryRow>
      <GalleryRow label="主从列表" align="start">
        <NavList class="gallery-field" role="listbox" aria-label="标签">
          <NavListItem
            v-for="tag in NAV_TAGS"
            :key="tag.id"
            role="option"
            :selected="navTag === tag.id"
            :aria-selected="navTag === tag.id"
            @click="navTag = tag.id"
          >
            {{ tag.name }}
            <template #trailing>{{ tag.count }}</template>
          </NavListItem>
        </NavList>
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="页签" note="切换下面显示哪一页内容。下划线只有一根，在页签之间滑动。">
      <GalleryRow label="带数量"><SegmentedTabs v-model="filter" :tabs="FILTER_TABS" aria-label="类型筛选" /></GalleryRow>
      <GalleryRow label="普通"><SegmentedTabs v-model="view" :tabs="VIEW_TABS" aria-label="视图" /></GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="几选一的选项" note="选一个设置或一种显示方式，当场生效；切换页面内容用页签。">
      <GalleryRow label="文字"><OptionGroup v-model="fontScale" :options="FONT_SCALES" label="字号" /></GalleryRow>
      <GalleryRow label="图标"><OptionGroup v-model="layout" :options="LAYOUTS" icon-only label="布局" /></GalleryRow>
      <GalleryRow label="占满一行 · 禁用">
        <OptionGroup v-model="fontScale" class="gallery-field" :options="FONT_SCALES" stretch label="字号（占满一行）" />
        <OptionGroup v-model="fontScale" :options="FONT_SCALES" disabled label="字号（不可用）" />
      </GalleryRow>
    </GalleryBlock>

    <GalleryBlock title="标签">
      <GalleryRow label="StatusBadge"><StatusBadge label="实验性" /></GalleryRow>
      <GalleryRow label="TagChip">
        <TagChip label="研究" />
        <TagChip label="项目文件夹"><template #icon><FolderIcon /></template></TagChip>
        <TagChip v-for="tag in tags" :key="tag" :label="tag" closable @close="removeTag(tag)">
          <template #icon><TagIcon /></template>
        </TagChip>
      </GalleryRow>
    </GalleryBlock>
  </div>
</template>
