import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { deliveryReady } from '../src/finish-workflows.ts';
import { configure, merge, proof, repo, runs, workflowRun } from './finish-workflow-fixture.ts';
import { useSandbox } from './helpers.ts';

/** A `prs` entry of the Watchdog's `last.json`. */
interface ReceiptEntry {
  branch: string;
  head: string;
  pr: number;
  promoted: string | null;
  reason: string;
  state: string;
  verdict: string | null;
}

interface Finding {
  department: string;
  effort: string;
  finding: string;
  ids: { pr: number; repo: string; sha: string; workflow: string };
  type: string;
}

interface LastPass {
  anomalies?: Finding[];
  prs?: Record<string, ReceiptEntry[]>;
}

const adopted: ReceiptEntry = { branch: 'feature', head: proof.headRefOid, pr: proof.number, promoted: merge, reason: 'CI verte', state: 'MERGED', verdict: 'adopted' };
const finding = (type: string, pr = proof.number): Finding => ({ department: 'factory', effort: 'e', finding: 'x', ids: { pr, repo, sha: merge, workflow: 'Deploy' }, type });

describe('Watchdog delivery receipts', () => {
  let watchdog = '';
  const receipts = (entries: ReceiptEntry[], extra: LastPass = {}): string => {
    mkdirSync(watchdog, { recursive: true });
    const file = path.join(watchdog, 'last.json');
    writeFileSync(file, JSON.stringify({ anomalies: [], github: { calls: 1 }, prs: { [repo]: entries }, runs: [], sent: [], version: 1, ...extra }));
    return file;
  };

  beforeEach(() => {
    ({ watchdogDir: watchdog } = useSandbox());
    // GitHub's own evidence refuses: the deploy queue canceled a push run on the merge commit.
    configure(['name: Build\non: push\njobs: {}']);
    runs(workflowRun(1, { conclusion: 'cancelled' }));
  });

  it('accepts a delivered worktree whose recent Watchdog receipt adopts its head and merge commit', async () => {
    receipts([adopted]);
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it('still refuses a worktree without a receipt when GitHub cannot prove the workflows', async () => {
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('falls back to GitHub evidence when no receipt names the delivery', async () => {
    runs(workflowRun());
    receipts([]);
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it.each<Partial<ReceiptEntry>>([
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
  ])('does not take a receipt that does not adopt this merge as proof: %j', async change => {
    receipts([{ ...adopted, ...change }]);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each(['promoted_checks_red', 'child_run_failed', 'child_run_skipped', 'child_run_unobserved'])('does not take an adoption whose PR has a %s finding as proof', async type => {
    receipts([adopted], { anomalies: [finding(type)] });
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('keeps an adoption whose findings name another PR', async () => {
    receipts([adopted], { anomalies: [finding('child_run_failed', proof.number + 1)] });
    await expect(deliveryReady(repo, proof)).resolves.toBeTruthy();
  });

  it('does not take a receipt of another repository as proof', async () => {
    receipts([], { prs: { 'owner/other': [adopted] } });
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it('does not take a stale receipt as proof once the Watchdog stopped writing', async () => {
    const file = receipts([adopted]);
    const stale = new Date(Date.now() - 11 * 60_000);
    utimesSync(file, stale, stale);
    await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
  });

  it.each(['{', 'null', JSON.stringify({ prs: { [repo]: [adopted] }, version: 2 }), JSON.stringify({ anomalies: 'none', prs: { [repo]: [adopted] }, version: 1 })])(
    'does not take an unreadable receipt file as proof: %s',
    async text => {
      mkdirSync(watchdog, { recursive: true });
      writeFileSync(path.join(watchdog, 'last.json'), text);
      await expect(deliveryReady(repo, proof)).resolves.toBeFalsy();
    },
  );
});
