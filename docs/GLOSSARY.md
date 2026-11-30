# tern-worktrees

Git worktrees shown as Tern tabs, for the user and for agents, without Orca.

## Language

### Worktrees

**Worktree root**:
The directory where the plugin makes worktrees, one folder for each repository. When omp is installed and `TERN_WT_HOME` is not set, it is omp's default worktree root, usually `~/.omp/wt`, which also holds omp-owned worktrees. Then, when `omp config list --json` fails, the root is unknown and the commands fail with `omp_failed`.
_Avoid_: Workspace, worktree dir

**Managed worktree**:
A worktree at `<root>/<repo>/<slug>`, two levels below the worktree root, where `<repo>` is the folder name of the main checkout. `tern-wt` makes it, lists it and tears it down. The CLI docs also call it tern-managed, and `branches` gives it the owner `tern`.
_Avoid_: Tern worktree, own worktree

**omp-owned worktree**:
A worktree in the omp worktree root that is not a managed worktree, for example a pull request checkout on the branch `pr-<n>` or a `/wt` session worktree of omp. `tern-wt` opens it where it is and does not tear it down.
_Avoid_: Foreign worktree, omp worktree

**Clone mode**:
The omp setting `worktree.clone`, read in the repository when omp is installed, for each worktree root. When it is true, `tern-wt` makes each worktree that `create` adds with `omp worktree add`, as a copy-on-write clone of the main checkout with its ignored files. A rebuilt relocation uses plain git.
_Avoid_: Copy mode, fast checkout

**Worktree tab**:
A Tern tab with its panes in a managed worktree.
_Avoid_: Branch tab

**Repository session**:
The one Tern session that holds the tabs of one repository: its main checkout and its worktree tabs. The plugin opens each worktree tab there, and makes the session when the repository has none.
_Avoid_: Project session, workspace

**Worktree row**:
A row in the Tern command palette that opens the worktree tab of one branch or pull request.
_Avoid_: Palette entry, worktree command

**Issue branch**:
A branch made or reused by `create --issue`, named `<prefix>/<number>-<slug>` unless the user overrides the name. The prefix is `fix` for a `Bug` issue type or a label in `issueBranch.fixLabels`, otherwise `feat`. Its `branch.<branch>.ternIssue` git setting records the issue URL. This local association writes nothing on GitHub unless `issueBranch.linkOnGitHub` is true.
_Avoid_: Issue worktree, ticket branch

**Worktree variables**:
The environment variables `TERN_WT_PATH`, `TERN_WT_MAIN` and `TERN_WT_BRANCH` of a shell that starts in a worktree in the worktree root, naming the worktree, its main checkout and its branch. `TERN_WT_PORT` is the worktree base port exported by environment activation, preparation and heavy commands for a linked branch worktree.
_Avoid_: Worktree env, `TERN_WT_ROOT`

**Worktree base port**:
The even application port assigned to a linked branch worktree, paired with the next port for a second development server. It belongs to that branch worktree, unlike the declared Docker service ports shared by all worktrees of a repository.
_Avoid_: Branch port

**Worktree segment**:
The part of the Tern status line that shows the branch of the worktree of the pane with the focus. When that worktree has changed files, the segment also shows the number of changed files.
_Avoid_: Status badge, branch indicator

**Worktree index**:
The list of each worktree in the worktree root, with its main checkout, its branch and its number of changed files. The plugin keeps the list in Tern for the worktree variables and the worktree segment.
_Avoid_: Worktree cache, worktree map

**Relocate**:
To move the worktree of a branch into the worktree root from a directory that is not in the root. The worktree then is a managed worktree. When the worktree must be made again, the ignored files that are hard to rebuild come along. A file in a submodule path that is not initialized stops it.
_Avoid_: Adopt, migrate, import

**Hard-to-rebuild file**:
An ignored file that no build, install or tool run makes again, for example a `.env` file. Also each file in a submodule path that is not initialized in the worktree, which git does not list. Its loss counts as work to lose. Ignored build output, installed packages and tool caches are not hard to rebuild. A repository can name more rebuildable path segments in the `rebuildable` key of the main checkout's `.tern/worktree.json`, for example a log or a generated declaration. At teardown, a copy with the bytes of the file at the same path in the main checkout also does not count.
_Avoid_: Secret file, precious file

**Work to lose**:
The changes, the new files that git does not track, the submodule commits not held by a remote branch or by the main checkout's committed submodule history, and the hard-to-rebuild files that a delete of a worktree destroys.
_Avoid_: Dirty files, losses

### Teardown

**Teardown**:
The removal of a managed worktree and, as the teardown policy says, of its branch. The toast after a teardown says `deleted worktree`. That is the text the user sees, not a name for the step.
_Avoid_: Cleanup, delete, close

**Delivery finish**:
The consented teardown at the real end of an omp delivery. The saved plan covers the current worktree and the worktrees the run registered, when they have a merged pull request. It waits for the caller to exit and reports the result after the tab closes. It preserves work to lose, busy worktrees and blocked orchestration lanes.

**Finish cause**:
The stable `code` that identifies why delivery finish kept a target or reported an execution error. Each entry has `path`, `code` and optional `detail` containing an external exception message for inspection. Automation matches the code. Tern shows a readable label. The [finish cause table](../skills/tern-worktrees/SKILL.md#finish-causes) lists the codes. This term does not change the `reason` fields of `clean`.

**Teardown policy**:
The rule that tells a teardown what to do with the branch: keep it, delete it when merged, or delete it.
_Avoid_: Delete mode, cleanup policy

**Force delete**:
A teardown that discards the uncommitted work in the worktree.
_Avoid_: Force remove, hard delete

### Repositories and settings

**Clone root**:
The directory that holds the clones of GitHub repositories, one folder for each owner.
_Avoid_: Projects dir, code root

**Name with owner**:
The form `<owner>/<name>` that identifies a GitHub repository, for example in `clone` and `new-repo`.
_Avoid_: Full name, repo path

**Options file**:
The file of user settings for the plugin: the teardown policy, the clone root, the hotkeys, the issue branch rules and the setup commands.
_Avoid_: Config, settings file

**Setup commands**:
The shell commands that the `setup` key of the options file lists for one repository, by its name with owner. They run in the worktree tab of each new worktree of that repository, where the user sees them and can stop them.
_Avoid_: Setup hook, post-create script, setup script

**Repo picker**:
The list from which the user selects a repository: one open in a session, one on GitHub, or a new one.
_Avoid_: Project picker

**Branch picker**:
The list of the branches and pull requests of one repository. The user selects one, selects `New branch…` to type a new branch name, or selects `From issue…` to derive an issue branch from a GitHub issue.
_Avoid_: Worktree picker
