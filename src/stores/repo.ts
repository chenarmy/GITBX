import { defineStore } from 'pinia';
import { ref, toRefs } from 'vue';
import type { RepositoryInfo, RepoStatusSummary, FileStatusItem, BranchItem, RemoteItem, TagItem, StashItem, SyncStatus } from '@/types/git';
import type { GraphCommitNode } from '@/types/graph';
import { formatGitError, useGitApi } from '@/composables/useGitApi';
import { useConsoleStore } from '@/stores/console';
import { useDiffStore } from '@/stores/diff';
import { useUiStore } from '@/stores/ui';
import { CONFIG_KEYS, persistAppConfig } from '@/services/appConfig';

export const BULK_REPO_CONCURRENCY = 4;

export interface ManagedRepo {
  path: string;
  name: string;
  lastOpened: number;
  group?: string;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (true) {
        const currentIndex = nextIndex++;
        if (currentIndex >= items.length) return;
        await worker(items[currentIndex]!, currentIndex);
      }
    }),
  );
}

function normalizeStoredRepoPath(path: string): string {
  if (path.startsWith('\\\\?\\UNC\\')) return `\\\\${path.slice(8)}`;
  if (path.startsWith('\\\\?\\')) return path.slice(4);
  return path;
}

function emptyStatusSummary(): RepoStatusSummary {
  return {
    staged_files: [],
    unstaged_files: [],
    untracked_files: [],
    conflicted_files: [],
    total_changes: 0,
  };
}

function getInitialRepos(): ManagedRepo[] {
  try {
    const raw = localStorage.getItem(CONFIG_KEYS.repositories);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((repo) => ({
          ...repo,
          path: normalizeStoredRepoPath(repo.path),
          group: typeof repo.group === 'string' && repo.group.trim() ? repo.group.trim() : undefined,
        }));
      }
    }
  } catch {}
  return [];
}

function getInitialRepoGroups(repos: ManagedRepo[]): string[] {
  const groups: string[] = [];
  const seen = new Set<string>();
  const addGroup = (name: unknown) => {
    if (typeof name !== 'string') return;
    const clean = name.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    groups.push(clean);
  };
  try {
    const raw = localStorage.getItem(CONFIG_KEYS.repositoryGroups);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) parsed.forEach(addGroup);
    }
  } catch {}
  repos.forEach((repo) => addGroup(repo.group));
  return groups;
}

function getInitialActiveRepo(): string {
  try {
    const saved = localStorage.getItem(CONFIG_KEYS.activeRepository);
    if (saved) return normalizeStoredRepoPath(saved);
  } catch {}
  return '';
}

