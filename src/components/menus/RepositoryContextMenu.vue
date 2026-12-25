<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, type CSSProperties } from 'vue';
import { Check, ChevronRight, Code2, ExternalLink, Folder, FolderMinus, FolderOpen, FolderPlus, Terminal, Trash2, RefreshCw, ArrowDownCircle, ArrowUpCircle } from 'lucide-vue-next';
import { useGitApi, formatGitError, getEditorDisplayName, type SupportedEditor } from '@/composables/useGitApi';
import { useRepoStore } from '@/stores/repo';
import { useNotificationStore } from '@/stores/notification';
import { useConfirmationStore } from '@/stores/confirmation';
import { usePushRecovery } from '@/composables/usePushRecovery';
import { calculateSubmenuPosition, useContextMenuPosition } from '@/composables/useContextMenuPosition';
import { useI18n } from '@/i18n';

const props = defineProps<{ path: string; x: number; y: number }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const gitApi = useGitApi();
const repoStore = useRepoStore();
const notification = useNotificationStore();
const confirmation = useConfirmationStore();
const { t } = useI18n();
const { pushWithRecovery } = usePushRecovery();
const isSyncing = ref(false);
const menuRef = ref<HTMLElement | null>(null);
const submenuRef = ref<HTMLElement | null>(null);
const externalToolsTriggerRef = ref<HTMLElement | null>(null);
const isExternalToolsOpen = ref(false);
const submenuStyle = ref<CSSProperties>({});
let closeSubmenuTimer: ReturnType<typeof setTimeout> | null = null;

const currentRepo = computed(() => repoStore.repoList.find((r) => r.path === props.path));
const currentGroup = computed(() => currentRepo.value?.group || '');

const allGroups = computed(() => {
  const groups = [...repoStore.repoGroups];
  const seen = new Set(groups);
  for (const repo of repoStore.repoList) {
    if (repo.group && !seen.has(repo.group)) {
      seen.add(repo.group);
      groups.push(repo.group);
    }
  }
  return groups;
});

const { menuStyle } = useContextMenuPosition(
  menuRef,
  () => ({ x: props.x, y: props.y }),
  { fallbackWidth: 224, fallbackHeight: 280 },
);

function clearCloseSubmenuTimer() {
  if (closeSubmenuTimer !== null) {
    clearTimeout(closeSubmenuTimer);
    closeSubmenuTimer = null;
  }
}

