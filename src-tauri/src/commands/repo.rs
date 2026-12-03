use gitbx_core::{
    BranchItem, GitService, RemoteItem, RepoStatusSummary, RepositoryInfo, StashItem, TagItem,
};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use gitbx_contracts::GitErrorResponse;

type CommandResult<T> = std::result::Result<T, String>;

fn format_gitbx_err(err: impl Into<gitbx_core::GitbxError>) -> String {
    let response = GitErrorResponse::from(err.into());
    serde_json::to_string(&response).unwrap_or(response.message)
}

async fn run_blocking<T, F>(task: F) -> CommandResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> gitbx_core::Result<T> + Send + 'static,
{
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|err| {
            format_gitbx_err(gitbx_core::GitbxError::General(format!(
                "Background Git task failed: {err}"
            )))
        })?
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn init_repo(repo_path: String) -> CommandResult<RepositoryInfo> {
    let repo = git2::Repository::init(&repo_path).map_err(format_gitbx_err)?;
    let path = repo
        .path()
        .parent()
        .unwrap_or(repo.path())
        .to_string_lossy()
        .to_string();
    GitService::info(&path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn clone_repo(
    url: String,
    destination: String,
    username: Option<String>,
    password: Option<String>,
) -> CommandResult<RepositoryInfo> {
    run_blocking(move || {
        GitService::clone_repo_with_auth(
            &url,
            &destination,
            username.as_deref(),
            password.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn get_repo_info(repo_path: String) -> CommandResult<RepositoryInfo> {
    GitService::info(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_repo_status(repo_path: String) -> CommandResult<RepoStatusSummary> {
    GitService::open(&repo_path)
        .map_err(format_gitbx_err)?
        .get_status()
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn list_branches(repo_path: String) -> CommandResult<Vec<BranchItem>> {
    GitService::open(&repo_path)
        .map_err(format_gitbx_err)?
        .list_branches(None)
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn list_remotes(repo_path: String) -> CommandResult<Vec<RemoteItem>> {
    GitService::open(&repo_path)
        .map_err(format_gitbx_err)?
        .list_remotes()
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn set_remote_url(
    repo_path: String,
    remote_name: String,
    url: String,
    push_url: Option<String>,
) -> CommandResult<()> {
    GitService::set_remote_urls(&repo_path, &remote_name, &url, push_url.as_deref())
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_repository_ssh_key(repo_path: String) -> CommandResult<Option<String>> {
    GitService::open(&repo_path)
        .and_then(|repo| repo.repository_ssh_key())
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn set_repository_ssh_key(
    repo_path: String,
    key_path: Option<String>,
) -> CommandResult<()> {
    GitService::with_write_lock(&repo_path, |repo| {
        repo.set_repository_ssh_key(key_path.as_deref())
    })
    .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn stage_file(repo_path: String, file_path: String) -> CommandResult<()> {
    GitService::with_write_lock(&repo_path, |repo| {
        GitService::validate_file_path(&repo_path, &file_path)?;
        repo.stage_file(&file_path)
    })
    .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn unstage_file(repo_path: String, file_path: String) -> CommandResult<()> {
    GitService::validate_file_path(&repo_path, &file_path).map_err(format_gitbx_err)?;
    GitService::with_write_lock(&repo_path, |repo| repo.unstage_file(&file_path))
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn stage_all(repo_path: String) -> CommandResult<()> {
    GitService::with_write_lock(&repo_path, |repo| repo.stage_all()).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn unstage_all(repo_path: String) -> CommandResult<()> {
    GitService::with_write_lock(&repo_path, |repo| repo.unstage_all()).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn discard_file(repo_path: String, file_path: Option<String>) -> CommandResult<()> {
    GitService::discard_file(&repo_path, file_path.as_deref()).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn create_commit(
    repo_path: String,
    message: String,
    author: String,
    email: String,
    amend: Option<bool>,
    sign: Option<bool>,
    pre_commit_command: Option<String>,
) -> CommandResult<String> {
    GitService::create_commit_advanced(
        &repo_path,
        &message,
        &author,
        &email,
        amend.unwrap_or(false),
        sign.unwrap_or(false),
        pre_commit_command.as_deref(),
    )
    .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_commit_template(repo_path: String) -> CommandResult<Option<String>> {
    GitService::get_commit_template(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn commit_and_push(
    repo_path: String,
    message: String,
    author: String,
    email: String,
) -> CommandResult<String> {
    GitService::commit_and_push(&repo_path, &message, &author, &email).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn checkout_branch(repo_path: String, branch_name: String) -> CommandResult<()> {
    GitService::with_write_lock(&repo_path, |repo| repo.checkout_branch(&branch_name))
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn smart_checkout_branch(
    repo_path: String,
    branch_name: String,
) -> CommandResult<gitbx_core::BranchCheckoutResult> {
    GitService::smart_checkout_branch(&repo_path, &branch_name).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn create_branch(
    repo_path: String,
    name: String,
    target_commit_id: Option<String>,
    checkout: Option<bool>,
) -> CommandResult<()> {
    GitService::create_branch(
        &repo_path,
        &name,
        target_commit_id.as_deref(),
        checkout.unwrap_or(true),
    )
    .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn delete_branch(
    repo_path: String,
    name: String,
    force: Option<bool>,
) -> CommandResult<()> {
    GitService::delete_branch(&repo_path, &name, force.unwrap_or(false)).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn rename_branch(
    repo_path: String,
    old_name: String,
    new_name: String,
) -> CommandResult<()> {
    GitService::rename_branch(&repo_path, &old_name, &new_name).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn list_tags(repo_path: String) -> CommandResult<Vec<TagItem>> {
    GitService::open(&repo_path)
        .map_err(format_gitbx_err)?
        .list_tags()
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn create_tag(
    repo_path: String,
    name: String,
    message: Option<String>,
    commit_id: Option<String>,
) -> CommandResult<()> {
    GitService::create_tag(&repo_path, &name, message.as_deref(), commit_id.as_deref())
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn sync_tags(repo_path: String, remote: Option<String>) -> CommandResult<()> {
    GitService::sync_tags(&repo_path, remote.as_deref()).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn push_tag(repo_path: String, remote: String, name: String) -> CommandResult<()> {
    GitService::push_tag(&repo_path, &remote, &name).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn push_all_tags(repo_path: String, remote: String) -> CommandResult<()> {
    GitService::push_all_tags(&repo_path, &remote).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn delete_tag(
    repo_path: String,
    name: String,
    remote: Option<String>,
) -> CommandResult<()> {
    GitService::delete_tag(&repo_path, &name, remote.as_deref()).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn list_stashes(repo_path: String) -> CommandResult<Vec<StashItem>> {
    let mut repo = GitService::open(&repo_path).map_err(format_gitbx_err)?;
    repo.list_stashes().map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn create_stash(repo_path: String, message: Option<String>) -> CommandResult<()> {
    GitService::create_stash(&repo_path, message.as_deref()).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn pop_stash(repo_path: String, index: Option<usize>) -> CommandResult<()> {
    GitService::pop_stash(&repo_path, index.unwrap_or(0)).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn reset(repo_path: String, target: String, mode: String) -> CommandResult<()> {
    GitService::reset(&repo_path, &target, &mode).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn merge(
    repo_path: String,
    target: String,
    strategy: Option<String>,
    message: Option<String>,
) -> CommandResult<()> {
    GitService::merge_with_options(
        &repo_path,
        &target,
        strategy.as_deref().unwrap_or("default"),
        message.as_deref(),
    )
    .map(|_| ())
    .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn merge_abort(repo_path: String) -> CommandResult<()> {
    GitService::abort_merge(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn merge_continue(repo_path: String) -> CommandResult<String> {
    GitService::continue_merge(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn cherry_pick(repo_path: String, commit_id: String) -> CommandResult<()> {
    GitService::cherry_pick(&repo_path, &commit_id).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn cherry_pick_continue(repo_path: String) -> CommandResult<String> {
    GitService::continue_cherry_pick(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn revert(repo_path: String, commit_id: String) -> CommandResult<()> {
    GitService::revert(&repo_path, &commit_id).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn revert_continue(repo_path: String) -> CommandResult<String> {
    GitService::continue_revert(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn revert_abort(repo_path: String) -> CommandResult<()> {
    GitService::abort_revert(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_commit_changes(
    repo_path: String,
    commit_id: String,
) -> CommandResult<Vec<gitbx_core::FileStatusItem>> {
    GitService::get_commit_changes(&repo_path, &commit_id).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn apply_stash(repo_path: String, index: usize) -> CommandResult<()> {
    GitService::apply_stash(&repo_path, index).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn drop_stash(repo_path: String, index: usize) -> CommandResult<()> {
    GitService::drop_stash(&repo_path, index).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn rename_stash(repo_path: String, index: usize, message: String) -> CommandResult<()> {
    GitService::rename_stash(&repo_path, index, &message).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_stash_changes(
    repo_path: String,
    commit_id: String,
) -> CommandResult<Vec<gitbx_core::FileStatusItem>> {
    GitService::get_stash_changes(&repo_path, &commit_id).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn create_shelf(
    repo_path: String,
    message: String,
    file_paths: Vec<String>,
) -> CommandResult<()> {
    GitService::create_shelf(&repo_path, &message, &file_paths).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn resolve_revision(repo_path: String, revision: String) -> CommandResult<String> {
    GitService::resolve_revision(&repo_path, &revision).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_branch_changes(
    repo_path: String,
    base_revision: String,
    target_revision: String,
) -> CommandResult<Vec<gitbx_core::FileStatusItem>> {
    GitService::get_changes_between(&repo_path, &base_revision, &target_revision)
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn fetch_remote(repo_path: String, remote_name: Option<String>) -> CommandResult<()> {
    run_blocking(move || {
        if let Some(remote) = remote_name {
            GitService::with_write_lock(&repo_path, |repo| repo.fetch_remote(&remote))
        } else {
            GitService::fetch_all(&repo_path)
        }
    })
    .await
}

#[tauri::command]
pub async fn pull(repo_path: String, strategy: Option<String>) -> CommandResult<()> {
    run_blocking(move || {
        GitService::pull_with_strategy(&repo_path, "origin", strategy.as_deref().unwrap_or("merge"))
    })
    .await
}

#[tauri::command]
pub async fn update_branch(repo_path: String, branch_name: String) -> CommandResult<()> {
    run_blocking(move || GitService::update_branch_fast_forward(&repo_path, &branch_name)).await
}

#[tauri::command]
pub async fn push(
    repo_path: String,
    force_with_lease: Option<bool>,
    branch_name: Option<String>,
) -> CommandResult<()> {
    run_blocking(move || {
        if force_with_lease.unwrap_or(false) {
            GitService::push_force_with_lease(&repo_path, "origin", branch_name.as_deref())
        } else if let Some(branch_name) = branch_name.as_deref() {
            GitService::push_branch(&repo_path, "origin", branch_name)
        } else {
            GitService::push(&repo_path, "origin")
        }
    })
    .await
}

#[tauri::command]
pub async fn get_sync_status(repo_path: String) -> CommandResult<gitbx_core::SyncStatus> {
    run_blocking(move || GitService::get_sync_status(&repo_path)).await
}

#[tauri::command]
pub async fn rebase(repo_path: String, upstream: String) -> CommandResult<()> {
    GitService::rebase(&repo_path, &upstream)
        .map(|_| ())
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn get_interactive_rebase_commits(
    repo_path: String,
    upstream: String,
) -> CommandResult<Vec<gitbx_core::RebaseCommit>> {
    GitService::get_interactive_rebase_commits(&repo_path, &upstream).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn interactive_rebase(
    repo_path: String,
    upstream: String,
    plan: Vec<gitbx_core::RebasePlanItem>,
) -> CommandResult<()> {
    GitService::interactive_rebase(&repo_path, &upstream, &plan).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn rebase_continue(repo_path: String) -> CommandResult<()> {
    GitService::continue_rebase(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn operation_abort(repo_path: String) -> CommandResult<()> {
    GitService::abort_operation(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn worktree_add(
    repo_path: String,
    destination: String,
    branch: String,
) -> CommandResult<()> {
    GitService::worktree(&repo_path, &destination, &branch).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn list_worktrees(repo_path: String) -> CommandResult<Vec<gitbx_core::WorktreeInfo>> {
    GitService::list_worktrees(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn remove_worktree(
    repo_path: String,
    worktree_path: String,
    force: Option<bool>,
) -> CommandResult<()> {
    GitService::remove_worktree(&repo_path, &worktree_path, force.unwrap_or(false))
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn set_worktree_locked(
    repo_path: String,
    worktree_path: String,
    locked: bool,
    reason: Option<String>,
) -> CommandResult<()> {
    GitService::set_worktree_locked(&repo_path, &worktree_path, locked, reason.as_deref())
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn prune_worktrees(repo_path: String) -> CommandResult<()> {
    GitService::prune_worktrees(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn discover_git_roots(repo_path: String) -> CommandResult<Vec<String>> {
    GitService::discover_git_roots(&repo_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn open_pull_request(
    app: AppHandle,
    repo_path: String,
    base: String,
    compare: String,
) -> CommandResult<()> {
    let url =
        GitService::pull_request_url(&repo_path, &base, &compare).map_err(format_gitbx_err)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_local_history(
    repo_path: String,
    file_path: String,
) -> CommandResult<Vec<gitbx_core::LocalHistoryEntry>> {
    GitService::list_local_history(&repo_path, &file_path).map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn create_local_history_snapshot(
    repo_path: String,
    file_path: String,
    label: String,
) -> CommandResult<gitbx_core::LocalHistoryEntry> {
    GitService::create_local_history_snapshot(&repo_path, &file_path, &label)
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn restore_local_history(
    repo_path: String,
    file_path: String,
    snapshot_id: String,
) -> CommandResult<()> {
    GitService::restore_local_history(&repo_path, &file_path, &snapshot_id)
        .map_err(format_gitbx_err)
}

#[tauri::command]
pub async fn read_local_history(
    repo_path: String,
    file_path: String,
    snapshot_id: String,
) -> CommandResult<String> {
    GitService::read_local_history(&repo_path, &file_path, &snapshot_id).map_err(format_gitbx_err)
}