export const useRepoStore = defineStore('repo', () => {
  const gitApi = useGitApi();
  const consoleStore = useConsoleStore();
  const diffStore = useDiffStore();
  const initialRepos = getInitialRepos();
  const repoList = ref<ManagedRepo[]>(initialRepos);
  const repoGroups = ref<string[]>(getInitialRepoGroups(initialRepos));
  const activeRepoPath = ref<string>(getInitialActiveRepo());
  const repoInfo = ref<RepositoryInfo | null>(null);
  const statusSummary = ref<RepoStatusSummary>(emptyStatusSummary());
  const selectedChangePaths = ref<string[]>([]);
  const knownChangePaths = ref<string[]>([]);
  const selectionRepoPath = ref('');
  const branches = ref<BranchItem[]>([]);
  const remotes = ref<RemoteItem[]>([]);
  const tags = ref<TagItem[]>([]);
  const stashes = ref<StashItem[]>([]);
  const syncStatus = ref<SyncStatus>({ incoming: [], outgoing: [] });
  const repoSyncStatuses = ref<Record<string, SyncStatus>>({});
  const isRefreshingRepoSyncStatuses = ref(false);
  const uiStore = useUiStore();
  const {
    isAddRepoModalOpen,
    isBranchModalOpen,
    isTagModalOpen,
    isStashModalOpen,
    isMergeModalOpen,
    isRebaseModalOpen,
    isRenameBranchModalOpen,
    isResetModalOpen,
    isRemoteModalOpen,
    isSyncStatusOpen,
    isWorktreeManagerOpen,
    isPullRequestOpen,
    targetBranchForAction,
    targetCommitForAction,
    targetRepoGroupForAdd,
  } = toRefs(uiStore);
  const commitNodes = ref<GraphCommitNode[]>([]);
  const graphHasMore = ref(false);
  const isLoadingMoreCommits = ref(false);
  const selectedCommit = ref<GraphCommitNode | null>(null);
  const selectedCommitFiles = ref<FileStatusItem[]>([]);
  const branchComparison = ref<{
    baseBranch: string;
    targetBranch: string;
    baseCommitId: string;
    targetCommitId: string;
  } | null>(null);
  const branchComparisonFiles = ref<FileStatusItem[]>([]);
  const isLoading = ref<boolean>(false);
  const errorMessage = ref<string | null>(null);

  const saveReposToStorage = () => {
    try {
      localStorage.setItem(CONFIG_KEYS.repositories, JSON.stringify(repoList.value));
      localStorage.setItem(CONFIG_KEYS.repositoryGroups, JSON.stringify(repoGroups.value));
      localStorage.setItem(CONFIG_KEYS.activeRepository, activeRepoPath.value);
    } catch {}
    void persistAppConfig().catch((error) => {
      consoleStore.logWarning('Failed to save user configuration.', formatGitError(error));
    });
  };

  const ensureGroupExists = (groupName?: string): string | undefined => {
    const clean = groupName?.trim();
    if (!clean) return undefined;
    if (!repoGroups.value.includes(clean)) {
      repoGroups.value.push(clean);
    }
    return clean;
  };

  const createRepoGroup = (name: string): string => {
    const clean = name.trim();
    if (!clean) return '';
    if (!repoGroups.value.includes(clean)) {
      repoGroups.value.push(clean);
      saveReposToStorage();
    }
    return clean;
  };

  const renameRepoGroup = (oldName: string, newName: string): boolean => {
    const cleanOld = oldName.trim();
    const cleanNew = newName.trim();
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return false;

    const existingIdx = repoGroups.value.indexOf(cleanOld);
    if (existingIdx !== -1) {
      if (repoGroups.value.includes(cleanNew)) {
        repoGroups.value.splice(existingIdx, 1);
      } else {
        repoGroups.value.splice(existingIdx, 1, cleanNew);
      }
    } else if (!repoGroups.value.includes(cleanNew)) {
      repoGroups.value.push(cleanNew);
    }

    for (const repo of repoList.value) {
      if (repo.group === cleanOld) {
        repo.group = cleanNew;
      }
    }
    saveReposToStorage();
    return true;
  };

  const deleteRepoGroup = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    repoGroups.value = repoGroups.value.filter((g) => g !== clean);
    for (const repo of repoList.value) {
      if (repo.group === clean) {
        delete repo.group;
      }
    }
    saveReposToStorage();
  };

  const setRepoGroup = (repoPath: string, groupName?: string | null) => {
    const cleanPath = normalizeStoredRepoPath(repoPath);
    const repo = repoList.value.find((r) => r.path === cleanPath);
    if (!repo) return;
    const cleanGroup = ensureGroupExists(groupName || undefined);
    if (cleanGroup) {
      repo.group = cleanGroup;
    } else {
      delete repo.group;
    }
    saveReposToStorage();
  };

  const reorderRepo = (
    sourcePath: string,
    targetPath: string,
    position: 'before' | 'after' = 'before'
  ): boolean => {
    const cleanSource = normalizeStoredRepoPath(sourcePath);
    const cleanTarget = normalizeStoredRepoPath(targetPath);
    if (!cleanSource || !cleanTarget || cleanSource === cleanTarget) return false;

    const sourceIndex = repoList.value.findIndex((r) => r.path === cleanSource);
    const targetIndex = repoList.value.findIndex((r) => r.path === cleanTarget);
    if (sourceIndex === -1 || targetIndex === -1) return false;

    const targetGroup = repoList.value[targetIndex].group;
    const [movedRepo] = repoList.value.splice(sourceIndex, 1);
    if (targetGroup) {
      movedRepo.group = targetGroup;
    } else {
      delete movedRepo.group;
    }

    const nextTargetIndex = repoList.value.findIndex((r) => r.path === cleanTarget);
    if (nextTargetIndex === -1) return false;
    const insertIndex = position === 'after' ? nextTargetIndex + 1 : nextTargetIndex;
    repoList.value.splice(insertIndex, 0, movedRepo);
    saveReposToStorage();
    return true;
  };

  const reorderRepoGroup = (
    sourceGroup: string,
    targetGroup: string,
    position: 'before' | 'after' = 'before'
  ): boolean => {
    const cleanSource = sourceGroup.trim();
    const cleanTarget = targetGroup.trim();
    if (!cleanSource || !cleanTarget || cleanSource === cleanTarget) return false;

    ensureGroupExists(cleanSource);
    ensureGroupExists(cleanTarget);

    const sourceIndex = repoGroups.value.indexOf(cleanSource);
    const targetIndex = repoGroups.value.indexOf(cleanTarget);
    if (sourceIndex === -1 || targetIndex === -1) return false;

    const [movedGroup] = repoGroups.value.splice(sourceIndex, 1);
    const nextTargetIndex = repoGroups.value.indexOf(cleanTarget);
    if (nextTargetIndex === -1) return false;
    const insertIndex = position === 'after' ? nextTargetIndex + 1 : nextTargetIndex;
    repoGroups.value.splice(insertIndex, 0, movedGroup);
    saveReposToStorage();
    return true;
  };

  const clearLoadedRepoData = () => {
    repoInfo.value = null;
    statusSummary.value = emptyStatusSummary();
    branches.value = [];
    remotes.value = [];
    tags.value = [];
    stashes.value = [];
    syncStatus.value = { incoming: [], outgoing: [] };
    commitNodes.value = [];
    graphHasMore.value = false;
    selectedCommit.value = null;
    selectedCommitFiles.value = [];
    branchComparison.value = null;
    branchComparisonFiles.value = [];
  };

  const syncChangeSelection = (path: string, status: RepoStatusSummary) => {
    const allPaths = [...new Set([
      ...status.staged_files,
      ...status.unstaged_files,
      ...status.untracked_files,
    ].map((file) => file.path))];

    if (selectionRepoPath.value !== path) {
      selectionRepoPath.value = path;
      selectedChangePaths.value = allPaths;
    } else {
      const previousPaths = new Set(knownChangePaths.value);
      const nextPaths = new Set(allPaths);
      selectedChangePaths.value = [
        ...selectedChangePaths.value.filter((filePath) => nextPaths.has(filePath)),
        ...allPaths.filter((filePath) => !previousPaths.has(filePath)),
      ];
    }
    knownChangePaths.value = allPaths;
  };

  let loadSequence = 0;

  const loadRepo = async (targetPath?: string) => {
    const path = normalizeStoredRepoPath(targetPath || activeRepoPath.value);
    if (!path) {
      clearLoadedRepoData();
      return false;
    }
    const seq = ++loadSequence;
    isLoading.value = true;
    errorMessage.value = null;

    try {
      // Validate/open the target before replacing the currently displayed repo.
      // A failed switch must not leave the UI pointing at an empty workspace.
      const info = await gitApi.getRepoInfo(path);
      if (seq !== loadSequence) return false;

      const isSwitchingRepo = path !== activeRepoPath.value;
      const previousSelectedCommitId = selectedCommit.value?.id || null;
      if (isSwitchingRepo) {
        diffStore.clearSelection();
        activeRepoPath.value = path;
        saveReposToStorage();
        clearLoadedRepoData();
      }
      repoInfo.value = info;

      const existing = repoList.value.find((r) => r.path === path);
      if (existing && info.name) {
        existing.name = info.name;
        existing.lastOpened = Date.now();
        saveReposToStorage();
      }

      const [statusResult, branchResult, remoteResult, tagResult, stashResult, graphResult, syncResult] = await Promise.allSettled([
        gitApi.getRepoStatus(path),
        gitApi.listBranches(path),
        gitApi.listRemotes(path),
        gitApi.listTags(path),
        gitApi.listStashes(path),
        gitApi.getCommitGraph(path, 0, isSwitchingRepo ? 150 : Math.max(commitNodes.value.length, 150)),
        gitApi.getSyncStatus(path),
      ]);

      if (seq !== loadSequence || path !== activeRepoPath.value) return false;

      const failures: string[] = [];
      if (statusResult.status === 'fulfilled') {
        statusSummary.value = statusResult.value;
        syncChangeSelection(path, statusResult.value);
      }
      else failures.push(`status: ${formatGitError(statusResult.reason)}`);
      if (branchResult.status === 'fulfilled') branches.value = branchResult.value;
      else failures.push(`branches: ${formatGitError(branchResult.reason)}`);
      if (remoteResult.status === 'fulfilled') remotes.value = remoteResult.value;
      else failures.push(`remotes: ${formatGitError(remoteResult.reason)}`);
      if (tagResult.status === 'fulfilled') tags.value = tagResult.value;
      else failures.push(`tags: ${formatGitError(tagResult.reason)}`);
      if (stashResult.status === 'fulfilled') stashes.value = stashResult.value;
      else failures.push(`stashes: ${formatGitError(stashResult.reason)}`);
      if (graphResult.status === 'fulfilled') {
        commitNodes.value = graphResult.value.nodes;
        graphHasMore.value = graphResult.value.has_more;
        selectedCommit.value =
          (!isSwitchingRepo && previousSelectedCommitId
            ? graphResult.value.nodes.find((commit) => commit.id === previousSelectedCommitId)
            : null) ||
          graphResult.value.nodes[0] ||
          null;
      } else {
        failures.push(`commit graph: ${formatGitError(graphResult.reason)}`);
      }
      if (syncResult.status === 'fulfilled') {
        syncStatus.value = syncResult.value;
        repoSyncStatuses.value = { ...repoSyncStatuses.value, [path]: syncResult.value };
      } else {
        failures.push(`sync status: ${formatGitError(syncResult.reason)}`);
      }

      if (failures.length) {
        errorMessage.value = failures.join('; ');
        consoleStore.logWarning('Repository opened with partial data.', errorMessage.value);
      }
      return true;
    } catch (err: any) {
      if (seq !== loadSequence) return false;
      errorMessage.value = formatGitError(err, 'Failed to open repository');
      consoleStore.logError('Failed to open repository.', errorMessage.value);
      return false;
    } finally {
      if (seq === loadSequence) {
        isLoading.value = false;
      }
    }
  };

  const addRepo = async (newPath: string, groupName?: string) => {
    const validation = await gitApi.validateRepo(newPath);
    if (!validation.valid) {
      throw new Error(validation.message || 'Invalid Git repository');
    }
    const cleanPath = normalizeStoredRepoPath(validation.path || newPath);
    const name = validation.name || cleanPath.split(/[\\/]/).pop() || 'Repo';
    const cleanGroup = ensureGroupExists(groupName);

    const idx = repoList.value.findIndex((r) => r.path === cleanPath);
    if (idx === -1) {
      repoList.value.push({
        path: cleanPath,
        name,
        lastOpened: Date.now(),
        ...(cleanGroup ? { group: cleanGroup } : {}),
      });
    } else {
      repoList.value[idx].lastOpened = Date.now();
      if (cleanGroup !== undefined) {
        repoList.value[idx].group = cleanGroup;
      }
    }
    saveReposToStorage();
    const loaded = await loadRepo(cleanPath);
    if (!loaded) throw new Error(errorMessage.value || 'Failed to open repository');
  };

  const removeRepo = (pathToRemove: string) => {
    repoList.value = repoList.value.filter((r) => r.path !== pathToRemove);
    const { [pathToRemove]: _removed, ...remainingSyncStatuses } = repoSyncStatuses.value;
    repoSyncStatuses.value = remainingSyncStatuses;
    if (activeRepoPath.value === pathToRemove) {
      if (repoList.value.length > 0) {
        loadRepo(repoList.value[0].path);
      } else {
        activeRepoPath.value = '';
        clearLoadedRepoData();
      }
    }
    saveReposToStorage();
  };

  const switchRepo = async (path: string) => {
    const cleanPath = normalizeStoredRepoPath(path);
    if (cleanPath === activeRepoPath.value && repoInfo.value) return true;

    const loaded = await loadRepo(cleanPath);
    if (!loaded) {
      throw new Error(errorMessage.value || 'Failed to switch repository');
    }
    return true;
  };

  const stageFile = async (filePath: string) => {
    await gitApi.stageFile(activeRepoPath.value, filePath);
    await loadRepo(activeRepoPath.value);
  };

  const stageAll = async () => {
    await gitApi.stageAll(activeRepoPath.value);
    await loadRepo(activeRepoPath.value);
  };

  const stageFiles = async (filePaths: string[]) => {
    for (const filePath of [...new Set(filePaths)]) {
      await gitApi.stageFile(activeRepoPath.value, filePath);
    }
    await loadRepo(activeRepoPath.value);
  };

  const unstageFile = async (filePath: string) => {
    await gitApi.unstageFile(activeRepoPath.value, filePath);
    await loadRepo(activeRepoPath.value);
  };

  const unstageAll = async () => {
    await gitApi.unstageAll(activeRepoPath.value);
    await loadRepo(activeRepoPath.value);
  };

  const unstageFiles = async (filePaths: string[]) => {
    for (const filePath of [...new Set(filePaths)]) {
      await gitApi.unstageFile(activeRepoPath.value, filePath);
    }
    await loadRepo(activeRepoPath.value);
  };

  const toggleChangeSelection = (filePath: string) => {
    selectedChangePaths.value = selectedChangePaths.value.includes(filePath)
      ? selectedChangePaths.value.filter((path) => path !== filePath)
      : [...selectedChangePaths.value, filePath];
  };

  const selectAllChanges = () => {
    selectedChangePaths.value = [...knownChangePaths.value];
  };

  const clearChangeSelection = () => {
    selectedChangePaths.value = [];
  };

  const prepareSelectedChanges = async () => {
    const selected = new Set(selectedChangePaths.value);
    const stagedPaths = new Set(statusSummary.value.staged_files.map((file) => file.path));
    const files = [...new Map([
      ...statusSummary.value.staged_files,
      ...statusSummary.value.unstaged_files,
      ...statusSummary.value.untracked_files,
    ].map((file) => [file.path, file])).values()];

    for (const filePath of stagedPaths) {
      if (!selected.has(filePath)) await gitApi.unstageFile(activeRepoPath.value, filePath);
    }
    for (const file of files) {
      if (selected.has(file.path) && (!stagedPaths.has(file.path) || file.unstaged_status !== 'Unmodified')) {
        await gitApi.stageFile(activeRepoPath.value, file.path);
      }
    }
    await loadRepo(activeRepoPath.value);
  };

  const discardFile = async (filePath?: string) => {
    await gitApi.discardFile(activeRepoPath.value, filePath);
    await loadRepo(activeRepoPath.value);
  };

  const commit = async (message: string, author: string, email: string, options: { amend?: boolean; sign?: boolean; preCommitCommand?: string } = {}) => {
    await gitApi.createCommit(activeRepoPath.value, message, author, email, options);
    await loadRepo(activeRepoPath.value);
  };

  const commitAndPush = async (message: string, author: string, email: string) => {
    await gitApi.commitAndPush(activeRepoPath.value, message, author, email);
    await loadRepo(activeRepoPath.value);
  };

  const checkoutBranch = async (branchName: string, smart = false) => {
    const result = await gitApi.checkoutBranch(activeRepoPath.value, branchName, smart);
    await loadRepo(activeRepoPath.value);
    return result;
  };

  const smartCheckoutBranch = async (branchName: string): Promise<{ popConflict: boolean }> => {
    if (!activeRepoPath.value) {
      throw new Error('No active repository');
    }
    const path = activeRepoPath.value;
    const autoStashMessage = `GitBX Smart Checkout (${branchName})`;

    // 1. Stash current uncommitted changes
    await gitApi.createStash(path, autoStashMessage);

    // 2. Checkout target branch
    try {
      await gitApi.checkoutBranch(path, branchName);
    } catch (checkoutErr) {
      // If checkout fails, restore the stash immediately to prevent data loss
      try {
        await gitApi.popStash(path, 0);
      } catch {}
      await loadRepo(path);
      throw checkoutErr;
    }

    // 3. Pop the stash onto the new branch
    let popConflict = false;
    try {
      await gitApi.popStash(path, 0);
    } catch (popErr) {
      popConflict = true;
      consoleStore.logWarning('Smart Checkout', 'Stash applied with conflicts or could not be dropped cleanly.');
    }

    // 4. Reload repository status
    await loadRepo(path);
    return { popConflict };
  };

  const createBranch = async (name: string, startPoint?: string, checkout = true) => {
    await gitApi.createBranch(activeRepoPath.value, name, startPoint, checkout);
    await loadRepo(activeRepoPath.value);
  };

  const deleteBranch = async (name: string, force = false) => {
    await gitApi.deleteBranch(activeRepoPath.value, name, force);
    await loadRepo(activeRepoPath.value);
  };

  const renameBranch = async (oldName: string, newName: string) => {
    await gitApi.renameBranch(activeRepoPath.value, oldName, newName);
    await loadRepo(activeRepoPath.value);
  };

  const updateRemoteUrl = async (remoteName: string, url: string, pushUrl?: string) => {
    await gitApi.setRemoteUrl(activeRepoPath.value, remoteName, url, pushUrl);
    remotes.value = await gitApi.listRemotes(activeRepoPath.value);
    repoInfo.value = await gitApi.getRepoInfo(activeRepoPath.value);
  };

  const createTag = async (name: string, message?: string, commitId?: string, pushToRemote = false) => {
    await gitApi.createTag(activeRepoPath.value, name, message, commitId);
    if (pushToRemote) {
      const targetRemote = remotes.value[0]?.name || 'origin';
      await gitApi.pushTag(activeRepoPath.value, name, targetRemote);
    }
    await loadRepo(activeRepoPath.value);
  };

  const syncTags = async (remote?: string) => {
    const targetRemote = remote || remotes.value[0]?.name || 'origin';
    await gitApi.syncTags(activeRepoPath.value, targetRemote);
    await loadRepo(activeRepoPath.value);
  };

  const pushTag = async (name: string, remote?: string) => {
    const targetRemote = remote || remotes.value[0]?.name || 'origin';
    await gitApi.pushTag(activeRepoPath.value, name, targetRemote);
    await loadRepo(activeRepoPath.value);
  };

  const pushAllTags = async (remote?: string) => {
    const targetRemote = remote || remotes.value[0]?.name || 'origin';
    await gitApi.pushAllTags(activeRepoPath.value, targetRemote);
    await loadRepo(activeRepoPath.value);
  };

  const deleteTag = async (name: string, deleteRemote = false, remote?: string) => {
    const targetRemote = deleteRemote ? (remote || remotes.value[0]?.name || 'origin') : undefined;
    await gitApi.deleteTag(activeRepoPath.value, name, targetRemote);
    await loadRepo(activeRepoPath.value);
  };

  const createStash = async (message?: string) => {
    await gitApi.createStash(activeRepoPath.value, message);
    await loadRepo(activeRepoPath.value);
  };

  const popStash = async (index = 0) => {
    await gitApi.popStash(activeRepoPath.value, index);
    await loadRepo(activeRepoPath.value);
  };

  // Merge, Rebase, Cherry-pick, Revert, Reset
  const mergeBranch = async (target: string, strategy: 'default' | 'no-ff' | 'squash' | 'ff-only' = 'default', message?: string) => {
    const res = await gitApi.mergeBranch(activeRepoPath.value, target, strategy, message);
    await loadRepo(activeRepoPath.value);
    return res;
  };

  const abortMerge = async () => {
    try {
      await gitApi.abortMerge(activeRepoPath.value);
    } finally {
      await loadRepo(activeRepoPath.value);
    }
  };

  const continueMerge = async () => {
    try {
      await gitApi.continueMerge(activeRepoPath.value);
    } finally {
      await loadRepo(activeRepoPath.value);
    }
  };

  const rebase = async (upstream: string) => {
    const res = await gitApi.rebase(activeRepoPath.value, upstream);
    await loadRepo(activeRepoPath.value);
    return res;
  };

  const continueRebase = async () => {
    try {
      await gitApi.continueRebase(activeRepoPath.value);
    } finally {
      await loadRepo(activeRepoPath.value);
    }
  };

  const abortRebase = async () => {
    try {
      await gitApi.abortRebase(activeRepoPath.value);
    } finally {
      await loadRepo(activeRepoPath.value);
    }
  };

  const cherryPick = async (commitId: string) => {
    const res = await gitApi.cherryPick(activeRepoPath.value, commitId);
    await loadRepo(activeRepoPath.value);
    return res;
  };

  const continueCherryPick = async () => {
    await gitApi.continueCherryPick(activeRepoPath.value);
    await loadRepo(activeRepoPath.value);
  };

  const abortCherryPick = async () => {
    await gitApi.abortCherryPick(activeRepoPath.value);
    await loadRepo(activeRepoPath.value);
  };

  const revertCommit = async (commitId: string) => {
    const res = await gitApi.revertCommit(activeRepoPath.value, commitId);
    await loadRepo(activeRepoPath.value);
    return res;
  };

  const selectCommit = async (commit: GraphCommitNode | null) => {
    branchComparison.value = null;
    branchComparisonFiles.value = [];
    selectedCommit.value = commit;
    if (!commit || !activeRepoPath.value) {
      selectedCommitFiles.value = [];
      diffStore.clearSelection();
      return;
    }
    try {
      const files = await gitApi.getCommitChanges(activeRepoPath.value, commit.id);
      selectedCommitFiles.value = files;
      if (files.length > 0) {
        await diffStore.selectFile(files[0].path, false, activeRepoPath.value, commit.id);
      } else {
        diffStore.clearSelection();
      }
    } catch {
      selectedCommitFiles.value = [];
      diffStore.clearSelection();
    }
  };

  const interactiveRebase = async (upstream: string, plan: import('@/types/git').RebasePlanItem[]) => {
    await gitApi.interactiveRebase(activeRepoPath.value, upstream, plan);
    await loadRepo(activeRepoPath.value);
  };

  const applyStash = async (index: number) => {
    await gitApi.applyStash(activeRepoPath.value, index);
    await loadRepo(activeRepoPath.value);
  };

  const dropStash = async (index: number) => {
    await gitApi.dropStash(activeRepoPath.value, index);
    await loadRepo(activeRepoPath.value);
  };

  const renameStash = async (index: number, message: string) => {
    await gitApi.renameStash(activeRepoPath.value, index, message);
    await loadRepo(activeRepoPath.value);
  };

  const createShelf = async (message: string, filePaths: string[]) => {
    await gitApi.createShelf(activeRepoPath.value, message, filePaths);
    await loadRepo(activeRepoPath.value);
  };

  const loadMoreCommits = async () => {
    if (!activeRepoPath.value || !graphHasMore.value || isLoadingMoreCommits.value) return [];
    isLoadingMoreCommits.value = true;
    try {
      const page = await gitApi.getCommitGraph(activeRepoPath.value, commitNodes.value.length, 150);
      const existing = new Set(commitNodes.value.map((commit) => commit.id));
      const additions = page.nodes.filter((commit) => !existing.has(commit.id));
      commitNodes.value.push(...additions);
      graphHasMore.value = page.has_more;
      return additions;
    } finally {
      isLoadingMoreCommits.value = false;
    }
  };

  const locateCommit = async (commitId: string) => {
    let commit = commitNodes.value.find((item) => item.id === commitId);
    while (!commit && graphHasMore.value) {
      const additions = await loadMoreCommits();
      commit = additions.find((item) => item.id === commitId);
      if (additions.length === 0 && graphHasMore.value) break;
    }
    if (!commit) return false;
    await selectCommit(commit);
    return true;
  };

  const locateRevision = async (revision: string) => {
    const commitId = await gitApi.resolveRevision(activeRepoPath.value, revision);
    return await locateCommit(commitId);
  };

  const compareBranch = async (branch: BranchItem) => {
    const baseCommitId = repoInfo.value?.head_commit_id;
    const baseBranch = repoInfo.value?.head_branch || 'HEAD';
    if (!activeRepoPath.value || !baseCommitId) {
      throw new Error('The current branch has no commit to compare.');
    }

    selectedCommit.value = null;
    selectedCommitFiles.value = [];
    diffStore.clearSelection();
    branchComparison.value = {
      baseBranch,
      targetBranch: branch.name,
      baseCommitId,
      targetCommitId: branch.target_commit_id,
    };

    try {
      const files = await gitApi.getBranchChanges(
        activeRepoPath.value,
        baseCommitId,
        branch.target_commit_id,
      );
      branchComparisonFiles.value = files;
      if (files.length > 0) {
        const first = files[0];
        await diffStore.selectBranchComparisonFile(
          first.path,
          first.old_path,
          activeRepoPath.value,
          baseCommitId,
          branch.target_commit_id,
        );
      }
      return files;
    } catch (error) {
      branchComparison.value = null;
      branchComparisonFiles.value = [];
      diffStore.clearSelection();
      throw error;
    }
  };

  const clearBranchComparison = () => {
    branchComparison.value = null;
    branchComparisonFiles.value = [];
    diffStore.clearSelection();
  };

  const continueRevert = async () => {
    await gitApi.continueRevert(activeRepoPath.value);
    await loadRepo(activeRepoPath.value);
  };

  const abortRevert = async () => {
    await gitApi.abortRevert(activeRepoPath.value);
    await loadRepo(activeRepoPath.value);
  };

  const reset = async (target: string, mode: '--soft' | '--mixed' | '--hard' = '--mixed') => {
    await gitApi.reset(activeRepoPath.value, target, mode);
    await loadRepo(activeRepoPath.value);
  };

  const fetchRemote = async (repoPath?: string) => {
    const targetPath = repoPath || activeRepoPath.value;
    if (!targetPath) return;
    await gitApi.fetchRemote(targetPath);
    if (targetPath === activeRepoPath.value) {
      await loadRepo(targetPath);
      syncStatus.value = await gitApi.getSyncStatus(targetPath).catch(() => ({ incoming: [], outgoing: [] }));
    } else {
      await refreshSyncStatus(targetPath).catch(() => undefined);
    }
  };

  const pullRemote = async (strategy: 'merge' | 'rebase' | 'ff-only' = 'merge', repoPath?: string) => {
    const targetPath = repoPath || activeRepoPath.value;
    if (!targetPath) return;
    try {
      await gitApi.pullRemote(targetPath, strategy);
    } finally {
      if (targetPath === activeRepoPath.value) {
        await loadRepo(targetPath);
      } else {
        await refreshSyncStatus(targetPath).catch(() => undefined);
      }
    }
  };

  const pushRemote = async (forceWithLease = false, branchName?: string, repoPath?: string) => {
    const targetPath = repoPath || activeRepoPath.value;
    if (!targetPath) return;
    await gitApi.pushRemote(targetPath, forceWithLease, branchName);
    if (targetPath === activeRepoPath.value) {
      await loadRepo(targetPath);
      syncStatus.value = await gitApi.getSyncStatus(targetPath).catch(() => ({ incoming: [], outgoing: [] }));
    } else {
      await refreshSyncStatus(targetPath).catch(() => undefined);
    }
  };

  interface BulkOperationResult {
    succeeded: string[];
    failed: Array<{ path: string; error: string }>;
  }

  const resolveBulkTargetPaths = (repoPaths?: string[]): string[] => {
    if (repoPaths === undefined) {
      return repoList.value.map((repo) => repo.path);
    }
    const seen = new Set<string>();
    const resolved: string[] = [];
    for (const rawPath of repoPaths) {
      const normalized = normalizeStoredRepoPath(rawPath).trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      resolved.push(normalized);
    }
    return resolved;
  };

  const refreshBulkTargetsAfterOperation = async (targetPaths: string[], scoped: boolean) => {
    if (targetPaths.length === 0) return;
    if (scoped) {
      await runWithConcurrency(targetPaths, BULK_REPO_CONCURRENCY, async (path) => {
        await refreshSyncStatus(path).catch(() => undefined);
      });
    } else {
      await refreshAllRepoSyncStatuses(false);
    }
    const activePath = activeRepoPath.value ? normalizeStoredRepoPath(activeRepoPath.value) : '';
    if (activePath && (!scoped || targetPaths.includes(activePath))) {
      await loadRepo(activePath).catch(() => undefined);
    }
  };

  const runBulkRepoOperation = async (
    targetPaths: string[],
    operation: (repoPath: string) => Promise<void>,
    concurrency = BULK_REPO_CONCURRENCY,
  ): Promise<BulkOperationResult> => {
    const outcomes = new Array<{ ok: true } | { ok: false; error: string }>(targetPaths.length);
    await runWithConcurrency(targetPaths, concurrency, async (repoPath, index) => {
      try {
        await operation(repoPath);
        outcomes[index] = { ok: true };
      } catch (error) {
        outcomes[index] = { ok: false, error: formatGitError(error) };
      }
    });
    const succeeded: string[] = [];
    const failed: Array<{ path: string; error: string }> = [];
    targetPaths.forEach((repoPath, index) => {
      const outcome = outcomes[index];
      if (outcome?.ok) {
        succeeded.push(repoPath);
      } else {
        failed.push({ path: repoPath, error: outcome?.error ?? 'Unknown error' });
      }
    });
    return { succeeded, failed };
  };

  const fetchAllRepos = async (
    repoPaths?: string[],
    concurrency = BULK_REPO_CONCURRENCY,
  ): Promise<BulkOperationResult> => {
    const targetPaths = resolveBulkTargetPaths(repoPaths);
    if (targetPaths.length === 0) {
      return { succeeded: [], failed: [] };
    }
    const result = await runBulkRepoOperation(
      targetPaths,
      (repoPath) => gitApi.fetchRemote(repoPath),
      concurrency,
    );
    await refreshBulkTargetsAfterOperation(targetPaths, repoPaths !== undefined);
    return result;
  };

  const pullAllRepos = async (
    strategy: 'merge' | 'rebase' | 'ff-only' = 'merge',
    repoPaths?: string[],
    concurrency = BULK_REPO_CONCURRENCY,
  ): Promise<BulkOperationResult> => {
    const targetPaths = resolveBulkTargetPaths(repoPaths);
    if (targetPaths.length === 0) {
      return { succeeded: [], failed: [] };
    }
    const result = await runBulkRepoOperation(
      targetPaths,
      (repoPath) => gitApi.pullRemote(repoPath, strategy),
      concurrency,
    );
    await refreshBulkTargetsAfterOperation(targetPaths, repoPaths !== undefined);
    return result;
  };

  const pushAllRepos = async (
    forceWithLease = false,
    repoPaths?: string[],
    concurrency = BULK_REPO_CONCURRENCY,
  ): Promise<BulkOperationResult> => {
    const targetPaths = resolveBulkTargetPaths(repoPaths);
    if (targetPaths.length === 0) {
      return { succeeded: [], failed: [] };
    }
    const result = await runBulkRepoOperation(
      targetPaths,
      (repoPath) => gitApi.pushRemote(repoPath, forceWithLease),
      concurrency,
    );
    await refreshBulkTargetsAfterOperation(targetPaths, repoPaths !== undefined);
    return result;
  };

  const refreshSyncStatus = async (repoPath = activeRepoPath.value) => {
    if (!repoPath) return;
    const status = await gitApi.getSyncStatus(repoPath);
    repoSyncStatuses.value = { ...repoSyncStatuses.value, [repoPath]: status };
    if (repoPath === activeRepoPath.value) syncStatus.value = status;
  };

  const refreshAllRepoSyncStatuses = async (fetchFirst = false) => {
    if (isRefreshingRepoSyncStatuses.value) return;
    isRefreshingRepoSyncStatuses.value = true;
    const activePath = activeRepoPath.value;
    const repos = [...repoList.value];
    try {
      await runWithConcurrency(repos, BULK_REPO_CONCURRENCY, async (repo) => {
        if (fetchFirst) await gitApi.fetchRemote(repo.path).catch(() => undefined);
        await refreshSyncStatus(repo.path).catch(() => undefined);
      });

      // A fetch changes remote-tracking branches and the commit graph, not just
      // the incoming/outgoing counters. Refresh those visible data sets for the
      // active repository without replacing working-tree state or selections.
      if (fetchFirst && activePath && activePath === activeRepoPath.value) {
        const [branchResult, tagResult, graphResult, syncResult] = await Promise.allSettled([
          gitApi.listBranches(activePath),
          gitApi.listTags(activePath),
          gitApi.getCommitGraph(activePath, 0, 150),
          gitApi.getSyncStatus(activePath),
        ]);
        if (activePath === activeRepoPath.value) {
          if (branchResult.status === 'fulfilled') branches.value = branchResult.value;
          if (tagResult.status === 'fulfilled') tags.value = tagResult.value;
          if (graphResult.status === 'fulfilled') {
            const selectedId = selectedCommit.value?.id;
            commitNodes.value = graphResult.value.nodes;
            graphHasMore.value = graphResult.value.has_more;
            selectedCommit.value = graphResult.value.nodes.find((commit) => commit.id === selectedId)
              || graphResult.value.nodes[0]
              || null;
          }
          if (syncResult.status === 'fulfilled') {
            syncStatus.value = syncResult.value;
            repoSyncStatuses.value = { ...repoSyncStatuses.value, [activePath]: syncResult.value };
          }
        }
      }
    } finally {
      isRefreshingRepoSyncStatuses.value = false;
    }
  };

  const updateBranch = async (branchName: string) => {
    try {
      await gitApi.updateBranch(activeRepoPath.value, branchName);
    } finally {
      await loadRepo(activeRepoPath.value);
    }
  };

  const discoverRoots = async () => {
    const roots = await gitApi.discoverGitRoots(activeRepoPath.value);
    for (const path of roots) {
      if (repoList.value.some((repo) => repo.path === path)) continue;
      const validation = await gitApi.validateRepo(path);
      if (validation.valid) repoList.value.push({ path, name: validation.name || path.split(/[\\/]/).pop() || path, lastOpened: Date.now() });
    }
    saveReposToStorage();
    return roots.length;
  };

  return {
    repoList,
    repoGroups,
    activeRepoPath,
    repoInfo,
    statusSummary,
    selectedChangePaths,
    branches,
    remotes,
    tags,
    stashes,
    syncStatus,
    repoSyncStatuses,
    isRefreshingRepoSyncStatuses,
    isSyncStatusOpen,
    isWorktreeManagerOpen,
    isPullRequestOpen,
    commitNodes,
    graphHasMore,
    isLoadingMoreCommits,
    selectedCommit,
    selectedCommitFiles,
    branchComparison,
    branchComparisonFiles,
    isLoading,
    errorMessage,
    isAddRepoModalOpen,
    isBranchModalOpen,
    isTagModalOpen,
    isStashModalOpen,
    isMergeModalOpen,
    isRebaseModalOpen,
    isRenameBranchModalOpen,
    isResetModalOpen,
    isRemoteModalOpen,
    targetBranchForAction,
    targetCommitForAction,
    targetRepoGroupForAdd,
    loadRepo,
    addRepo,
    removeRepo,
    switchRepo,
    createRepoGroup,
    renameRepoGroup,
    deleteRepoGroup,
    setRepoGroup,
    reorderRepo,
    reorderRepoGroup,
    stageFile,
    stageAll,
    stageFiles,
    unstageFile,
    unstageAll,
    unstageFiles,
    toggleChangeSelection,
    selectAllChanges,
    clearChangeSelection,
    prepareSelectedChanges,
    discardFile,
    commit,
    commitAndPush,
    checkoutBranch,
    smartCheckoutBranch,
    createBranch,
    deleteBranch,
    renameBranch,
    updateRemoteUrl,
    createTag,
    syncTags,
    pushTag,
    pushAllTags,
    deleteTag,
    createStash,
    popStash,
    applyStash,
    dropStash,
    renameStash,
    createShelf,
    selectCommit,
    loadMoreCommits,
    locateCommit,
    locateRevision,
    compareBranch,
    clearBranchComparison,
    mergeBranch,
    abortMerge,
    continueMerge,
    rebase,
    interactiveRebase,
    continueRebase,
    abortRebase,
    cherryPick,
    continueCherryPick,
    abortCherryPick,
    revertCommit,
    continueRevert,
    abortRevert,
    reset,
    fetchRemote,
    pullRemote,
    updateBranch,
    pushRemote,
    fetchAllRepos,
    pullAllRepos,
    pushAllRepos,
    refreshSyncStatus,
    refreshAllRepoSyncStatuses,
    discoverRoots,
    openModal: uiStore.openModal,
    closeModal: uiStore.closeModal,
    closeAllModals: uiStore.closeAllModals,
  };
});
