<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Check, ChevronDown, GitBranch, Search, User, X } from 'lucide-vue-next';
import type { GraphCommitNode, GraphDateRange, GraphFilters } from '@/types/graph';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{
    commits?: GraphCommitNode[];
    remoteBranches?: string[];
    modelValue?: GraphFilters;
    resultCount?: number;
  }>(),
  {
    commits: () => [],
    remoteBranches: () => [],
    modelValue: () => ({
      query: '',
      branch: '',
      author: '',
      dateRange: 'any' as GraphDateRange,
      path: '',
    }),
    resultCount: 0,
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', filters: GraphFilters): void;
  (e: 'searchAll', query: string): void;
  (e: 'search-all', query: string): void;
}>();

function triggerSearchAll() {
  const query = props.modelValue.query.trim();
  emit('searchAll', query);
  emit('search-all', query);
}

const { t } = useI18n();
const rootRef = ref<HTMLElement | null>(null);
const activeMenu = ref<'branch' | 'author' | 'date' | 'path' | null>(null);

const branchOptions = computed(() => {
  const remoteNames = new Set(props.remoteBranches);
  const names = props.commits.flatMap((commit) => [
    ...(commit.containing_branch_refs ?? []),
    ...commit.branch_refs,
  ]);
  return [...new Set(names)]
    .filter((name) => remoteNames.has(name))
    .sort((left, right) => left.localeCompare(right));
});

const authorOptions = computed(() =>
  [...new Set(props.commits.map((commit) => commit.author_name).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right)),
);

