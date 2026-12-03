--!strict

local Stub = require("./stub")
local runner = require("./runner")
local test, eq = runner.test, runner.eq

local REPO = "/r/app"
local LIB = "/r/lib"
-- The `resolve` answer of the CLI for REPO and LIB.
local BOTH_RESOLVED = Stub.answer("resolve", { repo = REPO }, function(res: any)
	local lib = table.clone(res.repos[1])
	lib.dir, lib.root, lib.name = LIB, LIB, "lib"
	table.insert(res.repos, lib)
end)
-- The `branches` answer of the CLI for REPO with a worktree of x and the pull request 7.
local BRANCHES = Stub.fixture("branches", Stub.worktree_vars("x"))
local STALE = Stub.answer("branches-offline", { repo = REPO }, { branches = { "main" }, worktrees = {} })
local LIB_RESOLVED = Stub.fixture("resolve", { repo = LIB })
local LIB_BRANCHES = Stub.answer(
	"branches-offline",
	{ repo = LIB },
	{ name = "lib", branches = { "main" }, worktrees = {} }
)
local OFFLINE = Stub.answer("branches-offline", { repo = REPO }, {
	default = "dev",
	branches = { "main", "x", "y" },
	worktrees = { { branch = "y", path = "/wt/worktrees/app/y", managed = true, owner = "tern", main = false } },
})
local FAILED = '{"error":{"code":"git_failed","message":"fetch failed"}}'
-- The `branches` answer of the CLI when `gh pr list` fails, for REPO with a worktree of x.
local PR_LIST_FAILED = Stub.fixture("branches-pr-list-failed", Stub.worktree_vars("x"))
local CREATED = Stub.fixture("create-created", Stub.worktree_vars("y"))
local REMOVED = Stub.answer("remove-kept-policy", Stub.worktree_vars("x"), { branch = "x" })
local LOADING = "info Loading branches…"
local LOADED = "info Branches loaded"
local MINUTE = 60000
local BRANCHES_ARGV = Stub.argv("branches", { repo = REPO })
local OFFLINE_ARGV = Stub.argv("branches-offline", { repo = REPO })

-- The toasts of the branch picker so far, the ones with "branch" in the title, each as its level and title, joined
-- by "; ".
local function toast_lines(cx: any): string
	local lines: { string } = {}
	for _, t in cx.toasts do
		if string.find(string.lower(t.title), "branch", 1, true) then
			table.insert(lines, t.level .. " " .. t.title)
		end
	end
	return table.concat(lines, "; ")
end

-- A window with pane 1 in REPO plus `extra`, pane 1 focused, and `git.auto_fetch_minutes` set to `minutes`. Returns
-- the harness, the cx and its panes.
local function window(minutes: number, extra: { Stub.Pane }?): (Stub.Harness, any, { Stub.Pane })
	return Stub.window({
		extra = extra,
		fail = { new_tab = true },
		settings = { ["git.auto_fetch_minutes"] = minutes },
	})
end

-- The palette commands in the Worktrees group. A branch or pull request used to register one of these.
local function worktree_commands(plugin: Stub.Harness): number
	local count = 0
	for _, spec in plugin.commands do
		if spec.group == "Worktrees" then
			count += 1
		end
	end
	return count
end

-- The ids of the items in a branch picker, in order, joined by spaces.
local function item_ids(request: any): string
	local ids: { string } = {}
	for _, it in request.opts.items do
		table.insert(ids, it.id)
	end
	return table.concat(ids, " ")
end

-- A `cwd` event of pane 1 into REPO, which is a background refresh of the branch picker cache. The first one resolves
-- REPO.
local function trigger(plugin: Stub.Harness, cx: any)
	plugin.handlers.cwd({ pane = 1, path = REPO }, cx)
	plugin:answer("resolve", Stub.RESOLVED, 0, cx)
end

test("a create runs one branches for its repository", function()
	local plugin, cx = window(0)
	plugin:pick_branch(cx, "b:x", BRANCHES)
	plugin:answer_create(cx, CREATED)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "branches calls after the create")
end)

