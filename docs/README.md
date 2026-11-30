# tern-worktrees

`tern-worktrees` shows git worktrees as Tern tabs. This page tells how the plugin works and why. Install and usage are in the [README](https://github.com/riicodespretty/tern-worktrees/blob/main/README.md), and the terms are in the [glossary](GLOSSARY.md). Agents read four more docs: the [issue tracker](agents/issue-tracker.md), the [domain docs](agents/domain.md), the [triage labels](agents/triage-labels.md) and the [architecture decision records](https://github.com/riicodespretty/tern-worktrees/tree/main/docs/adr).

## Why worktrees move from Orca to Tern

Before this plugin, Orca made the worktrees and showed each one in its own app. The user works in the terminal in Tern, so each worktree was in two apps, with two lists of open work. With this plugin, Tern opens each worktree as a tab in the session of its repository, and closing the tab asks to tear the worktree down. Agents use the same `tern-wt` CLI, so a worktree that an agent makes is a tab that the user sees.

A branch can still have an Orca worktree. When the user picks that branch, the plugin offers to relocate the worktree into the worktree root. After a relocation, Orca shows the previous path as missing. The plugin does not change the Orca data.

## Architecture

The design has four parts:

- `tern-wt`, a Bun and TypeScript CLI in `src/`, the single implementation. Each git and gh step runs in the CLI.
- The window half of the plugin, `window.luau`, a thin UI over the CLI. It opens the native pickers and prompts of Tern, turns each answer into a CLI call, and keeps each worktree tab matched to its worktree. It also keeps the worktree rows of the command palette, the worktree index and the worktree segment current. It types the setup commands into a new worktree tab.
- The host half of the plugin, `host.luau`. It holds only the spawn filter. The filter gives the worktree variables to a new shell in a worktree in the worktree root.
- The bundled omp extension in `omp/`, loaded through omp's native extension discovery. It registers the delivery finish lifecycle, validates built-in `ask` consent and delegates teardown to the CLI. It also moves a session into a worktree tab when `tern-wt create --enter` or `tern-wt enter` asks for it.

The omp skill and the Carly exports give agents the same CLI, so the user and the agents get the same behavior.

### The CLI

Each command prints one JSON object, and each failure has an error code. The window half reads the code to select its next step. For example, `worktree_exists_elsewhere` opens the Relocate picker. Bun runs the TypeScript source and supplies the built-in YAML parser for post-merge workflow inspection. Vitest tests the same files. The CLI uses no registry runtime dependency.

`branches` lists the local branches and the branches on `origin`, each once, newest commit first. `branches --offline` reads only local refs: no fetch, no pull request list and no GitHub lookup of the default branch. The worktree rows use it, so most of their refreshes cost no network traffic.

To find if a folder is the top folder of a checkout, `checkoutAt` in `src/git.ts` compares the path that git prints with the real path of that folder. Git prints real paths, with each symbolic link resolved, so a folder path that goes through a symbolic link is not equal to the path that git prints.

### The links of the CLI and the skill

Tern 0.8.3 has no install hook, and the manifest has no field for a CLI or a skill. `tern plugin install` only copies the package into the plugin folder of Tern. Thus, each time the window half loads, it runs `tern-wt setup` from the plugin folder. `setup` links `~/.local/bin/tern-wt` and `~/.agents/skills/tern-worktrees` to the package that it runs from. It also links the applicable omp agent directories' `extensions/tern-worktrees-omp` to that package. omp loads the bundled extension through its native package discovery on the next session start. Setup covers the default agent, active agent and real profiles on disk. It uses omp configuration paths and preserves unrelated extension links.

After checking the new links, `setup` removes the previous `~/.omp/agent/skills/tern-worktrees` link only when it points to `skills/tern-worktrees` in a package with the `package.json` name `tern-worktrees`. Real folders, unrelated links and targets that cannot be identified stay unchanged. The `links` list reports a removed link with its previous target and action `removed`.

The window half loads when a window starts, and also when `tern plugin install`, `tern plugin reload` or a change in a linked plugin folder loads the plugin again in an open window. In a sandbox on Tern 0.8.3, an install into an open window sent no `window_start` event, so a `window_start` handler made no links until the next window. A load has a budget of 50 ms, and Tern disables a plugin that goes over it until the next reload. Thus the load only starts a 0 ms timer, and the timer starts `setup`. The load does not start a process or wait for one.

`setup` runs at each load, so a second run must change nothing. When a link points at its target, `setup` keeps it, and the window half shows no toast. When `setup` makes or replaces a link, one `Linked tern-wt, the tern-worktrees skill and the OMP extension` toast shows. `setup` checks each link and its parent folders before it changes anything. Thus, a `path_conflict` keeps the machine as it was, and the toast is `Setup failed: <message>`. It writes the links and their parent folders, not the plugin sources. Thus, it does not cause Tern to load a linked plugin again. Restart running omp sessions to load the extension.

Two windows can start at the same time, so two `setup` runs can make the same link. When `setup` cannot make a link because the link is there and points at the same target, the other run made it, and `setup` gives `kept`, not `path_conflict`.

Setup covers named profiles on disk without creating new ones. Run `tern-wt setup` again after creating a profile. It does not edit omp configuration, manifests or plugin lock files.

### omp

omp makes worktrees too: pull request checkouts, `/wt` session worktrees and task sandboxes, all in one worktree root. When omp is installed, `tern-wt` uses that root, omp's default worktree root, usually `~/.omp/wt`, so the user has one folder for all worktrees, and omp lists the managed worktrees as its own. `TERN_WT_HOME` still wins, so the tests and the smoke test do not touch the real root. `src/omp.ts` is the one module that runs omp.

omp does not print its root in `omp config list`, so `ompRootDir` in `src/paths.ts` copies the rule of omp 18.8.6: `$OMP_WORKTREE_DIR`, else the omp setting `worktree.base`, else `<data root>/wt`. The spaces at the two ends of each override do not count, a leading `~` becomes the home folder of the OS, a value that is still relative does not count, and the result is normalized without a trailing separator, so the window half can match path prefixes. The data root is `~/<PI_CONFIG_DIR or .omp>`, plus `profiles/<profile>` for the profile in `OMP_PROFILE`, or in `PI_PROFILE` when `OMP_PROFILE` is not set. On Linux and macOS, with the default agent folder, `$XDG_DATA_HOME/omp` (or `$XDG_DATA_HOME/omp/profiles/<profile>`) replaces it when that folder is on disk. The unit tests inject the env, the platform and the file check, and a check against the real omp in scratch home folders gave the same root for each case.

The root comes from `omp config list --json` run in `/`, so the config of a project cannot move it. When omp is on disk but that command fails or prints no JSON object, the commands that need the root fail with `omp_failed`. A fallback to `~/.tern-wt/worktrees` can put new worktrees where omp does not see them, hide the managed worktrees from `list` and `remove`, and relocate an omp-owned worktree, so the CLI fails closed. `~/.tern-wt/worktrees` is the root only when no omp binary is on disk.

Clone mode comes from the same command run in the repository, so the config of the project applies, and it applies for each root, `TERN_WT_HOME` included. When that run fails, `create` uses plain git and adds a warning. omp 18.8.6 moves an invalid `.omp/config.yml` aside to `.omp/config.yml.broken-<id>` when it reads it, so this probe can change the repository.

A worktree at `<root>/<repo>/<slug>` is a managed worktree. Each other worktree in the root is omp-owned: `create` opens it where it is, `list` does not show it, `branches` marks it with `owner: "omp"`, and `remove` refuses it with `not_managed`. `create` matches an omp-owned worktree by its branch. omp checks out pull request `<n>` on the branch `pr-<n>`, also for a pull request from the same repository, where `create --pr` targets the head branch. Thus, when no worktree has the head branch, `create` reuses the omp-owned worktree on `pr-<n>` when the git config key `branch.pr-<n>.ompPrHeadRef` that omp writes is not set or names the head branch.

When the main checkout has the branch, also the head branch of `create --pr`, `create` opens the main checkout where it is, with `owner: "main"` and the status `reused`. `create` does not offer Relocate for the main checkout, also with `--relocate`. git cannot move the main working tree, and a move of the branch into a new worktree must first change the `HEAD` of the main checkout. The user did not ask for that change.

`omp worktree clear` deletes each worktree in the root that omp sees as orphaned, also without `--all`, and `--all` deletes each one, all with no check for uncommitted changes. omp sees a live managed worktree as orphaned when git has `worktree.useRelativePaths=true`, or when the main checkout moved. The plugin cannot stop that, so the docs tell the user to run `omp worktree clear --dry-run` first.

In clone mode, `create` runs `omp worktree add`, and the new worktree starts with copies of the ignored files of the main checkout, for example `.env`. omp sets no upstream, so for a new branch `create` first runs `git branch`, which applies `branch.autoSetupMerge` as `git worktree add -b` does, then lets omp check out that branch. Thus `--new` gets the same upstream in the two modes. The teardown skips an ignored file with the bytes of the file at the same path in the main checkout: it compares the bytes in fixed-size chunks, and stops at the first difference, so a large artifact does not load into memory. A rebuilt relocation uses plain `git worktree add`, because it copies the ignored files of the first worktree, and a clone puts the copies of the main checkout there first.

omp clones the files of the main checkout, also the `.git` file of each submodule. That file holds a relative path, for example `gitdir: ../../.git/modules/<name>`. In a linked worktree, `.git` is a file, so the path goes to no git folder: `git status` fails in the worktree and in the submodule, and `git submodule update` fails. Thus `create` reads the submodule paths from the `.gitmodules` files, at each depth, and finds each `.git` file that points to no git folder. It runs git for each `.gitmodules` file in the top folder of the worktree, because git fails in a folder with a broken `.git` file. It first copies `.git/modules` of the main checkout to `modules` in the git folder of the worktree, copy-on-write where the file system can. Only after that copy succeeds, it deletes the broken `.git` files. `git submodule update --init --recursive` then finds the git folder of each submodule, writes a correct `.git` file, and checks out the recorded commit. When the copy fails, `create` keeps the `.git` files, adds the warning `submodule repair failed: <error>`, and still runs `git submodule update`. `git submodule update` does not clone into a folder that has files. To get an empty folder, `create` must delete the files that the clone mode gives. `git submodule absorbgitdirs` needs a git folder that works. A copy of the git folders needs no fetch, and the files of the clone, also the ignored build output, stay. In plain git mode, no `.git` file is broken, so this step changes nothing.

Before the last recursive update, `create` initializes each top-level submodule from the main checkout when the target has no `.git` and the local objects contain the recorded commit. A submodule with `update=none` stays uninitialized, with no clone or repack. Submodule git folders copied by omp use the normal recursive update, preserving their custom `origin` and copy-on-write objects without repacking them. The main checkout's objects and `objects/info/alternates` stay unchanged.

For a non-shallow source, local initialization overrides the URL only for that command and uses `--reference`. Only an actual clone with its own `.git` and `objects/info/alternates` copies the referenced objects into its object store and removes that reference. For a shallow source, it clones through a local `file://` URL with `--depth 1` and no reference or `objects/info/alternates`, fetching the recorded commit directly from that local source if it is not in the cloned tip. Only an actual clone gets its `origin` restored to the original URL. This applies in plain git mode and a rebuilt relocation too.

A missing local commit skips reuse without a warning. A failed local clone adds `local submodule reuse failed for <path>: <error>` before the last `git submodule update --init --recursive`, which can fetch from the original remote. A failure to copy the referenced objects or remove their reference adds `local submodule reuse failed for <path>: <error>; reference to main checkout objects remains`. That submodule still depends on the main checkout's object store. A `submodule repair failed:` warning stays first. A `submodule update failed:` warning follows if the recursive update fails.

### Worktree rows

The window half knows each repository from the `cwd` of a pane. With `tern.command`, it registers one Tern command in the `Worktrees` group for each branch and each open pull request of that repository. A row runs `tern-wt create`, as the branch picker does. Its `available` hook only reads tables: the row shows when the `cwd` of the active pane belongs to its repository. A branch that goes away keeps its command, and `available` hides it. Tern ranks the rows, and the plugin sets only their titles.

CLI directory operands and `--repo` accept `~` and `~/` paths. `resolve` keeps its input directory as the `dir` lookup key. The window compares home-relative pane directories with absolute worktree paths. It reads the saved index and hotkeys on the next tick, coalesces lifecycle refreshes by pane, and registers worktree rows in batches of eight. The status formatter reads memory only and finds an index entry through the directory's parents.

Two types of refresh keep the rows current:

- A local refresh runs `tern-wt branches --offline`. It keeps the pull request rows of the last network refresh.
- A network refresh runs `tern-wt branches`, which fetches `origin` and lists the open pull requests. A trigger gets a network refresh, not a local one, when the last network refresh of that repository is older than `git.auto_fetch_minutes`. A press of the hotkey counts as a network refresh. The window half reads that Tern setting at each trigger. With 0, no trigger starts a network refresh. When the pull request list fails, the rows keep the earlier pull request rows.

The rows and the branch picker share one `branches` answer for each repository root, the branch picker cache. Each answer registers the rows, also the answer of a press of the hotkey. Thus the pull request rows also update after each open of the branch picker, also with `git.auto_fetch_minutes` 0.

These events start a refresh:

- The start of the window, for each repository open in a session.
- Focus on a pane.
- A change of the `cwd` of the active pane.
- The `command_finished` event, when a shell command in a pane ends.
- A create or remove that succeeds, from the plugin or from the Carly exports. It refreshes only the repository of its worktree.

One `branches` for each repository runs at a time, for the rows and the branch picker together. A trigger during a run queues one more run. When a run gives no answer in 120 s, the timeout of each CLI call, the next trigger starts a new run.

### Native pickers and prompts

Each picker, prompt and confirmation of the plugin is a native dialog of Tern: `cx:pick` for a list, and `cx:prompt` for a line of text. The two open over the pane with the focus.

In the 0.1.0 release (tag `0.1.0`), the plugin showed its own dialog in a floating block. Tern gives the plugin an incorrect id for a pane with an id generation above `0xfff`: for a pane of generation `0x106d`, the plugin API sees `0x6d`. With that id, the float of the custom dialog failed, and the dialog split the pane. The incorrect id is a bug in Tern. `cx:pick` and `cx:prompt` work from such a pane. Tern 0.7.1 added them, and the minimum Tern for the plugin is 0.8.0.

A native dialog gives its answer through its `Awaitable`. The `:next` callback gets the answer, an error text and a new `cx`. In `window.luau`, `choose` wraps `cx:pick` and `prompt_text` wraps `cx:prompt`. When their callback gets a nil `cx`, it returns immediately, as the callback of `cli` does. When their callback gets an error, it shows the `Picker failed` or `Prompt failed` toast with the error, then gives the error to the next step.

Escape gives nil. Enter on an empty prompt gives `""`, and the plugin reads it as Escape. Tern keeps the state of an open dialog, so the plugin keeps no record of it and installs no CSS.

`cx:pick` filters on the label of each item only, not on its dim text (`detail`). Thus a pull request item of the branch picker has its branch in its label: `#<n> <title> · <branch>`. A query with part of the branch name then finds the item. The `worktree` text of a branch with a worktree is dim text, so a query for `worktree` does not find that branch.

`New branch…` opens a prompt for the name. `cx:prompt` checks nothing while the user types, so the CLI checks the name on Enter. When `create` refuses the name with `bad_args`, a toast tells why, and the prompt opens again with the typed name.

`From issue…` in the branch picker and `New worktree from issue` in the palette (`plugin.tern-worktrees.from-issue`) open an issue prompt. The clipboard is read with `pbpaste` through `tern.process.run`, and pre-fills that prompt only when it holds an issue URL. The picker filter cannot intercept pasted URLs, so the issue entry point is a prompt. `New branch…` also detects an issue URL on Enter and uses the same flow. The plugin first calls `create --issue --suggest`, then opens a second prompt with the derived branch name before creating the worktree. A pull request URL uses the pull request flow.

For a different repository, the plugin uses the open repository session with a matching origin, otherwise offers `Clone <owner>/<repo>` through the clone flow. The CLI uses a matching `--repo` checkout or `<cloneRoot>/<owner>/<repo>` and does not clone silently. Its `not_cloned` error carries the clone `path` and the name with owner in `repo`.

The native picker has no keys of its own for an item. Thus Tear down has no `⌫` key and Force delete has no `⌘⌫` key: the user selects the item and presses Enter. In the pickers that open when a worktree tab closes, Keep worktree is the first item, so Enter keeps the worktree. The custom dialog of a closed tab opened without the focus, but the native picker gets the focus. Thus a key that the user types for a pane goes to the picker, and a typed letter can hide Keep worktree.

### Issue branches

`create --issue <url>` reads the issue number, title, labels, type and state from GitHub. Short references (`#n` or `n`) need `--repo`. `--suggest` returns `branch`, `issue`, `repo` and `warnings` without fetching or writing. `--branch` overrides the derived name. Creation starts from `origin/<default>` and reuses a local or origin branch that matches `^(fix|feat)/<n>(?:-|$)` with its worktree. This also applies to a name with no slug. Closed issues add a warning. A `/pull/<n>` URL uses the PR flow directly and returns no issue metadata. Use it without `--suggest`.

The name is `<prefix>/<number>-<slug>`. `Bug` issue types and labels in `issueBranch.fixLabels` select `fix`. Other issues select `feat`. Label matches ignore uppercase and lowercase letters. The slug removes a leading tag and issue-number references, normalizes accents with NFKD, changes letters to lowercase, drops quotes, maps separators to `-`, and drops French and English stop words. It keeps five words at most and caps the slug at 40 characters on a word boundary. An empty slug gives `<prefix>/<number>`. Unrelated collisions add `-2`, `-3` and so on. The folder name still replaces `/` with `-`.

The result adds `issue: {number, url, title}` and git records `branch.<branch>.ternIssue` with the issue URL. This is a local association, not a GitHub write. The options file defaults `issueBranch.fixLabels` to `["bug", "fix", "regression", "hotfix"]` and `issueBranch.linkOnGitHub` to `false`. Only `linkOnGitHub: true` opts into `gh issue develop <n> --repo <owner>/<repo> --name <branch>`, which creates a remote branch linked in the issue's Development panel. It creates a branch, not a link for a branch from an earlier push. GitHub failures, for example conflicting branches, give `gh_failed`.

Agents use `create --issue <url>` when the work has an issue. This also applies to the Carly `create` export's `issue` argument. Branch-only creation is for work without an issue. The PR body closes the issue with `Closes <owner>/<repo>#<n>`, or `Closes #<n>` in the same repository.

### Pickers and sessions

When the hotkey runs, the window half sends the working directory of each pane to `tern-wt resolve`, which gives the repository root of each one. The branch picker opens for the repository of the pane with the focus. When the pane has no working directory, use the matching `AgentBlock.cwd` from `cx.agents:list()`. Without an agent directory, use the first known working directory in the same tab. Resolve an agent directory too when the pane list does not include it. When that directory is in no repository, use the first repository in pane order of the current session's tabs. The issue palette command uses the same rule, and worktree rows show for the repository of the pane with the focus. When the session has no repository, the repo picker opens. When `resolve` fails, the picker still opens. When the root of a repository is unknown, that repository matches no session.

A new worktree tab opens in the repository session, or in a new session when the repository has none. The window half looks at all the panes in the tabs of each session, not only the first pane. It selects the repository session in this order:

1. A session with a pane in the main checkout of the repository: the repository root or a folder in it. A folder of a linked worktree in the index does not count, also when that worktree is in the folder of the main checkout.
2. A session with the name of the repository, which is the name of the folder of the repository root.
3. A session with a pane in the repository, for example in a linked worktree.

When two sessions have the same position in this order, the oldest session (the lowest session id) gets the tab, also when the other session is the current session. Thus, when the first tab of a session is in a linked worktree of the repository and a different session has the main checkout, the different session gets the tab. The window half does not change the other session. After a reload of the plugin, a repository can get a second session: see the parked panes below.

When `create` answers, the window half runs `resolve` again before it opens the tab. This applies to each create: from the branch picker, a worktree row, Relocate, New branch and the Carly `create` export. Thus a repository session that opened after the window started gets the tab, and the window half makes no second session for its repository.

When the user presses the hotkey again before a picker opens, the newest press wins: the `resolve` and `branches` calls of the older presses end with no picker, so one picker opens, and no picker opens after the user closes it.

### The branch picker cache

`tern-wt branches` fetches `origin`, lists the open pull requests and asks GitHub for the default branch. On one real repository it ran for 9.6 s, against 0.1 s for `branches --offline` and 0.05 s for `resolve`. A branch picker that waits for it opens 9.6 s after the hotkey. Thus the window half keeps the last `branches` answer of each repository root, the branch picker cache. The worktree rows use the same answer. The first open of a branch picker in a window waits for an online `branches` answer and keeps it. An answer of `branches --offline` from the worktree rows does not open the picker, because it has no pull requests. When the cache has an online answer, also one from a background trigger of the rows, each open shows it at once, and runs `branches` again in the background, with the fetch and the GitHub calls, at each open. Its answer is in the next open. A picker that is open cannot change: Tern 0.8.0 fixes the items of `cx:pick` when it opens.

Thus toasts tell the user what the picker waits for, as `Loading GitHub repos…` does for the GitHub repo browser. The first open shows `Loading branches…` while it waits. Tern 0.8.0 gives a plugin no call that closes a toast, and a toast with no text still shows as a toast with only its icon. Each toast goes away after some seconds, and a new toast replaces the toast that shows. Thus, when the first answer comes, the toast `Branches loaded` replaces `Loading branches…`. A subsequent open that starts the background `branches` shows `Refreshing branches…`. When that run ends, one more toast compares the items that the picker shows for the cached and the new answer: their ids, labels, dim text and groups. When the items are different, the toast is `Branches refreshed: reopen to see changes`, else `Branches refreshed: no changes`. A failed run shows the error toast `Branch refresh failed: <cause>`. Each toast has its text in the title, because Tern cuts off the narrow second line of a toast.

Each repository root has at most one `branches` at a time, for the cache and the worktree rows together, the first one included. A request during a run runs one more after it, so an answer that started before a change does not stay in the cache. That second run is online when one of the requests during the run is online. A press of the hotkey while the first `branches` runs starts no second one: the answer opens the picker of the latest press. A first press while an online background run of the rows runs joins that run: `Loading branches…` shows at once, and the answer of that run opens the picker with `Branches loaded`. A press during a background run starts no run and shows no toast, and the toast at the end of that run shows one time. When that run is an offline refresh, the online run after it shows the two toasts. A failed background run keeps the cache. A failed first open shows its error, and the next open waits for `branches` again. When the pull request list fails, `branches` still succeeds, with no pull requests, `prsFailed: true` and a `pr list failed:` warning. The cache reads `prsFailed`, not the warning, and then keeps its pull requests for the picker and the worktree rows. The toast compares the items after that.

Tern can give the callback of a `tern.process.run` no `cx`, and `cli` then drops the answer. A run with no answer after 120 s, the timeout of each CLI call, then gets no answer at all. Without a bound, a first run with no answer makes each subsequent press open no picker, and a background run with no answer stops each refresh of the cache and of the worktree rows, until the plugin reloads. Thus a press or a trigger after that time starts a new run, and the window half ignores a late answer of the expired run. The worktree index has the same bound for `list --all`.

After a create or a teardown, the cache of the repository of its worktree refreshes as a background trigger of the worktree rows: with `branches --offline`, or with `branches` when `git.auto_fetch_minutes` is due. For a teardown, `remove` gives that repository in `repo`. These refreshes show no toasts, because the user did not press the hotkey for them. Local refs are sufficient for the `worktree` text. `--offline` gives no pull requests, so the cache keeps the pull requests and the default branch of its last online answer. A pull request that opened after that answer shows only after the next online `branches`. Until the refresh answers, the picker can show a branch with no `worktree` text that has a worktree at this time, or the reverse. A selection in a picker from the cache still works, because `create` reads the branch again: it opens the current worktree of the branch, or makes one. A branch that is gone since gets the error of `create`.

The cache is in the memory of the window, not in `tern.kv`. A reload of the plugin or a new window waits for `branches` one time. A cache in `tern.kv` can save that one wait, but each window writes the same key, so each read must check the shape and merge with the other windows, as the worktree index does. Also, the answer of a window that closed days before then shows at once.

### Delivery finish

The omp extension registers the `worktree_finish` tool and checks delivery readiness at the end of the session's work. It uses the built-in `ask` result for consent. A worker assigned by orchestration returns evidence to its coordinator. Only that coordinator offers teardown after the run completes. An explicitly scheduled continuation postpones the offer.

The CLI saves each plan in `<plugin-data>/finish/<id>/state.json`, with a private directory and file. It stores canonical worktree paths, branch and commit IDs, merged PR evidence, the caller's process identity, exclusions and execution results. Saved state uses version `2`. Version `1` and other state that is not compatible are rejected without conversion or teardown. A new plan needs consent to its own preview. This local state and `worker.log` stay available for inspection after the caller's tab closes. Acknowledging the notification marks the result as shown. It does not erase the plan or omp history.

Approval fixes the selected canonical paths for each offered alternative. The CLI compares the explicit approved set with the saved plan before it starts a worker. A missing, duplicate, aliased or unexpected path stops arm without teardown. The detached executor runs in a different directory and waits a maximum of 30 seconds for a selected caller to exit. It preserves the targets if it cannot prove that exit. Before each teardown, it again examines path identity, registration, branch, HEAD, merge evidence, work to lose and live activity. It calls removal without force and follows the local branch teardown policy. It does not add candidates after approval or remove remote branches.

A plan for the current worktree of the caller ignores the pinned caller and its background descendants. The CLI proves each descendant through its parent links in one process sample, until a process with the pinned caller identity. A missing link, a cycle or a chain to PID 1 does not prove descent, so that process keeps the worktree. A busy foreground command in the terminal of the caller also keeps it. Other selected worktrees get no exemption. The check at execution does not ignore the caller or its descendants, so a descendant that runs after the caller exits keeps the worktree with `active_process`.

The window's finish result action reads the durable result without using the caller's pane. Its title reports the counts of removed worktrees, kept worktrees and errors. Each `keep` and `errors` entry has `path`, a stable public `code` and optional `detail`. The window maps the code to a readable English label, adds external exception detail when available, then acknowledges the result. Automation matches the code, not the label or detail. The mapping adds no Git or path policy to the window. See the [finish cause table](../skills/tern-worktrees/SKILL.md#finish-causes) for code meanings. When the display does not show the full result, it points to `tern-wt finish status <id>`. A plugin reload can still find an unacknowledged completed result. Manual tab closure keeps its interception and picker.

#### Delivery finish limits

In connected RPC mode, `ctx.shutdown()` does not exit omp while standard input stays open. After 30 seconds without proof of exit, the backend keeps the targets. Autonomous exit is proven for the TUI, not connected RPC mode.

CI proof keeps `ready` false when workflow filters use unsupported glob syntax: `?`, `+`, `[]` or backslash escapes. Truncated API lists or diffs also prevent proof. A `workflow_run` run must match the merge commit SHA, configured event and branch. An earlier failed run at the same SHA also keeps `ready` false.

A Watchdog receipt proves the CI of a merge without the workflow check above. The receipt is the `prs` entry of `~/.local/state/factory-watchdog/last.json` (`$TERN_WT_WATCHDOG_DIR` sets a different directory). It counts only when the directory belongs to the current user, is not a symbolic link (also when the path ends in `/`), and group and others cannot write it, when the file is a regular file of the current user that group and others cannot write, not a symbolic link, changed in the last 10 minutes, with `version` `1`, and when the entry is the merged PR with the same number, head and merge commit, with the verdict `adopted`. A `promoted_checks_red` or `child_run_*` finding on that PR cancels it, and such a finding without a PR cancels each receipt of the file. The Watchdog reads receipts only for PRs merged in the last 24 hours, so an older merge has none. The receipt does not prove the deploy, because the Watchdog reports a failed deploy 10 minutes after it ends. Thus, with a receipt, the CLI still reads the runs of the merge commit. A run that failed, stopped at its time limit or still runs keeps `ready` false, and a canceled or missing run does not. Without a receipt, the workflow check above gives the result.

This deploy guard does not work on a repository with a merge train. There, GitHub attaches the runs, the deploy included, to the pushed commit at the tip of the batch, not to the merge commit of each PR. The CLI then reads no run and accepts the receipt. On 2026-11-30, 7 of the 18 receipts with the verdict `adopted` in `last.json` had no run on their merge commit. The fix waits on flosrn/tern-watchdog#48: the Watchdog is to write, in the `prs` entry, the commit that it judged the CI on, so that the CLI can read the runs of that commit too.

An automatic check that cannot offer consent is consumed for that delivery episode, also after restart. The session can finish its report without the same continuation loop. An explicit `worktree_finish` call with `action: ready` examines readiness again. It does not grant consent.

Report these limits as missing proof. Do not claim that no workflow applies. Keep the worktrees when proof is unavailable.

### Moving a session into a worktree

Tern shows the working directory of each block, and its views of changed files follow it. An agent that starts in the main checkout and makes a worktree keeps the main checkout as its directory, so the changes of the worktree do not show in its tab. omp has `/move <path>`, which changes the directory of the process, and Tern follows a process that changes its directory. But omp runs a slash command only from the composer, and refuses `/move` during a turn. The extension API has no call that moves a session.

Thus the session moves through a fork, and the CLI asks for it. `create --enter` and `enter <worktree>` run in a shell command of the agent, where omp sets `PI_SESSION_ID`. They record the worktree in `<plugin-data>/enter/<session id>.json`. The CLI cannot stop the omp process that runs it, so the bundled extension does the remaining steps. After each tool result, it tests for the request file of its session, then tells the agent to end the turn and blocks each other tool call of the turn. At `session_stop`, it runs `tern-wt enter --session <id> --fork <session file>`. That command removes the request and opens a block adjacent to the tab of the worktree with `omp --fork <session file>` in the worktree. omp creates the fork in the directory where it starts, so the fork belongs to the worktree. It keeps the full conversation and the prompt cache key of its parent, and a first message tells it to continue the task. The extension then calls `ctx.shutdown()`. The fork starts at the end of the turn, not in the shell command, so its copy of the transcript ends with that result and the last message, with no unfinished tool call.

A file, not the output of the shell command, carries the request. The extension does not parse the shell command text or its output, so a pipe or a different shell form makes no difference. The extension of a subagent ignores a request: only the main session gets `session_stop`.

`tern split` runs a command with one item as shell text, and quotes each item of a command with two or more items. The command of the fork starts with `env`, so it always has two or more items and needs no quoting of its own. `--json` goes before `--`, because after it, it is an item of the command. A Tern block does not get the environment of the caller, so `env` passes the omp profile variables. omp comes from `PATH`, as the agent command of Tern does.

omp has `/wt`, which moves a session into a new worktree. That worktree is omp-owned, with no issue branch, base port, setup or tab, and `/wt` also cleans the main checkout. `enter` works with each linked worktree, the tern-managed ones included.

### Close interception

Each tab with a pane in a managed worktree is a worktree tab. The window half keeps a map from each tab to its managed worktrees. It updates the map when a tab or pane opens, when a working directory changes, and after each `list --all` answer. A pane is in a managed worktree when the worktree index has an entry with the owner `tern` for its working directory: the longest path in the index that holds that directory. The owner comes from the CLI. `list --all` gives the `owner` of each worktree, and `create` gives the `owner` of the worktree that it opens. The window half reads no `.git` file and has no path test of its own. Thus a pane in an omp-owned worktree, for example `<root>/12-abc1234/src` or a task sandbox at `<root>/t<hash>/m`, is not in a managed worktree. An omp-owned worktree that `create` opens is not in the map, so closing its tab opens no picker. An entry with no owner, for example from an earlier version of the plugin, is not managed until the next `list --all` answer. The picker opens only when the folder of the worktree is on disk, so an entry of a worktree that a different tool deleted opens no picker.

A tab that the plugin did not open, for example a tab from `tern-wt create` in a shell, can be in a worktree that the index does not have. When a tab or pane opens, or a working directory changes, in a folder of the worktree root that the index does not have, the window half requests a `list --all`. The answer makes the tab a worktree tab. The update of the map after a `list --all` answer requests no `list --all`. Else a pane in `<root>/<repo>`, which is not a worktree, can start a new `list --all` each 2 s.

From each `tern-wt list --all` answer, the window half reads the root from the `root` field, removes a trailing `/`, and keeps the last root in `tern.kv`. At load it cannot wait for the CLI, so it starts from the kept root. Without a kept root, it has no root until the first answer. The root is a rule of the CLI, so `TERN_WT_HOME` and `~/.tern-wt/worktrees` do not occur in the window half. Without a root, a path in the worktree root shows in full, not as `…/worktrees/<path>`, and a change of working directory requests no `list --all`. When `list` fails, for example with `omp_failed`, the window half keeps the root that it has.

Two paths catch the close of a worktree tab:

- The `close_tab` and `close_pane` overrides catch the close keys before the tab closes. `close_pane` catches only the last pane of a tab. The picker reads `Closing worktree tab · <path>` and lists Keep worktree, then Tear down. The tab closes after Keep worktree, or after the teardown succeeds. Escape cancels: the tab and the worktree stay. When the picker gives an error, the window half counts it as Keep worktree, so the tab can always close.
- The `tab_closed` event catches the other closes in the window, for example the tab bar or the tab menu. At that time the tab is closed, so the picker reads `Worktree tab closed · <path>`, with the same two items. Escape keeps the worktree.

When a close starts its first picker, the window half runs `tern-wt config` before that picker opens. The Tear down item shows the teardown policy of the answer as its detail, for example `removes worktree, deletes branch if merged`. The window half runs `config` for each close and keeps no copy of the policy, because an earlier copy can show a kept branch when the policy deletes the branch. When `config` fails, Tear down has no detail line, and a teardown then fails with `config_invalid`.

A tab with panes in two or more worktrees gets one picker for each worktree, one after the other.

`tern close <block>` on the only pane of a worktree tab closes the tab, and the window half shows no picker (seen on Tern 0.8.0, with a second tab open). A close of the tab in the window that does not go through the close keys, for example `tern ctl tab close`, opens the `Worktree tab closed` picker. After `tern close`, the worktree stays on disk until `tern-wt remove` tears it down.

A tab that shares its worktree with a different open tab closes with no picker. `tern-wt remove` removes the worktree before it closes the tabs, so an agent teardown shows no picker.

The CLI checks for busy blocks before removal, while the plugin's picker controls its own tab close. Read the [remove contract](https://github.com/riicodespretty/tern-worktrees/blob/main/skills/tern-worktrees/SKILL.md#remove) for `busy_tabs`, the idle-process rule, override flags, inspection failures and the limits of the snapshot check. The [Carly remove arguments](https://github.com/riicodespretty/tern-worktrees#remove-a-worktree-safely) expose the same overrides to agents.

The plugin's teardown picker calls `remove --keep-tab`, then closes the tab after success. This path does not examine running processes and is not protected by `busy_tabs`. The picker shown after a tab closes cannot protect the processes of that tab.

Tern can park a pane: the pane goes out of its tab, and its program goes on in the deck of the session. A parked pane has no tab. A parked pane in a worktree counts as a pane of a different tab. Thus, a park that closes the last tab of a worktree opens no picker.

A worktree can have one or more parked panes and no pane in a tab. When the user opens a worktree of this type, the window half calls `unpark` on the first parked pane. The window half puts that pane in a tab of the session of the repository, with the name of the branch:

- When that session has a tab, the window half switches to the session and moves the pane to a new tab.
- When that session has no tab, because all of its panes are parked, the window half switches to the session, opens a tab, deals the pane into it and closes the shell of that tab.
- When no session of the repository is open, the window half first makes that session, deals the pane into its first tab and closes the shell that the new session started.

The window half finds the session of a repository from the folders of the panes in its tabs. A parked pane has no session in the pane list of Tern, so the window half keeps the repository of a session when all of its panes become parked. It loses that record when it loads again, for example after `tern plugin reload`. When it then opens the worktree, and all the panes of the session of the repository are parked, it makes a second session for the repository. When a move fails, the window half parks the pane again and opens a new tab.

When a teardown fails, an error toast gives the cause in its title, `Teardown failed: <cause>`, with no second line. The title wraps, so a long cause stays readable. For a worktree with work to lose, the cause lists at most 10 files. The hard-to-rebuild files get the first positions in the 10, and the changes fill the positions that are left. The cause gives the changes first, then the hard-to-rebuild files, then `and <n> more` for the files that it does not show. In the message of a different error, the folder name replaces the path of the worktree: a full path in the worktree root is so long that the error after it does not fit in the toast or the picker.

A picker then lists Retry, then Force delete. Its placeholder is the title of the toast, `Teardown failed: <cause>`, so the user sees the cause while they select, also after the toast goes. The placeholder does not name the worktree: the tab and the picker before it name the worktree, and a short cause fits in the placeholder in full. Escape keeps the worktree, and after the close keys it also keeps the tab. Tear down and Force delete are the two steps of a removal: Tear down stops when the worktree has work to lose, and only Force delete discards that work. Tear down, Retry and Force delete each show a `Deleting worktree <branch>…` toast while `remove` runs, because a teardown can run for seconds and the tab stays open until it ends.

### The worktree index

The worktree index lists each worktree in the worktree root, managed and omp-owned, by its path. Each entry gives the main checkout, the branch, the number of changed files and the owner of its worktree. It comes from `tern-wt list --all`: `--all` adds the omp-owned worktrees, and each worktree in the output has its `owner` and its number of `changed` files. The window half keeps the index in `tern.kv`, with the key `worktreeIndex`. The host half and each window read that key. After each `list --all` answer, the window half also updates its map of worktree tabs from the index.

When git cannot count the changes of one worktree, for example because a submodule has a broken `.git` file, `list` still gives that worktree. Its count does not include the submodules, or is 0 when that count also fails, and `warnings` names the worktree with the git error. Thus one broken worktree does not stop the update of the index. The window half reads only `root` and `worktrees`.

Three writes change the index:

- A `list --all` result replaces the whole index. A `list --all` runs when the window starts. A refresh also runs it when the `cwd` of a pane moves to a folder in the worktree root that the index does not have, and when a tab or pane opens in such a folder. A refresh also runs it when a pane in an indexed worktree gets focus or ends a shell command. At most one `list --all` runs at a time, and a refresh starts at most one in each 2 s. A refresh request in that gap waits, and a timer runs it one time at the end of the gap. When a `list --all` gives no answer in 120 s, the timeout of each CLI call, the next refresh starts a new one, and the window half drops the late answer of the first one. The new index keeps the value of this window for each entry that this window set or deleted at or after the start of that `list --all`.
- When `create` answers, the window half sets the entry of the worktree, with the `owner` from the `create` answer, before it opens the tab, so the first shell of the tab gets the worktree variables. An answer with the owner `main` sets no entry: the main checkout is not in the worktree root, and its shells must not get the worktree variables or the worktree segment. Thus the tab of the main checkout is not a worktree tab, and its close opens no teardown picker.
- A teardown that succeeds deletes the entry, also from the Carly `remove` export.

Each window writes the same key. Thus `set_entry` reads `tern.kv` again and changes only its one entry, so a window keeps the entries of the other windows.

### The spawn filter

`host.luau` holds one handler, the `spawn` filter. Tern runs it before a shell pane starts and waits 50 ms for it, so the filter runs no process and calls no CLI.

It reads the worktree index from `tern.kv`, expands a leading `~` in the `cwd` of the shell, and selects the longest path in the index that holds that `cwd`. It then gives the shell `TERN_WT_PATH`, `TERN_WT_MAIN` and `TERN_WT_BRANCH`. A worktree with a detached `HEAD` gets no `TERN_WT_BRANCH`. When `tern.kv` has no index, when no path matches, or when the filter raises an error, it returns nil, and the shell starts with no change. Tern gives the filter `spec.args` and `spec.env` as read-only tables, which `table.clone` refuses, so the filter copies them field by field.

The spawn filter does not set `TERN_WT_PORT`. The setup line of a new worktree activates it through `eval "$(tern-wt env . --shell)"`. Run that command in your shell to activate the worktree base port. `prepare` and `heavy` also supply it for linked branch worktrees.

A linked branch worktree reuses its saved `branch.<branch>.ternWtPort` unless a different live branch worktree of the same repository uses it. A collision increases the port by 2, wrapping from 5998 to 4000. Before assigning a port to a new worktree, `create` reserves and saves the derived ports of the other live worktrees that have no saved value. Thus a new branch that sorts first alphabetically cannot use an older worktree's derived port. `list` and `env` derive missing ports without writing git settings.

Run `create` commands for the same repository sequentially. Port allocation has no lock, so concurrent creates can select the same port.

### The worktree segment

`tern.chrome.status` gives the worktree segment of the pane with the focus: the branch, plus ` · <n>` when the worktree has `n` changed files. A worktree with a detached `HEAD` shows `detached`. The tone applies to the full segment: muted when the worktree has no changed files, and the warning tone when it has one or more. The formatter reads only the worktree index. Tern disables a formatter that runs for more than 4 ms, and a formatter cannot call `tern.chrome.refresh`. Tern keeps the segments that a formatter gave, so after an index write that changes a segment, the window half calls `tern.chrome.refresh` one time. A change to a segment is a new or a removed worktree, or a different branch or number of changed files. A click on the segment runs the `New worktree tab` command, as the hotkey does: it opens the branch picker of the repository of the pane with the focus, else the session's first repository, else the repo picker.

### Setup commands

The options file lists the setup commands in the `setup` key, by the name with owner of a repository. `create` reads them only for a new worktree, with the status `created`, and only when the URL of `origin` names a GitHub repository. It joins the commands into one line with `&&` between them. The output gives that line in `setup.line`. Two paths type the line into the shell of the new worktree tab:

- When `create` opens the tab, it waits a maximum of 30 s for the shell to write nothing for 1 s, with `tern wait <block> --until idle=1000`, then types the line with `tern run`. `setup.typed` is true when `create` typed the line. A shell stops writing once its prompt shows. `create` does not wait for `--until prompt`, which reads the prompt marks of the shell integration: with the native prompt and a theme that sets the prompt, for example `starship`, the window shows the prompt but that wait does not stop. Seen on Tern 0.9.16. When the quiet comes before the prompt, the shell keeps the typed line and runs it at the prompt.
- The plugin runs `create --no-tab` and opens the tab itself. `type_setup` then reads `at_prompt` of the new shell pane each 200 ms, for a maximum of 30 s, and types the line with `cx:run`. The Carly `create` export replies only after the plugin types the line or gives up, so `setup.typed` and the warnings tell the agent the result.

When the tab was open before, when no tab opens, when the tab holds no new shell (the plugin moved a parked pane of the worktree into it), or when the shell is not ready in 30 s, the line does not run. A warning of `create` or a toast of the plugin tells why: `setup not run: the shell was not ready in 30 s` for the last case, in the two paths. The commands run in the shell of the tab, where the user sees them and can stop them.

The `Created worktree` or `Reused worktree` toast shows when the tab opens, before the plugin types the setup line. When the setup line cannot run, a `Setup not run: …` toast then replaces it and stays.

## Development

The gates are `vp check`, `vp run check:luau`, `vp run test:luau`, `vp run lint:prose` and `vp test --coverage`, with coverage at 100%. `vp run smoke` tests the CLI against a Tern session daemon of its own, with its own config folder and socket, so it does not touch the Tern that you use.

Mutation testing is optional. Hooks and CI do not run it. Use `vp run test.mutation -- --mutate <files>` for a targeted check with incremental results. The command isolates `HOME`, the Tern config folder and the Tern daemon socket. Read the score and surviving mutants in `reports/mutation/mutation.html`.

The smoke test gives its clone a GitHub URL for `origin`, so the options file gives the clone setup commands. `GIT_ALLOW_PROTOCOL` makes the fetch of that URL fail at once, and `create` then uses the `origin/feature/x` of the clone. Before `remove`, the smoke test sets `origin` back to the bare repository, so `remove` runs no `gh`.

`vp run test:luau` runs the Luau tests in `test/luau/` with [lune](https://github.com/lune-org/lune). The tests load `window.luau` and `host.luau` without changes, with the fake `tern` in `test/luau/stub.luau`. Thus, Tern is not necessary for these tests. `vp run check:luau` also checks the types of these tests. Lune is necessary for the types of the `@lune/*` modules.

The plugin and the CLI meet at the fixtures in `test/fixtures/contract/`. `argv.json` holds the arguments of each call that the plugin makes. Each other `<name>.json` file is the answer of one real CLI call: a TS test makes it through `main`, and the Luau tests give it to the plugin. The Luau tests compare the arguments that the plugin sends with `argv.json`, and `test/cli.test.ts` runs each list of arguments through `main` and fails on `bad_args`. Thus, when only one side changes the name of a flag, a test fails.

The fake `tern` copies these behaviors of Tern, which no test on a live Tern examined: `layout:focus` does not switch the session. `layout:unpark` puts a parked pane only into a tab of the current session. `layout:move_to_new_tab` refuses a parked pane. `sessions:switch` gives the focus to the first pane of the first tab of the new session when the pane with the focus is not in that session. The `close_tab` command gives the focus to the first pane of the first tab of the current session. `close_tab` runs `tab_closed` before it returns. When a plugin runs the `close_tab` command, Tern does not run the `close_tab` override again.

The fake `tern.kv.set` stores a JSON copy of the value, as Tern does, so two windows that share `kv` do not share a table.

Homebrew has only lune 0.10.5. Install lune 0.11.0 from the `v0.11.0` release of `lune-org/lune`. Unzip the asset for your platform. Put the `lune` binary on your `PATH`.

`tern plugin types types` refreshes `types/tern.d.luau`.

Tern loads a linked plugin again when a file in its folder changes. Each load drops each pending `cx:pick` and `cx:prompt`: its callback does not run, so the step that waits on it does not start. Thus the plugin code and the Luau tests write no file into the plugin folder. `vp run test.mutation` writes `.stryker-tmp/` and `reports/` in the repository, so a Tern window that has this repository as a linked plugin loads the plugin again and again during a mutation run. For a live test during a mutation run, link a copy of the repository without `.stryker-tmp/` and `reports/`.

A git command that writes in the `.git` folder of the checkout also loads the plugin again, for example the `git fetch` of an online `branches`. A load drops the state of the window half, also the run of `branches` that a press waits for. Thus a window that links this checkout opens no branch picker for this repository: `Loading branches…` shows, then nothing. The branch pickers of other repositories still open. To work on this repository from Tern, link a copy of the checkout, or install the plugin with `tern plugin install`.

To run the plugin from a checkout, link it with `tern plugin link <checkout>`. The plugin then loads from the checkout, so `setup` points the two links at the checkout. After a subsequent `tern plugin install`, the load of the installed copy points the links back at it.

`vp run lint:prose` runs vale from `@vvago/vale`. The install script of that package downloads the vale binary from the GitHub API with no token, and shared CI runners hit the limit for calls with no token, so the install failed with HTTP 403. `patches/@vvago%2Fvale@3.24.0.patch` sends `GITHUB_TOKEN` with that download when it is set, and the setup action gives each CI job its token. A vale update needs a new patch: run `bun patch @vvago/vale`, make the same change, and run `bun patch --commit node_modules/@vvago/vale`.

The pre-commit hook runs the fast checks: `vp staged` formats and lints the staged files, then runs `vp check`, `vp run check:luau`, `vp run test:luau` and `vp run lint:prose` in sequence. A failed step stops the commit. The hook does not run the Vitest suite. Before the push, run `tern-wt heavy -- vp test --coverage` on the committed HEAD, with a clean tree. Put its test counts, coverage, run time and load in the pull request. A local `vp test` uses at most 6 workers, so that the suite shares a loaded machine. `VITEST_MAX_WORKERS` or `--maxWorkers` changes that number. CI runs all five gates and stays the gate. CI runs for pull requests and for pushes to `main`, `release/**` and `hotfix/**`. It does not run for pushes to `develop`.

### Releases

The repository uses git flow, with [git-flow-next](https://git-flow.sh/) (`brew install git-flow-next`):

| Branch              | Holds                                                                            |
| ------------------- | -------------------------------------------------------------------------------- |
| `main`              | The released code. This is the default branch, so `tern plugin install` gets it. |
| `develop`           | The next release. A pull request for a change goes into `develop`.               |
| `release/<version>` | One release, from `develop`.                                                     |
| `hotfix/<version>`  | One fix of a release, from `main`.                                               |

A release or a hotfix goes into `main` with a merge commit, and `main` then merges back into `develop`. The tag is the bare version, for example `0.1.0`, with no `v` prefix. The committed `.gitflow` file holds the settings: the branch names, the prefixes, merge commits on finish, and a push after finish. The first `git flow` command in a clone asks to copy `.gitflow` into the local configuration, and `git flow config sync` copies it again.

`main` and `develop` accept a change only through a pull request. A pull request into `develop` merges with the `squash` or `rebase` method and needs no check. A pull request into `main` merges with a merge commit, and needs a green `ci` check on a head that contains the head of `main`. A check counts for the commit it ran on, so the push of the release branch gives the checks of its pull request. The ruleset `develop` lets the `admin` and `maintain` roles bypass its rules, so that `git flow release finish` can push the merge of `main` into `develop`. The ruleset `main` has no bypass.

To make a release:

1. Start the release branch from `develop`: `git flow release start 0.2.0`.
2. Set `version` in `plugin.toml` to the new version.
3. Add the entry of the new version at the top of `CHANGELOG.md`: `## [0.2.0](https://github.com/riicodespretty/tern-worktrees/releases/tag/0.2.0 "<date>")`.
4. Commit with the subject `chore(release): 🔖 0.2.0`. Push the branch with `git push -u origin release/0.2.0`.
5. Open the pull request into `main` with `gh pr create --base main --head release/0.2.0 --fill`. When the checks are green, merge it with `gh pr merge --merge`.
6. Finish: `git checkout main && git pull`, then `git flow release finish 0.2.0 -m 0.2.0`. The merge of the pull request put the release in `main`, so the finish adds no commit to `main`. It tags the merge commit of the pull request `0.2.0`, merges `main` back into `develop`, deletes the release branch, and pushes `develop` and the tag.
7. Publish the GitHub release with the notes of the changelog entry: `gh release create 0.2.0 --verify-tag --title 0.2.0 --notes-file <notes>`.

A hotfix uses the same steps with `git flow hotfix start` and `git flow hotfix finish`. Its branch starts from `main`.

The wiki publishes from `main`, so a wiki edit comes back as a pull request into `main` from the `wiki-sync` branch. A push with the workflow token starts no workflow, so after each create or update of the pull request, `wiki-pull.yml` starts `ci.yml` on `wiki-sync` with `gh workflow run`. On `wiki-sync`, the `ci` job skips, and GitHub counts a skipped job as green, so the pull request can merge without a test run. The next finish merges it into `develop`.
