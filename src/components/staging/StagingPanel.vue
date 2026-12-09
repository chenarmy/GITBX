<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRepoStore } from '@/stores/repo';
import { useDiffStore } from '@/stores/diff';
import { useConfirmationStore } from '@/stores/confirmation';
import {
  Plus,
  Minus,
  FileQuestion,
  FilePlus,
  FileMinus,
  FileEdit,
  RotateCcw,
  AlertTriangle,
  GitCommit,
  GitCompareArrows,
  FolderTree,
  Folder,
  FolderOpen,
  ChevronRight,
  ChevronDown,
  List as ListIcon,
  Layers,
} from 'lucide-vue-next';
import { useI18n } from '@/i18n';
import { useChangelistStore } from '@/stores/changelist';
import { useNotificationStore } from '@/stores/notification';
import { formatGitError } from '@/composables/useGitApi';
import type { FileStatusItem } from '@/types/git';
import {
  buildChangeTree,
  flattenChangeTreeRows,
  getFileName,
  unifyWorkingFiles,
  type ChangeTreeNode,
  type ChangeTreeRow,
} from '@/utils/changeTree';

const repoStore = useRepoStore();
const diffStore = useDiffStore();
const confirmation = useConfirmationStore();
const { t } = useI18n();
const changelistStore = useChangelistStore();
const notification = useNotificationStore();

// Keep the full status in the store, but progressively render large lists so
// repositories with thousands of changes do not freeze the webview.
const FILE_PAGE_SIZE = 200;
const changeLimit = ref(FILE_PAGE_SIZE);
const conflictLimit = ref(FILE_PAGE_SIZE);
const commitFileLimit = ref(FILE_PAGE_SIZE);
const branchFileLimit = ref(FILE_PAGE_SIZE);
const collapsedDirectories = ref(new Set<string>());
const conflictedFiles = computed(() => repoStore.statusSummary.conflicted_files.slice(0, conflictLimit.value));
const commitFiles = computed(() => repoStore.selectedCommitFiles.slice(0, commitFileLimit.value));
const branchFiles = computed(() => repoStore.branchComparisonFiles.slice(0, branchFileLimit.value));
const changeView = ref<'grouped' | 'flat'>((localStorage.getItem('gitbx_change_view') as 'grouped' | 'flat') || 'grouped');

const workingFiles = computed(() =>
  unifyWorkingFiles(
    repoStore.statusSummary.staged_files,
    repoStore.statusSummary.unstaged_files,
    repoStore.statusSummary.untracked_files,
  )
);
const visibleWorkingFiles = computed(() => workingFiles.value.slice(0, changeLimit.value));

const changeTree = computed<ChangeTreeNode>(() => buildChangeTree(workingFiles.value));

const visibleTreeRows = computed<ChangeTreeRow[]>(() =>
  flattenChangeTreeRows(changeTree.value, collapsedDirectories.value, changeLimit.value)
);
const selectedCount = computed(() => repoStore.selectedChangePaths.length);
const allChangesSelected = computed(() => workingFiles.value.length > 0 && selectedCount.value === workingFiles.value.length);
const operationsLocked = computed(() => Boolean(
  repoStore.statusSummary.conflicted_files.length
  || repoStore.repoInfo?.is_merging
  || repoStore.repoInfo?.is_rebasing
  || repoStore.repoInfo?.is_cherry_picking
  || repoStore.repoInfo?.is_reverting,
));

watch(
  () => [
    repoStore.statusSummary.staged_files.length,
    repoStore.statusSummary.unstaged_files.length,
    repoStore.statusSummary.untracked_files.length,
    repoStore.statusSummary.conflicted_files.length,
    repoStore.selectedCommitFiles.length,
    repoStore.branchComparisonFiles.length,
  ],
  () => {
    changeLimit.value = FILE_PAGE_SIZE;
    conflictLimit.value = FILE_PAGE_SIZE;
    commitFileLimit.value = FILE_PAGE_SIZE;
    branchFileLimit.value = FILE_PAGE_SIZE;
  },
);

function showMore(section: 'changes' | 'conflict' | 'commit' | 'branch') {
  const limits = {
    changes: changeLimit,
    conflict: conflictLimit,
    commit: commitFileLimit,
    branch: branchFileLimit,
  };
  limits[section].value += FILE_PAGE_SIZE;
}