function updateSubmenuPosition() {
  const trigger = externalToolsTriggerRef.value;
  if (!trigger || typeof window === 'undefined') return;
  const triggerRect = trigger.getBoundingClientRect();
  const el = submenuRef.value;
  const rect = el?.getBoundingClientRect();
  const menuWidth = el?.offsetWidth || Math.ceil(rect?.width ?? 0) || 208;
  const borderY = el ? Math.max(0, el.offsetHeight - el.clientHeight) : 0;
  const menuHeight = (el ? Math.max(el.offsetHeight, el.scrollHeight + borderY) : 0) || Math.ceil(rect?.height ?? 0) || 216;
  const pos = calculateSubmenuPosition({
    triggerRect,
    menuWidth,
    menuHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
  submenuStyle.value = {
    left: `${pos.left}px`,
    top: `${pos.top}px`,
    maxWidth: `${pos.maxWidth}px`,
    maxHeight: `${pos.maxHeight}px`,
    overflowY: 'auto',
    overflowX: 'hidden',
  };
}

function openExternalToolsSubmenu() {
  clearCloseSubmenuTimer();
  isExternalToolsOpen.value = true;
  updateSubmenuPosition();
  void nextTick(() => {
    updateSubmenuPosition();
  });
}

function closeExternalToolsSubmenu() {
  clearCloseSubmenuTimer();
  isExternalToolsOpen.value = false;
}

function toggleExternalToolsSubmenu() {
  if (isExternalToolsOpen.value) {
    closeExternalToolsSubmenu();
  } else {
    openExternalToolsSubmenu();
  }
}

function cancelCloseExternalToolsSubmenu() {
  clearCloseSubmenuTimer();
}

function scheduleCloseExternalToolsSubmenu() {
  clearCloseSubmenuTimer();
  closeSubmenuTimer = setTimeout(() => {
    isExternalToolsOpen.value = false;
    closeSubmenuTimer = null;
  }, 150);
}

function handleMenuMouseOver(event: MouseEvent) {
  const item = (event.target as HTMLElement | null)?.closest('.arco-menu-item');
  if (item && item !== externalToolsTriggerRef.value) {
    closeExternalToolsSubmenu();
  }
}

function handleResize() {
  if (isExternalToolsOpen.value) {
    updateSubmenuPosition();
  }
}

function assignToGroup(groupName: string | null) {
  repoStore.setRepoGroup(props.path, groupName);
  emit('close');
}

async function createAndAssignGroup() {
  const path = props.path;
  emit('close');
  const name = await confirmation.prompt({
    title: t('New Group'),
    message: t('Enter a name for the new repository group.'),
    inputLabel: t('Group Name'),
    confirmText: t('Create'),
  });
  const cleanName = name?.trim();
  if (!cleanName) return;
  const created = repoStore.createRepoGroup(cleanName);
  if (created) {
    repoStore.setRepoGroup(path, created);
    notification.success(t('Group Created'), created);
  }
}

function removeFromWorkspace() {
  const path = props.path;
  emit('close');
  repoStore.removeRepo(path);
}

async function openEditor(editor: SupportedEditor) {
  const path = props.path;
  const editorName = getEditorDisplayName(editor);
  emit('close');
  try {
    await gitApi.openInEditor(path, editor);
    notification.success(t('Editor Opened'), t('Opened {path} in {editor}', { path, editor: editorName }));
  } catch (error) {
    notification.error(t('Failed to Open Editor'), formatGitError(error, t('Could not open {editor}. Make sure it is installed.', { editor: editorName })));
  }
}

async function openTerminal() {
  const path = props.path;
  emit('close');
  try {
    await gitApi.openSystemTerminal(path);
    notification.success(t('System Terminal Opened'), t('Opened terminal in {path}', { path }));
  } catch (error) {
    notification.error(t('Failed to Open System Terminal'), formatGitError(error, t('Could not open a terminal for the current repository.')));
  }
}

async function openFileManager() {
  const path = props.path;
  emit('close');
  try {
    await gitApi.openFileManager(path);
    notification.success(t('File Explorer Opened'), t('Opened file manager in {path}', { path }));
  } catch (error) {
    notification.error(t('Failed to Open File Explorer'), formatGitError(error, t('Could not open the file manager for the current repository.')));
  }
}

function getPullStrategy(): 'merge' | 'rebase' | 'ff-only' {
  const saved = localStorage.getItem('gitbx_pull_strategy');
  return saved === 'rebase' || saved === 'ff-only' ? saved : 'merge';
}

async function handleFetchRepo() {
  const path = props.path;
  emit('close');
  isSyncing.value = true;
  notification.info(t('Git Fetch'), t('Fetching references from all remotes...'));
  try {
    await repoStore.fetchRemote(path);
    notification.success(t('Fetch Completed'), t('Remote branches and tags are up to date.'));
  } catch (error) {
    notification.error(t('Fetch Failed'), formatGitError(error));
  } finally {
    isSyncing.value = false;
  }
}

async function handlePullRepo() {
  const path = props.path;
  emit('close');
  isSyncing.value = true;
  notification.info(t('Git Pull'), t("Pulling latest changes for '{branch}'...", { branch: currentRepo.value?.name || path }));
  try {
    await repoStore.pullRemote(getPullStrategy(), path);
    notification.success(t('Pull Completed'), t('Working branch updated with upstream commits.'));
  } catch (error) {
    notification.error(t('Pull Failed'), formatGitError(error, t('Failed to pull from remote')));
  } finally {
    isSyncing.value = false;
  }
}

async function handlePushRepo() {
  const path = props.path;
  emit('close');
  isSyncing.value = true;
  notification.info(t('Git Push'), t("Pushing commits on '{branch}' to remote...", { branch: currentRepo.value?.name || path }));
  try {
    if (path === repoStore.activeRepoPath) {
      const pushed = await pushWithRecovery({});
      if (!pushed) return;
    } else {
      await repoStore.pushRemote(false, undefined, path);
    }
    notification.success(t('Push Completed'), t('Local commits pushed successfully.'));
  } catch (error) {
    notification.error(t('Push Failed'), formatGitError(error, t('Failed to push to remote')));
  } finally {
    isSyncing.value = false;
  }
}

function handleKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close');
}

function handleScroll(event: Event) {
  if (
    event.target instanceof Node
    && (menuRef.value?.contains(event.target) || submenuRef.value?.contains(event.target))
  ) {
    return;
  }
  closeMenu();
}

onMounted(() => {
  window.addEventListener('click', closeMenu);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('scroll', handleScroll, true);
  window.addEventListener('resize', handleResize);
});

onUnmounted(() => {
  clearCloseSubmenuTimer();
  window.removeEventListener('click', closeMenu);
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('scroll', handleScroll, true);
  window.removeEventListener('resize', handleResize);
});

function closeMenu() {
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div
      ref="menuRef"
      class="fixed z-50 arco-menu w-56 text-xs select-none"
      :style="menuStyle"
      role="menu"
      @click.stop
      @contextmenu.prevent
      @mouseover="handleMenuMouseOver"
    >
      <button role="menuitem" :disabled="isSyncing" class="arco-menu-item disabled:opacity-50" @click="handleFetchRepo">
        <RefreshCw class="h-3.5 w-3.5 text-primary" />
        <span>{{ t('Fetch') }}</span>
      </button>
      <button role="menuitem" :disabled="isSyncing" class="arco-menu-item disabled:opacity-50" @click="handlePullRepo">
        <ArrowDownCircle class="h-3.5 w-3.5 text-rose-500" />
        <span>{{ t('Pull') }}</span>
      </button>
      <button role="menuitem" :disabled="isSyncing" class="arco-menu-item disabled:opacity-50" @click="handlePushRepo">
        <ArrowUpCircle class="h-3.5 w-3.5 text-emerald-500" />
        <span>{{ t('Push') }}</span>
      </button>

      <div class="arco-menu-divider"></div>

      <button
        ref="externalToolsTriggerRef"
        role="menuitem"
        aria-haspopup="menu"
        :aria-expanded="isExternalToolsOpen"
        class="arco-menu-item justify-between"
        :class="{ 'bg-primary/14 text-primary font-medium': isExternalToolsOpen }"
        @mouseenter="openExternalToolsSubmenu"
        @mouseleave="scheduleCloseExternalToolsSubmenu"
        @click.stop="toggleExternalToolsSubmenu"
        @keydown.right.prevent="openExternalToolsSubmenu"
        @keydown.left.prevent="closeExternalToolsSubmenu"
      >
        <span class="flex min-w-0 items-center gap-2 truncate">
          <ExternalLink class="h-3.5 w-3.5 shrink-0 text-primary" />
          <span class="truncate">{{ t('Open with External Tools') }}</span>
        </span>
        <ChevronRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>

      <div class="arco-menu-divider"></div>

      <!-- Group Assignment Section -->
      <div class="arco-menu-section">
        {{ t('Repository Group') }}
      </div>
      <div v-if="allGroups.length > 0" class="max-h-36 overflow-y-auto">
        <button
          v-for="group in allGroups"
          :key="group"
          role="menuitem"
          class="arco-menu-item justify-between"
          :class="currentGroup === group ? 'text-primary font-semibold bg-primary/10' : ''"
          @click="assignToGroup(group)"
        >
          <span class="flex min-w-0 items-center gap-2 truncate">
            <Folder class="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span class="truncate">{{ group }}</span>
          </span>
          <Check v-if="currentGroup === group" class="h-3.5 w-3.5 shrink-0 text-primary" />
        </button>
      </div>
      <button
        role="menuitem"
        class="arco-menu-item text-primary font-medium"
        @click="createAndAssignGroup"
      >
        <FolderPlus class="h-3.5 w-3.5" />
        <span>{{ t('New Group...') }}</span>
      </button>
      <button
        v-if="currentGroup"
        role="menuitem"
        class="arco-menu-item text-muted-foreground"
        @click="assignToGroup(null)"
      >
        <FolderMinus class="h-3.5 w-3.5" />
        <span>{{ t('Remove from Group') }}</span>
      </button>

      <template v-if="repoStore.repoList.length > 1">
        <div class="arco-menu-divider"></div>
        <button
          role="menuitem"
          class="arco-menu-item arco-menu-item-danger"
          @click="removeFromWorkspace"
        >
          <Trash2 class="h-3.5 w-3.5" />
          <span>{{ t('Remove from Workspace') }}</span>
        </button>
      </template>
    </div>

    <div
      v-if="isExternalToolsOpen"
      ref="submenuRef"
      class="fixed z-[60] arco-menu w-52 text-xs select-none"
      :style="submenuStyle"
      role="menu"
      @click.stop
      @contextmenu.prevent
      @mouseenter="cancelCloseExternalToolsSubmenu"
      @mouseleave="scheduleCloseExternalToolsSubmenu"
    >
      <button role="menuitem" class="arco-menu-item" @click="openEditor('vscode')">
        <Code2 class="h-3.5 w-3.5 text-sky-500" />
        <span>Visual Studio Code</span>
      </button>
      <button role="menuitem" class="arco-menu-item" @click="openEditor('idea')">
        <Code2 class="h-3.5 w-3.5 text-violet-500" />
        <span>IntelliJ IDEA</span>
      </button>
      <button role="menuitem" class="arco-menu-item" @click="openEditor('openidea')">
        <Code2 class="h-3.5 w-3.5 text-emerald-500" />
        <span>OpenIDEA</span>
      </button>
      <button role="menuitem" class="arco-menu-item" @click="openEditor('winc')">
        <Code2 class="h-3.5 w-3.5 text-amber-500" />
        <span>Winc</span>
      </button>
      <div class="arco-menu-divider"></div>
      <button role="menuitem" class="arco-menu-item" @click="openTerminal">
        <Terminal class="h-3.5 w-3.5 text-muted-foreground" />
        <span>{{ t('Open System Terminal') }}</span>
      </button>
      <button role="menuitem" class="arco-menu-item" @click="openFileManager">
        <FolderOpen class="h-3.5 w-3.5 text-muted-foreground" />
        <span>{{ t('Open File Explorer') }}</span>
      </button>
    </div>
  </Teleport>
</template>