const dateOptions: Array<{ value: GraphDateRange; label: string }> = [
  { value: 'any', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
];

const dateLabel = computed(() =>
  dateOptions.find((option) => option.value === props.modelValue.dateRange)?.label ?? 'Date',
);

const hasActiveFilters = computed(() =>
  Boolean(
    props.modelValue.query
    || props.modelValue.branch
    || props.modelValue.author
    || props.modelValue.dateRange !== 'any'
    || props.modelValue.path,
  ),
);

function updateFilters(patch: Partial<GraphFilters>) {
  emit('update:modelValue', { ...props.modelValue, ...patch });
}

function toggleMenu(menu: Exclude<typeof activeMenu.value, null>) {
  activeMenu.value = activeMenu.value === menu ? null : menu;
}

function selectFilter(patch: Partial<GraphFilters>) {
  updateFilters(patch);
  activeMenu.value = null;
}

function clearFilters() {
  emit('update:modelValue', {
    query: '',
    branch: '',
    author: '',
    dateRange: 'any',
    path: '',
  });
  activeMenu.value = null;
}

function handleWindowClick(event: MouseEvent) {
  if (!rootRef.value?.contains(event.target as Node)) activeMenu.value = null;
}

onMounted(() => window.addEventListener('click', handleWindowClick));
onUnmounted(() => window.removeEventListener('click', handleWindowClick));
</script>

<template>
  <div ref="rootRef" class="h-[36px] border-b border-[var(--hig-hairline)] bg-[var(--hig-toolbar-bg)] flex items-center px-2.5 gap-1.5 select-none relative z-20">
    <label class="h-[26px] min-w-40 max-w-64 flex-1 flex items-center gap-1.5 rounded-[7px] border border-[var(--hig-hairline)] bg-[var(--hig-input-fill)] px-2.5 text-muted-foreground transition-all hover:bg-[var(--hig-hover-fill)] hover:border-[var(--hig-hairline-strong)] focus-within:bg-card focus-within:border-[hsl(var(--ring)/0.78)] focus-within:shadow-[0_0_0_2.5px_hsl(var(--ring)/0.16)]">
      <Search class="w-3.5 h-3.5 shrink-0" />
      <input
        :value="modelValue.query"
        class="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/65"
        :placeholder="t('Text or hash')"
        @input="updateFilters({ query: ($event.target as HTMLInputElement).value })"
        @keydown.enter="triggerSearchAll"
      />
      <button
        v-if="modelValue.query"
        class="hover:text-foreground transition-colors"
        :title="t('Clear')"
        @click="updateFilters({ query: '' })"
      >
        <X class="w-3 h-3" />
      </button>
    </label>

    <div class="relative">
      <button class="graph-filter-button" :class="{ 'is-active': modelValue.branch }" @click.stop="toggleMenu('branch')">
        <GitBranch class="w-3 h-3" />
        <span class="max-w-28 truncate">{{ modelValue.branch || t('Branch') }}</span>
        <ChevronDown class="w-3 h-3 transition-transform duration-150" :class="{ 'rotate-180': activeMenu === 'branch' }" />
      </button>
      <div v-if="activeMenu === 'branch'" class="arco-menu graph-filter-menu w-56">
        <button class="arco-menu-item graph-filter-option" @click="selectFilter({ branch: '' })">
          <Check class="w-3 h-3 text-primary" :class="modelValue.branch ? 'opacity-0' : ''" />
          <span>{{ t('All branches') }}</span>
        </button>
        <button v-for="branch in branchOptions" :key="branch" class="arco-menu-item graph-filter-option" @click="selectFilter({ branch })">
          <Check class="w-3 h-3 text-primary" :class="modelValue.branch === branch ? '' : 'opacity-0'" />
          <span class="truncate">{{ branch }}</span>
        </button>
      </div>
    </div>

    <div class="relative">
      <button class="graph-filter-button" :class="{ 'is-active': modelValue.author }" @click.stop="toggleMenu('author')">
        <User class="w-3 h-3" />
        <span class="max-w-24 truncate">{{ modelValue.author || t('User') }}</span>
        <ChevronDown class="w-3 h-3 transition-transform duration-150" :class="{ 'rotate-180': activeMenu === 'author' }" />
      </button>
      <div v-if="activeMenu === 'author'" class="arco-menu graph-filter-menu w-52">
        <button class="arco-menu-item graph-filter-option" @click="selectFilter({ author: '' })">
          <Check class="w-3 h-3 text-primary" :class="modelValue.author ? 'opacity-0' : ''" />
          <span>{{ t('All users') }}</span>
        </button>
        <button v-for="author in authorOptions" :key="author" class="arco-menu-item graph-filter-option" @click="selectFilter({ author })">
          <Check class="w-3 h-3 text-primary" :class="modelValue.author === author ? '' : 'opacity-0'" />
          <span class="truncate">{{ author }}</span>
        </button>
      </div>
    </div>

    <div class="relative">
      <button class="graph-filter-button" :class="{ 'is-active': modelValue.dateRange !== 'any' }" @click.stop="toggleMenu('date')">
        <span>{{ modelValue.dateRange === 'any' ? t('Date') : t(dateLabel) }}</span>
        <ChevronDown class="w-3 h-3 transition-transform duration-150" :class="{ 'rotate-180': activeMenu === 'date' }" />
      </button>
      <div v-if="activeMenu === 'date'" class="arco-menu graph-filter-menu w-40">
        <button v-for="option in dateOptions" :key="option.value" class="arco-menu-item graph-filter-option" @click="selectFilter({ dateRange: option.value })">
          <Check class="w-3 h-3 text-primary" :class="modelValue.dateRange === option.value ? '' : 'opacity-0'" />
          <span>{{ t(option.label) }}</span>
        </button>
      </div>
    </div>

    <div class="relative">
      <button class="graph-filter-button" :class="{ 'is-active': modelValue.path }" @click.stop="toggleMenu('path')">
        <span class="max-w-28 truncate">{{ modelValue.path || t('Paths') }}</span>
        <ChevronDown class="w-3 h-3 transition-transform duration-150" :class="{ 'rotate-180': activeMenu === 'path' }" />
      </button>
      <div v-if="activeMenu === 'path'" class="arco-popover graph-filter-menu w-64 p-2">
        <div class="flex items-center gap-1.5 rounded-[7px] border border-[var(--hig-hairline-strong)] bg-[var(--hig-input-fill)] px-2.5 h-[28px] focus-within:bg-card focus-within:border-[hsl(var(--ring)/0.8)] focus-within:shadow-[0_0_0_2.5px_hsl(var(--ring)/0.16)]">
          <Search class="w-3 h-3 text-muted-foreground" />
          <input
            :value="modelValue.path"
            class="w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground/65"
            :placeholder="t('Path contains')"
            autofocus
            @input="updateFilters({ path: ($event.target as HTMLInputElement).value })"
            @keydown.enter="activeMenu = null"
          />
          <button v-if="modelValue.path" class="text-muted-foreground hover:text-foreground" @click="updateFilters({ path: '' })">
            <X class="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>

    <span class="ml-auto text-[10px] text-muted-foreground whitespace-nowrap tabular-nums">
      {{ t('{visible} of {total} commits', { visible: resultCount, total: commits.length }) }}
    </span>
    <button
      v-if="hasActiveFilters"
      class="arco-icon-btn arco-icon-btn-sm shrink-0"
      :title="t('Clear filters')"
      @click="clearFilters"
    >
      <X class="w-3.5 h-3.5" />
    </button>
  </div>
</template>

<style scoped>
.graph-filter-button {
  align-items: center;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  color: hsl(var(--text-secondary));
  display: inline-flex;
  font-size: calc(11px * var(--gitbx-font-scale, 1));
  font-weight: 500;
  gap: 0.25rem;
  height: 24px;
  padding: 0 8px;
  transition:
    background-color var(--duration-micro) var(--ease-apple),
    border-color var(--duration-micro) var(--ease-apple),
    color var(--duration-micro) var(--ease-apple);
  white-space: nowrap;
}

.graph-filter-button:hover {
  background: var(--hig-hover-fill);
  color: hsl(var(--foreground));
}

.graph-filter-button.is-active {
  background: hsl(var(--primary) / 0.14);
  border-color: transparent;
  color: hsl(var(--primary));
}

.graph-filter-menu {
  left: 0;
  max-height: 240px;
  overflow-y: auto;
  position: absolute;
  top: calc(100% + 4px);
}

.graph-filter-option {
  min-height: 25px;
}
</style>
