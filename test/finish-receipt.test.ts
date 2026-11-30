import { execFileSync, spawn } from 'node:child_process';
import fs, { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { deliveryReady } from '../src/finish-workflows.ts';
import { api, configure, merge, proof, repo, runs, workflowRun } from './finish-workflow-fixture.ts';
import { ghLog, tempDir, useSandbox, writeWatchdogPass } from './helpers.ts';
import type { WatchdogFinding, WatchdogPass, WatchdogReceipt } from './helpers.ts';

const adopted: WatchdogReceipt = { branch: 'feature', head: proof.headRefOid, pr: proof.number, promoted: merge, reason: 'CI verte', state: 'MERGED', verdict: 'adopted' };
const finding = (type: string, ids: Partial<WatchdogFinding['ids']> = {}): WatchdogFinding => ({
  department: 'factory',
  effort: 'e',
  finding: 'x',
  ids: { pr: proof.number, repo, sha: merge, workflow: 'Deploy', ...ids },
  type,
});
const receipts = (entries: WatchdogReceipt[], extra: WatchdogPass = {}): string => writeWatchdogPass({ prs: { [repo]: entries }, ...extra });
/** The modes of a test, each after the octal form that its title shows. */
const modes = (...values: number[]): [string, number][] => values.map(mode => [`0o${mode.toString(8)}`, mode]);

/** Runs `check` while each `lstat` and `fstat` of `target` gives a different owner than the current user. */
const ownedByAnother = async (target: string, check: () => Promise<void>): Promise<void> => {
  const { dev, ino } = fs.lstatSync(target);
  const foreign = <T>(found: T): T => {
    if (found instanceof fs.Stats && found.dev === dev && found.ino === ino) {
      found.uid += 1;
    }
    return found;
  };
  const { fstatSync, lstatSync } = fs;
  const spies = [
    vi.spyOn(fs, 'lstatSync').mockImplementation((file, options) => foreign(lstatSync(file, options))),
    vi.spyOn(fs, 'fstatSync').mockImplementation((fd, options) => foreign(fstatSync(fd, options))),
  ];
  syncBuiltinESMExports();
  try {
    await check();
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
    syncBuiltinESMExports();
  }
};

let watchdog = '';
const sandbox = (): void => {
  ({ watchdogDir: watchdog } = useSandbox());
  // GitHub's own evidence refuses: the deploy queue canceled a push run on the merge commit.
  configure(['name: Build\non: push\njobs: {}']);
  runs(workflowRun(1, { conclusion: 'cancelled' }));
};

describe('Watchdog receipt and the runs of the merge commit', () => {
  beforeEach(sandbox);

  it('accepts a delivered worktree whose recent Watchdog receipt has the verdict adopted for its head and merge commit, reading only the runs of the merge commit', async () => {
    receipts([adopted]);
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
    expect(ghLog().filter(call => !call.includes(`actions/runs?head_sha=${merge}`))).toStrictEqual([]);
  });

  it.each([
    { label: 'no run at all', values: [] },
    { label: 'a successful build next to a canceled deploy', values: [workflowRun(), workflowRun(2, { conclusion: 'cancelled', event: 'workflow_run' })] },
  ])('forgives missing and canceled runs with a receipt whose verdict is adopted: $label', async ({ values }) => {
    runs(...values);
    receipts([adopted]);
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it.each([
    { conclusion: 'failure', status: 'completed' },
    { conclusion: 'timed_out', status: 'completed' },
    { conclusion: 'action_required', status: 'completed' },
    { conclusion: null, status: 'in_progress' },
    { conclusion: null, status: 'queued' },
  ])('refuses a receipt whose verdict is adopted while a run of the merge commit failed or still runs: %j', async state => {
    runs(workflowRun(), workflowRun(2, { event: 'workflow_run', ...state }));
    receipts([adopted]);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('refuses a receipt whose verdict is adopted when GitHub cannot list the runs of the merge commit', async () => {
    api(`actions/runs?head_sha=${merge}&per_page=100&page=1`, { total_count: 'many' });
    receipts([adopted]);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('still refuses a worktree without a receipt when GitHub cannot prove the workflows', async () => {
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('falls back to GitHub evidence when no receipt names the delivery', async () => {
    runs(workflowRun());
    receipts([]);
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });
});

describe('Watchdog receipt matching', () => {
  beforeEach(sandbox);

  it('matches the repository of a receipt and of its findings without regard to case', async () => {
    writeWatchdogPass({ prs: { 'Owner/Name': [adopted] } });
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
    writeWatchdogPass({ anomalies: [finding('child_run_failed', { repo: 'OWNER/name' })], prs: { 'Owner/Name': [adopted] } });
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each<Partial<WatchdogReceipt>>([
    { verdict: 'pending' },
    { verdict: 'red' },
    { verdict: 'rejected' },
    { verdict: 'unknown' },
    { verdict: null },
    { state: 'OPEN' },
    { head: 'c'.repeat(40) },
    { promoted: 'c'.repeat(40) },
    { promoted: null },
    { pr: proof.number + 1 },
  ])('does not take a receipt without the verdict adopted for this merge as proof: %j', async change => {
    receipts([{ ...adopted, ...change }]);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each(['promoted_checks_red', 'child_run_failed', 'child_run_skipped', 'child_run_unobserved', 'child_run_timed_out'])(
    'does not take a receipt whose verdict is adopted as proof when its PR has a %s finding',
    async type => {
      receipts([adopted], { anomalies: [finding(type)] });
      await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
    },
  );

  it('keeps a receipt whose verdict is adopted when its PR has only findings that are not about its CI or deploy', async () => {
    receipts([adopted], { anomalies: [finding('risky_pr_unreviewed'), finding('pr_checks_red')] });
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it('keeps a receipt whose verdict is adopted when its findings name another PR', async () => {
    receipts([adopted], { anomalies: [finding('child_run_failed', { pr: proof.number + 1 })] });
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it('does not take any receipt as proof when a CI or deploy finding names no PR', async () => {
    receipts([adopted], { anomalies: [finding('child_run_failed', { pr: null })] });
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('does not take a receipt of another repository as proof', async () => {
    writeWatchdogPass({ prs: { 'owner/other': [adopted] } });
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });
});

describe('Watchdog receipt file', () => {
  beforeEach(sandbox);

  it.each([
    { label: 'stale once the Watchdog stopped writing', offset: -11 * 60_000 },
    { label: 'dated in the future', offset: 11 * 60_000 },
  ])('does not take a receipt file $label as proof', async ({ offset }) => {
    const file = receipts([adopted]);
    const when = new Date(Date.now() + offset);
    utimesSync(file, when, when);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each(modes(0o664, 0o646))('does not take a receipt file whose mode %s lets others write it as proof', async (_octal, mode) => {
    chmodSync(receipts([adopted]), mode);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('does not follow a symbolic link to a receipt file', async () => {
    const file = receipts([adopted]);
    const target = path.join(watchdog, 'elsewhere.json');
    renameSync(file, target);
    symlinkSync(target, file);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('does not wait for a writer on a receipt file that is a FIFO', async () => {
    const file = receipts([adopted]);
    rmSync(file);
    execFileSync('/usr/bin/mkfifo', [file]);
    // A reader that waits for a writer returns only when this writer opens the FIFO, after `writerStartMs`.
    const writerStartMs = 5000;
    const writer = spawn('/bin/sh', ['-c', `sleep ${writerStartMs / 1000}; : > "$0"`, file], { stdio: 'ignore' });
    const started = performance.now();
    try {
      await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
      expect(performance.now() - started).toBeLessThan(writerStartMs);
    } finally {
      writer.kill('SIGKILL');
    }
  });

  it.each([
    '{',
    'null',
    JSON.stringify({ anomalies: [], prs: { [repo]: [adopted] }, version: 2 }),
    JSON.stringify({ anomalies: 'none', prs: { [repo]: [adopted] }, version: 1 }),
    JSON.stringify({ anomalies: [], prs: [adopted], version: 1 }),
    JSON.stringify({ anomalies: [], prs: { [repo]: adopted }, version: 1 }),
    JSON.stringify({ anomalies: [{ type: 'child_run_failed' }], prs: { [repo]: [adopted] }, version: 1 }),
  ])('does not take an unreadable receipt file as proof: %s', async text => {
    writeFileSync(receipts([]), text);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });
});

describe('Watchdog receipt owner and location', () => {
  beforeEach(sandbox);

  it('does not take a receipt file of another user as proof', async () => {
    const file = receipts([adopted]);
    await ownedByAnother(file, async () => {
      await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
    });
  });

  it('does not take a receipt in a directory of another user as proof', async () => {
    receipts([adopted]);
    await ownedByAnother(watchdog, async () => {
      await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
    });
  });

  it.each(modes(0o775, 0o757))('does not take a receipt in a directory whose mode %s lets others write it as proof', async (_octal, mode) => {
    receipts([adopted]);
    chmodSync(watchdog, mode);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each(['', '/', '/.'])('does not follow a Watchdog directory that is a symbolic link, given with the suffix "%s"', async suffix => {
    receipts([adopted]);
    const moved = `${watchdog}-real`;
    renameSync(watchdog, moved);
    symlinkSync(moved, watchdog);
    vi.stubEnv('TERN_WT_WATCHDOG_DIR', `${watchdog}${suffix}`);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each(['/', '/.'])('reads the receipt from a Watchdog directory given with the suffix "%s"', async suffix => {
    receipts([adopted]);
    vi.stubEnv('TERN_WT_WATCHDOG_DIR', `${watchdog}${suffix}`);
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it('gives no receipt for a relative Watchdog directory once the working directory is removed', async () => {
    receipts([adopted]);
    // Stryker runs Vitest in worker threads, where process.chdir is refused: stub the error of a removed working directory.
    const cwd = vi.spyOn(process, 'cwd').mockImplementation(() => {
      throw Object.assign(new Error('ENOENT: process.cwd failed'), { code: 'ENOENT', syscall: 'uv_cwd' });
    });
    vi.stubEnv('TERN_WT_WATCHDOG_DIR', 'watchdog');
    try {
      await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
    } finally {
      cwd.mockRestore();
    }
  });

  it('reads the receipt from ~/.local/state/factory-watchdog when no directory is set', async () => {
    const home = tempDir('home');
    vi.stubEnv('HOME', home);
    vi.stubEnv('TERN_WT_WATCHDOG_DIR', '');
    watchdog = path.join(home, '.local', 'state', 'factory-watchdog');
    mkdirSync(watchdog, { mode: 0o700, recursive: true });
    writeFileSync(path.join(watchdog, 'last.json'), JSON.stringify({ anomalies: [], prs: { [repo]: [adopted] }, version: 1 }), { mode: 0o600 });
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });
});