test("a teardown runs branches only for the repository in the repo of remove", function()
	local plugin, cx = window(0, { { pane = 2, tab = 2, cwd = LIB } })
	plugin.handlers.window_start(cx)
	plugin:answer("resolve", BOTH_RESOLVED, 0, cx)
	eq(
		plugin:pending_line("branches"),
		OFFLINE_ARGV .. "; " .. Stub.argv("branches-offline", { repo = LIB }),
		"branches calls"
	)
	plugin:answer("branches", STALE, 0, cx)
	local call = Stub.call()
	plugin.exports.remove("/wt/worktrees/app/x", nil, cx, call)
	plugin:answer("remove", REMOVED, 0, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "branches calls after the teardown")
end)

test("a branches answer registers no palette command for a branch or a pull request", function()
	local plugin, cx = window(0)
	plugin:press(cx)
	plugin:answer("branches", BRANCHES, 0, cx)
	eq(worktree_commands(plugin), 0, "palette commands after the answer")
	plugin:tick(0)
	eq(worktree_commands(plugin), 0, "palette commands after a deferred tick")
	eq(item_ids(cx.asked[1]), "new from-issue other pr:7 b:x b:main", "branch picker items")
end)

test("an offline answer and an answer with prsFailed true keep the cached pull requests", function()
	local plugin, cx = window(0)
	plugin:press(cx)
	plugin:answer("branches", BRANCHES, 0, cx)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "background branches")
	plugin:answer("branches", OFFLINE, 0, cx)
	plugin:press(cx)
	eq(item_ids(cx.asked[#cx.asked]), "new from-issue other pr:7 b:main b:x b:y", "picker after the offline answer")
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "branches of the press")
	plugin:answer("branches", PR_LIST_FAILED, 0, cx)
	plugin:press(cx)
	Stub.item(cx.asked[#cx.asked], "pr:7")
	eq(worktree_commands(plugin), 0, "palette commands")
end)

test("an offline answer drops a branch that left it from the branch picker cache", function()
	local plugin, cx = window(0)
	plugin:press(cx)
	plugin:answer("branches", BRANCHES, 0, cx)
	trigger(plugin, cx)
	plugin:answer("branches", STALE, 0, cx)
	plugin:press(cx)
	eq(item_ids(cx.asked[#cx.asked]), "new from-issue other pr:7 b:main", "picker after the branch left")
	eq(worktree_commands(plugin), 0, "palette commands")
end)

test("an answer for one repository keeps the branch picker cache of another repository", function()
	local plugin, cx, panes = window(0, { { pane = 2, tab = 2, cwd = LIB } })
	local libCx = Stub.cx(panes, 2, { settings = { ["git.auto_fetch_minutes"] = 0 } })
	plugin:press(cx)
	plugin:answer("branches", BRANCHES, 0, cx)
	plugin.handlers.cwd({ pane = 2, path = LIB }, libCx)
	plugin:answer("resolve", LIB_RESOLVED, 0, libCx)
	plugin:answer("branches", LIB_BRANCHES, 0, libCx)
	plugin:press(libCx, LIB_RESOLVED)
	plugin:answer("branches", LIB_BRANCHES, 0, libCx)
	eq(item_ids(libCx.asked[#libCx.asked]), "new from-issue other b:main", "lib picker")
	plugin.handlers.cwd({ pane = 1, path = REPO }, cx)
	plugin:answer("branches", STALE, 0, cx)
	plugin:press(cx)
	eq(item_ids(cx.asked[#cx.asked]), "new from-issue other pr:7 b:main", "app picker after its offline answer")
	plugin:press(libCx, LIB_RESOLVED)
	eq(item_ids(libCx.asked[#libCx.asked]), "new from-issue other b:main", "lib picker after the app answer")
	eq(worktree_commands(plugin), 0, "palette commands")
end)

test("the branch picker sends create with --branch=<name> for a branch that starts with -", function()
	local dashBranchAnswer = Stub.answer("branches-offline", { repo = REPO }, { branches = { "-x" }, worktrees = {} })
	local plugin, cx = window(0)
	plugin:pick_branch(cx, "b:-x", dashBranchAnswer)
	eq(plugin:pending_line("create"), Stub.argv("create-branch", { repo = REPO, branch = "-x" }), "create argv")
end)

test("a background trigger runs online when git.auto_fetch_minutes is due, and a press counts as online", function()
	local plugin, cx = window(5)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "first trigger")
	plugin:answer("branches", BRANCHES, 0, cx)
	plugin:tick(MINUTE)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "trigger after 1 min")
	plugin:answer("branches", BRANCHES, 0, cx)
	plugin:tick(4 * MINUTE)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "trigger after 5 min")
	plugin:answer("branches", BRANCHES, 0, cx)
	plugin:tick(5 * MINUTE)
	plugin:press(cx)
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "press after 10 min")
	plugin:answer("branches", BRANCHES, 0, cx)
	plugin:tick(MINUTE)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "trigger 1 min after the press")
end)

test("with git.auto_fetch_minutes 0 a background trigger never runs online", function()
	local plugin, cx = window(0)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "first trigger")
	plugin:answer("branches", BRANCHES, 0, cx)
	plugin:tick(60 * MINUTE)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "trigger after 60 min")
end)

test("a press during a background branches starts no second one and runs one online with toasts after it", function()
	local plugin, cx = window(0)
	trigger(plugin, cx)
	plugin:press(cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "branches calls after the press")
	eq(toast_lines(cx), "", "toasts after the press")
	plugin:answer("branches", OFFLINE, 0, cx)
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "run after the background branches")
	eq(toast_lines(cx), LOADING, "toasts after the online run starts")
	plugin:answer("branches", BRANCHES, 0, cx)
	eq(#cx.asked, 1, "pickers after the online answer")
	eq(toast_lines(cx), LOADING .. "; " .. LOADED, "toasts after the online answer")
end)

test("a first press joins a background online branches", function()
	local plugin, cx = window(5)
	trigger(plugin, cx)
	plugin:press(cx)
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "branches calls after the press")
	eq(toast_lines(cx), LOADING, "toasts after the press")
	plugin:answer("branches", BRANCHES, 0, cx)
	eq(#cx.asked, 1, "pickers after the answer")
	eq(toast_lines(cx), LOADING .. "; " .. LOADED, "toasts after the answer")
	eq(plugin:pending_line("branches"), "", "branches calls after the answer")
end)

test("a first press with only an offline answer waits for the online answer", function()
	local plugin, cx = window(0)
	trigger(plugin, cx)
	plugin:answer("branches", OFFLINE, 0, cx)
	trigger(plugin, cx)
	plugin:press(cx)
	plugin:answer("branches", OFFLINE, 0, cx)
	eq(#cx.asked, 0, "pickers after the offline answer")
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "run after the offline answer")
	eq(toast_lines(cx), LOADING, "toasts after the online run starts")
	plugin:answer("branches", BRANCHES, 0, cx)
	eq(#cx.asked, 1, "pickers after the online answer")
	Stub.item(cx.asked[1], "pr:7")
end)

test("a trigger after a branches whose callback Tern dropped for 120 s starts a new one", function()
	local plugin, cx = window(0)
	plugin:press(cx)
	plugin:answer("branches", BRANCHES, 0, cx)
	trigger(plugin, cx)
	local dropped = plugin:take("branches")[1]
	dropped:respond(BRANCHES, 0, nil)
	plugin:tick(120000)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), "", "branches calls at 120 s")
	plugin:tick(1)
	trigger(plugin, cx)
	eq(plugin:pending_line("branches"), OFFLINE_ARGV, "branches calls after 120 s")
	plugin:answer("branches", STALE, 0, cx)
	dropped:respond(BRANCHES, 0, cx)
	eq(plugin:pending_line("branches"), "", "branches calls after the late answer")
	plugin:press(cx)
	eq(item_ids(cx.asked[#cx.asked]), "new from-issue other pr:7 b:main", "picker after the late answer")
end)

test("a failed first online branches after an offline answer toasts the cause and waits again", function()
	local plugin, cx = window(0)
	trigger(plugin, cx)
	plugin:answer("branches", OFFLINE, 0, cx)
	plugin:press(cx)
	plugin:answer("branches", FAILED, 1, cx)
	eq(#cx.asked, 0, "pickers after the failure")
	eq(cx.toasts[#cx.toasts].title, "fetch failed", "toast title")
	plugin:press(cx)
	eq(#cx.asked, 0, "pickers on the next press, which waits again")
	eq(plugin:pending_line("branches"), BRANCHES_ARGV, "branches calls of the next press")
end)

runner.finish()