function setChangeView(view: 'grouped' | 'flat') {
  changeView.value = view;
  localStorage.setItem('gitbx_change_view', view);
}

function toggleDirectory(path: string) {
  const next = new Set(collapsedDirectories.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  collapsedDirectories.value = next;
}

function directorySelectionState(files: FileStatusItem[]) {
  const selected = new Set(repoStore.selectedChangePaths);
  const selectedInDirectory = files.reduce((count, file) => count + Number(selected.has(file.path)), 0);
  if (selectedInDirectory === 0) return 'none';
  if (selectedInDirectory === files.length) return 'all';
  return 'partial';
}

function toggleDirectorySelection(files: FileStatusItem[]) {
  const selected = new Set(repoStore.selectedChangePaths);
  const shouldSelect = files.some((file) => !selected.has(file.path));
  for (const file of files) {
    if (shouldSelect) selected.add(file.path);
    else selected.delete(file.path);
  }
  repoStore.selectedChangePaths = [...selected];
}

const fileName = getFileName;

function fileStatus(file: FileStatusItem) {
  return file.unstaged_status !== 'Unmodified' ? file.unstaged_status : file.staged_status;
}

function showStagedDiff(file: FileStatusItem) {
  return file.is_staged && file.unstaged_status === 'Unmodified';
}

function selectWorkingFile(file: FileStatusItem) {
  void diffStore.selectFile(file.path, showStagedDiff(file), repoStore.activeRepoPath);
}

function toggleAllChanges() {
  if (allChangesSelected.value) repoStore.clearChangeSelection();
  else repoStore.selectAllChanges();
}

async function handleStageSelected() {
  if (!selectedCount.value) return;
  try {
    await repoStore.stageFiles(repoStore.selectedChangePaths);
    notification.success(t('Changes Staged'), t('{count} selected files were staged.', { count: selectedCount.value }));
  } catch (err) {
    notification.error(t('Stage Failed'), formatGitError(err));
  }
}

async function handleStageAll() {
  try {
    await repoStore.stageAll();
    notification.success(t('Changes Staged'), t('All changes were staged.'));
  } catch (err) {
    notification.error(t('Stage Failed'), formatGitError(err));
  }
}

async function handleUnstageSelected() {
  const staged = repoStore.statusSummary.staged_files
    .map((file) => file.path)
    .filter((path) => repoStore.selectedChangePaths.includes(path));
  if (!staged.length) return;
  try {
    await repoStore.unstageFiles(staged);
    notification.success(t('Changes Unstaged'), t('{count} selected files were unstaged.', { count: staged.length }));
  } catch (err) {
    notification.error(t('Unstage Failed'), formatGitError(err));
  }
}

async function handleUnstageAll() {
  try {
    await repoStore.unstageAll();
    notification.success(t('Changes Unstaged'), t('All changes were unstaged.'));
  } catch (err) {
    notification.error(t('Unstage Failed'), formatGitError(err));
  }
}

async function handleStashSelected() {
  if (!selectedCount.value) return;
  const count = selectedCount.value;
  try {
    await repoStore.createShelf(t('Selected changes'), repoStore.selectedChangePaths);
    notification.success(t('Stash Created'), t('{count} selected files were stashed.', { count }));
  } catch (err) {
    notification.error(t('Stash Failed'), formatGitError(err));
  }
}

function getStatusIcon(status: string) {
  switch (status) {
    case 'Added':
      return FilePlus;
    case 'Deleted':
      return FileMinus;
    case 'Untracked':
      return FileQuestion;
    default:
      return FileEdit;
  }
}

function getStatusColor(status: string) {
  switch (status) {
    case 'Added':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'Deleted':
      return 'text-rose-600 dark:text-rose-400';
    case 'Untracked':
      return 'text-sky-600 dark:text-sky-400';
    default:
      return 'text-amber-600 dark:text-amber-400';
  }
}

async function handleDiscardFile(e: Event, filePath: string) {
  e.stopPropagation();
  if (await confirmation.confirm({ title: t('Discard Changes'), message: t('Discard changes to \'{path}\'? This cannot be undone.', { path: filePath }), danger: true, confirmText: t('Discard') })) {
    try {
      await repoStore.discardFile(filePath);
      notification.success(t('Changes Discarded'), filePath);
    } catch (err) {
      notification.error(t('Discard Failed'), formatGitError(err));
    }
  }
}
</script>

<template>
  <div class="dbx-staging h-full flex flex-col bg-card text-xs select-none overflow-hidden">
    <!-- Conflicted Files Section -->
    <div
      v-if="repoStore.statusSummary.conflicted_files.length > 0"
      class="max-h-[38%] min-h-[92px] flex flex-col border-b border-[hsl(var(--warning)/0.28)] bg-[hsl(var(--warning)/0.07)]"
    >
      <div class="h-[34px] px-3 flex items-center justify-between font-semibold text-amber-700 dark:text-amber-300 border-b border-[hsl(var(--warning)/0.22)]">
        <div class="flex items-center gap-1.5">
          <AlertTriangle class="w-3.5 h-3.5 text-amber-500" />
          <span>{{ t('Conflicts') }}</span>
          <span class="arco-tag bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300 font-semibold tabular-nums">
            {{ repoStore.statusSummary.conflicted_files.length }}
          </span>
        </div>
        <span class="text-[10px] font-medium opacity-85">{{ t('Resolve before continuing') }}</span>
      </div>

      <div class="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        <button
          v-for="file in conflictedFiles"
          :key="file.path"
          @click="diffStore.selectConflictFile(file.path)"
          class="w-full flex items-center justify-between px-2 py-1.5 rounded-[6px] text-left transition-colors"
          :class="diffStore.selectedConflictFile === file.path ? 'bg-amber-500/20 text-amber-900 dark:text-amber-100 font-semibold' : 'text-foreground hover:bg-amber-500/10'"
        >
          <span class="flex items-center gap-1.5 min-w-0">
            <AlertTriangle class="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span class="truncate">{{ file.path }}</span>
          </span>
          <span class="text-[10px] font-medium text-amber-600 dark:text-amber-300 shrink-0">{{ t('Resolve') }}</span>
        </button>
        <button
          v-if="conflictedFiles.length < repoStore.statusSummary.conflicted_files.length"
          @click="showMore('conflict')"
          class="w-full py-1 text-[10px] text-primary hover:bg-primary/10 rounded-[4px] transition-colors"
        >
          {{ t('Show more ({count} remaining)', { count: repoStore.statusSummary.conflicted_files.length - conflictedFiles.length }) }}
        </button>
      </div>
    </div>

    <!-- Branch Comparison Section -->
    <div
      v-if="repoStore.branchComparison"
      class="flex-1 flex flex-col min-h-0"
    >
      <div class="dbx-pane-header h-[34px] px-3 flex items-center justify-between font-semibold text-foreground border-b border-[var(--hig-hairline)]">
        <div class="flex items-center gap-1.5 min-w-0">
          <GitCompareArrows class="w-3.5 h-3.5 text-primary shrink-0" />
          <span class="truncate text-[11px]">
            {{ repoStore.branchComparison.baseBranch }} → {{ repoStore.branchComparison.targetBranch }}
          </span>
          <span class="text-[10px] text-muted-foreground shrink-0 font-normal">({{ repoStore.branchComparisonFiles.length }} {{ t('files') }})</span>
        </div>
        <button
          @click="repoStore.clearBranchComparison()"
          class="arco-btn arco-btn-text arco-btn-sm h-5 px-1.5 text-[10px] text-primary shrink-0"
        >
          {{ t('Working Tree') }}
        </button>
      </div>

      <div class="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        <div
          v-for="file in branchFiles"
          :key="`${file.old_path || ''}:${file.path}`"
          @click="diffStore.selectBranchComparisonFile(file.path, file.old_path, repoStore.activeRepoPath, repoStore.branchComparison!.baseCommitId, repoStore.branchComparison!.targetCommitId)"
          class="flex items-center justify-between min-h-[27px] px-2 py-1 rounded-[6px] cursor-pointer transition-colors text-xs"
          :class="diffStore.selectedFile === file.path ? 'bg-primary/14 text-primary font-semibold' : 'text-foreground hover:bg-[var(--hig-hover-fill)]'"
        >
          <div class="flex items-center gap-1.5 truncate">
            <component :is="getStatusIcon(file.staged_status)" class="w-3.5 h-3.5 shrink-0" :class="getStatusColor(file.staged_status)" />
            <span class="truncate">{{ file.path }}</span>
          </div>
        </div>
        <div v-if="repoStore.branchComparisonFiles.length === 0" class="p-6 text-center text-muted-foreground">
          {{ t('No differences') }}
        </div>
        <button
          v-if="branchFiles.length < repoStore.branchComparisonFiles.length"
          @click="showMore('branch')"
          class="w-full py-1 text-[10px] text-primary hover:bg-primary/10 rounded-[4px] transition-colors"
        >
          {{ t('Show more ({count} remaining)', { count: repoStore.branchComparisonFiles.length - branchFiles.length }) }}
        </button>
      </div>
    </div>

    <!-- Selected Commit Changes Section (when inspecting a historical commit) -->
    <div
      v-else-if="repoStore.selectedCommit && diffStore.commitId"
      class="flex-1 flex flex-col min-h-0"
    >
      <div class="dbx-pane-header h-[34px] px-3 flex items-center justify-between font-semibold text-foreground border-b border-[var(--hig-hairline)]">
        <div class="flex items-center gap-1.5 min-w-0">
          <GitCommit class="w-3.5 h-3.5 text-primary shrink-0" />
          <span class="font-mono text-[11px] text-primary">{{ repoStore.selectedCommit.short_id }}</span>
          <span class="text-[10px] text-muted-foreground truncate font-normal">({{ repoStore.selectedCommitFiles.length }} {{ t('files') }})</span>
        </div>
        <button
          @click="diffStore.clearSelection(); repoStore.selectedCommit = null;"
          class="arco-btn arco-btn-text arco-btn-sm h-5 px-1.5 text-[10px] text-primary shrink-0"
        >
          {{ t('Working Tree') }}
        </button>
      </div>

      <div class="px-3 py-2 border-b border-border bg-muted/25">
        <div class="font-medium text-foreground truncate text-[11px]">{{ repoStore.selectedCommit.summary }}</div>
        <div class="text-[10px] text-muted-foreground mt-0.5 flex items-center justify-between tabular-nums">
          <span>{{ repoStore.selectedCommit.author_name }}</span>
          <span>{{ new Date(repoStore.selectedCommit.author_time * 1000).toLocaleDateString() }}</span>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        <div
          v-for="file in commitFiles"
          :key="file.path"
          @click="diffStore.selectFile(file.path, false, repoStore.activeRepoPath, repoStore.selectedCommit?.id)"
          class="flex items-center justify-between min-h-[27px] px-2 py-1 rounded-[6px] cursor-pointer transition-colors text-xs"
          :class="diffStore.selectedFile === file.path ? 'bg-primary/14 text-primary font-semibold' : 'text-foreground hover:bg-[var(--hig-hover-fill)]'"
        >
          <div class="flex items-center gap-1.5 truncate">
            <component :is="getStatusIcon(file.staged_status)" class="w-3.5 h-3.5 shrink-0" :class="getStatusColor(file.staged_status)" />
            <span class="truncate">{{ file.path }}</span>
          </div>
        </div>
        <button
          v-if="commitFiles.length < repoStore.selectedCommitFiles.length"
          @click="showMore('commit')"
          class="w-full py-1 text-[10px] text-primary hover:bg-primary/10 rounded-[4px] transition-colors"
        >
          {{ t('Show more ({count} remaining)', { count: repoStore.selectedCommitFiles.length - commitFiles.length }) }}
        </button>
      </div>
    </div>

    <!-- Unified working tree changes (normal working tree) -->
    <div v-else class="flex-1 flex flex-col min-h-0">
      <div class="dbx-pane-header h-[34px] px-2.5 flex items-center justify-between gap-2 font-semibold text-foreground border-b border-[var(--hig-hairline)]">
        <label class="flex items-center gap-1.5 min-w-0 cursor-pointer">
          <input
            type="checkbox"
            :checked="allChangesSelected"
            :disabled="workingFiles.length === 0"
            @change="toggleAllChanges"
          />
          <span>{{ t('Changes') }}</span>
          <span class="arco-tag bg-[hsl(var(--warning)/0.12)] text-amber-600 dark:text-amber-400 border-[hsl(var(--warning)/0.25)] font-semibold tabular-nums">
            {{ workingFiles.length }}
          </span>
          <span class="truncate text-[10px] font-normal text-muted-foreground tabular-nums">{{ t('{count} selected', { count: selectedCount }) }}</span>
        </label>
        <div class="arco-segmented shrink-0">
          <button
            class="arco-segmented-item !px-1.5"
            :class="{ 'arco-segmented-item-active !text-primary': changeView === 'grouped' }"
            :title="t('Group by Directory')"
            @click="setChangeView('grouped')"
          ><FolderTree class="w-3.5 h-3.5" /></button>
          <button
            class="arco-segmented-item !px-1.5"
            :class="{ 'arco-segmented-item-active !text-primary': changeView === 'flat' }"
            :title="t('Flat View')"
            @click="setChangeView('flat')"
          ><ListIcon class="w-3.5 h-3.5" /></button>
        </div>
      </div>

      <div class="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-[var(--hig-hairline)] bg-card">
        <button
          class="change-action arco-btn arco-btn-secondary arco-btn-sm"
          :disabled="operationsLocked || (!selectedCount && !repoStore.statusSummary.unstaged_files.length && !repoStore.statusSummary.untracked_files.length)"
          :title="selectedCount ? t('Stage Selected') : t('Stage All')"
          @click="selectedCount ? handleStageSelected() : handleStageAll()"
        >
          <Plus class="w-3 h-3 text-emerald-500" />{{ selectedCount ? t('Add') : t('Add All') }}
        </button>
        <button
          class="change-action arco-btn arco-btn-secondary arco-btn-sm"
          :disabled="operationsLocked || (!selectedCount && !repoStore.statusSummary.staged_files.length)"
          :title="selectedCount ? t('Unstage Selected') : t('Unstage All')"
          @click="selectedCount ? handleUnstageSelected() : handleUnstageAll()"
        >
          <Minus class="w-3 h-3 text-amber-500" />{{ selectedCount ? t('Unstage') : t('Unstage All') }}
        </button>
        <button class="change-action arco-btn arco-btn-secondary arco-btn-sm" :disabled="!selectedCount || operationsLocked" @click="handleStashSelected">
          <Layers class="w-3 h-3 text-primary" />{{ t('Stash Selected') }}
        </button>
      </div>

      <div class="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        <template v-if="changeView === 'grouped'">
          <template v-for="row in visibleTreeRows" :key="row.type === 'directory' ? `directory:${row.node.path}` : `file:${row.file.path}`">
            <div
              v-if="row.type === 'directory'"
              class="tree-directory-row"
              :style="{ paddingLeft: `${0.4 + row.depth * 0.85}rem` }"
              @click="toggleDirectory(row.node.path)"
            >
              <component :is="collapsedDirectories.has(row.node.path) ? ChevronRight : ChevronDown" class="w-3 h-3 shrink-0" />
              <input
                type="checkbox"
                :checked="directorySelectionState(row.node.descendantFiles) === 'all'"
                :indeterminate="directorySelectionState(row.node.descendantFiles) === 'partial'"
                @click.stop="toggleDirectorySelection(row.node.descendantFiles)"
              />
              <component :is="collapsedDirectories.has(row.node.path) ? Folder : FolderOpen" class="w-3.5 h-3.5 shrink-0 text-amber-500" />
              <span class="truncate">{{ row.node.name }}</span>
              <span class="ml-auto text-[10px] font-normal text-muted-foreground tabular-nums">{{ row.node.descendantFiles.length }}</span>
            </div>
            <div
              v-else
              class="change-row"
              :style="{ paddingLeft: `${1.65 + row.depth * 0.85}rem` }"
              :class="diffStore.selectedFile === row.file.path && diffStore.isStaged === showStagedDiff(row.file) ? 'bg-primary/14 text-primary font-semibold' : 'text-foreground hover:bg-[var(--hig-hover-fill)]'"
              @click="selectWorkingFile(row.file)"
            >
              <input type="checkbox" :checked="repoStore.selectedChangePaths.includes(row.file.path)" @click.stop="repoStore.toggleChangeSelection(row.file.path)" />
              <component :is="getStatusIcon(fileStatus(row.file))" class="w-3.5 h-3.5 shrink-0" :class="getStatusColor(fileStatus(row.file))" />
              <span class="truncate">{{ fileName(row.file.path) }}</span>
              <span v-if="row.file.is_staged" class="status-badge bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400">{{ t('Staged') }}</span>
              <span class="status-badge bg-secondary border-border text-muted-foreground">{{ t(changelistStore.listFor(row.file.path).name) }}</span>
              <button class="ml-auto p-0.5 rounded-[4px] text-destructive hover:bg-destructive/15 opacity-0 transition-opacity" :title="t('Discard changes')" @click="handleDiscardFile($event, row.file.path)"><RotateCcw class="w-3 h-3" /></button>
            </div>
          </template>
        </template>

        <template v-else>
          <div
            v-for="file in visibleWorkingFiles"
            :key="file.path"
            class="change-row"
            :class="diffStore.selectedFile === file.path && diffStore.isStaged === showStagedDiff(file) ? 'bg-primary/14 text-primary font-semibold' : 'text-foreground hover:bg-[var(--hig-hover-fill)]'"
            @click="selectWorkingFile(file)"
          >
            <input type="checkbox" :checked="repoStore.selectedChangePaths.includes(file.path)" @click.stop="repoStore.toggleChangeSelection(file.path)" />
            <component :is="getStatusIcon(fileStatus(file))" class="w-3.5 h-3.5 shrink-0" :class="getStatusColor(fileStatus(file))" />
            <span class="truncate">{{ file.path }}</span>
            <span v-if="file.is_staged" class="status-badge bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400">{{ t('Staged') }}</span>
            <span class="status-badge bg-secondary border-border text-muted-foreground">{{ t(changelistStore.listFor(file.path).name) }}</span>
            <button class="ml-auto p-0.5 rounded-[4px] text-destructive hover:bg-destructive/15 opacity-0 transition-opacity" :title="t('Discard changes')" @click="handleDiscardFile($event, file.path)"><RotateCcw class="w-3 h-3" /></button>
          </div>
        </template>

        <div v-if="workingFiles.length === 0" class="p-8 text-center text-muted-foreground">{{ t('Working tree clean') }}</div>
        <button v-if="visibleWorkingFiles.length < workingFiles.length" class="w-full py-1.5 text-[10px] text-primary hover:bg-primary/10 rounded-[4px] transition-colors" @click="showMore('changes')">
          {{ t('Show more ({count} remaining)', { count: workingFiles.length - visibleWorkingFiles.length }) }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.change-action {
  height: 24px;
  min-height: 24px;
  padding: 0 8px;
}
.change-row {
  align-items: center;
  border-radius: var(--radius-control);
  cursor: pointer;
  display: flex;
  gap: 0.375rem;
  min-height: 27px;
  min-width: 0;
  padding: 3px 8px;
  transition:
    background-color var(--duration-micro) var(--ease-apple),
    color var(--duration-micro) var(--ease-apple);
}
.change-row:hover button {
  opacity: 1;
}
.tree-directory-row {
  align-items: center;
  background: transparent;
  border-radius: var(--radius-control);
  color: hsl(var(--muted-foreground));
  cursor: pointer;
  display: flex;
  font-size: calc(10.5px * var(--gitbx-font-scale, 1));
  font-weight: 600;
  gap: 0.3rem;
  min-height: 25px;
  min-width: 0;
  padding: 3px 8px;
  transition:
    background-color var(--duration-micro) var(--ease-apple),
    color var(--duration-micro) var(--ease-apple);
}
.tree-directory-row:hover {
  background: var(--hig-hover-fill);
  color: hsl(var(--foreground));
}
.status-badge {
  border-radius: var(--radius-xs);
  border-style: solid;
  border-width: 1px;
  flex-shrink: 0;
  font-size: calc(9.5px * var(--gitbx-font-scale, 1));
  font-weight: 500;
  padding: 1px 5px;
}
</style>
