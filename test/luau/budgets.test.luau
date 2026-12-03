--!strict
local Stub = require("./stub")
local runner = require("./runner")
local test, eq = runner.test, runner.eq

test("load registers commands without reading files or kv; status stays memory-only before hydration", function()
	local reads = 0
	local kv = setmetatable({}, {
		__index = function()
			reads += 1
			return nil
		end,
	})
	local plugin = Stub.load({ env = Stub.ENV, kv = kv :: any, autoTick = false })
	eq(reads, 0, "kv reads at load")
	eq(#plugin.runs, 0, "no process runs at load")
	eq(plugin:status("/r/app"), nil, "status before hydration")
	eq(reads, 0, "kv reads in status")
	plugin:tick(0)
	eq(reads, 2, "root and index hydration")
end)

test("cwd bursts defer native inspection and resolve only the latest path", function()
	local cx = Stub.cx({ { pane = 1, tab = 1, cwd = "/r/app" } }, 1)
	local plugin = Stub.load({ env = Stub.ENV, cx = cx, autoTick = false })
	plugin:tick(0)
	plugin:take("setup")
	eq(plugin:pending_line("finish"), "finish notices", "notices resume on the deferred tick")
	plugin:answer("finish", '{"pending":[],"completed":[]}', 0, cx)
	plugin.handlers.cwd({ pane = 1, path = "/r/old" }, cx)
	plugin.handlers.cwd({ pane = 1, path = "/r/latest" }, cx)
	eq(#plugin.runs, 0, "runs during cwd hook")
	plugin:tick(0)
	eq(plugin:pending_line("resolve"), "resolve /r/latest", "coalesced directory")
end)

test("a branches answer registers no palette command for a branch or a pull request", function()
	local cx = Stub.cx({ { pane = 1, tab = 1, cwd = "/r/app" } }, 1)
	local plugin = Stub.load({ env = Stub.ENV, cx = cx, autoTick = false })
	plugin:tick(0)
	plugin:press(cx)
	plugin:answer("branches", Stub.fixture("branches", Stub.worktree_vars("x")), 0, cx)
	local function worktree_commands(): number
		local count = 0
		for _, cmd in plugin.commands do
			if cmd.group == "Worktrees" then
				count += 1
			end
		end
		return count
	end
	eq(worktree_commands(), 0, "commands during the process callback")
	plugin:tick(0)
	eq(worktree_commands(), 0, "commands after a deferred tick")
end)

test("the default fixture settles only the initial empty notices scan", function()
	local cx = Stub.cx({ { pane = 1, tab = 1, cwd = "/r/app" } }, 1)
	local plugin = Stub.load({ env = Stub.ENV, cx = cx })
	plugin:tick(0)
	eq(#plugin:pending("finish"), 0, "empty notices bootstrap answered")
	plugin.commands["finish-watch"].run(cx)
	plugin:tick(0)
	eq(plugin:pending_line("finish"), "finish notices", "later notices remain under test control")
end)

runner.finish()
