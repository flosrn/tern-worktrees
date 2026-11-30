import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isJsonObject, isString } from './json.ts';
import { envVar, userHome } from './paths.ts';
import type { FinishPullRequest } from './finish-types.ts';

/** The Watchdog writes `last.json` after each pass, by default at 120 s intervals. An older file shows that it stopped, so its verdicts can be out of date. */
const RECEIPT_MAX_AGE_MS = 10 * 60_000;

/** Findings that the Watchdog gives on a merged PR after its CI or deploy. An adoption with one of them proves nothing. */
const DELIVERY_FINDINGS = new Set(['promoted_checks_red', 'child_run_failed', 'child_run_skipped', 'child_run_unobserved']);

interface RawReceipts {
  version?: unknown;
  prs?: unknown;
  anomalies?: unknown;
}

interface RawEntry {
  pr?: unknown;
  state?: unknown;
  head?: unknown;
  promoted?: unknown;
  verdict?: unknown;
}

interface RawFinding {
  type?: unknown;
  ids?: unknown;
}

interface RawIds {
  repo?: unknown;
  pr?: unknown;
}

/** What the last pass of the Watchdog tells about merged PRs. Each key starts with `owner/repo#number`, in lower case. */
interface Receipts {
  /** The adopted merges, as `<key>@<head>:<promoted commit>`. */
  adopted: Set<string>;
  /** The PRs with a CI or deploy finding. */
  flagged: Set<string>;
}

const prKey = (repo: string, pr: number): string => `${repo.toLowerCase()}#${pr}`;

const adoptedKey = (repo: string, entry: RawEntry): string | null => {
  if (entry.state !== 'MERGED' || entry.verdict !== 'adopted' || !Number.isSafeInteger(entry.pr)) {
    return null;
  }
  return isString(entry.head) && isString(entry.promoted) ? `${prKey(repo, Number(entry.pr))}@${entry.head}:${entry.promoted}` : null;
};

const flaggedKey = (finding: RawFinding): string | null => {
  if (!isString(finding.type) || !DELIVERY_FINDINGS.has(finding.type) || !isJsonObject(finding.ids)) {
    return null;
  }
  const ids: RawIds = finding.ids;
  return isString(ids.repo) && Number.isSafeInteger(ids.pr) ? prKey(ids.repo, Number(ids.pr)) : null;
};

const parseReceipts = (raw: RawReceipts): Receipts | null => {
  if (raw.version !== 1 || !isJsonObject(raw.prs) || !Array.isArray(raw.anomalies)) {
    return null;
  }
  const adopted = Object.entries(raw.prs).flatMap(([repo, list]) => {
    const entries: unknown = list;
    return Array.isArray(entries) ? entries.filter(isJsonObject).map(entry => adoptedKey(repo, entry)) : [];
  });
  const findings: unknown[] = raw.anomalies;
  const flagged = findings.filter(isJsonObject).map(finding => flaggedKey(finding));
  return { adopted: new Set(adopted.filter(isString)), flagged: new Set(flagged.filter(isString)) };
};

const readReceipts = (): Receipts | null => {
  // The Watchdog state directory: `$TERN_WT_WATCHDOG_DIR`, else `~/.local/state/factory-watchdog`.
  const file = path.join(envVar('TERN_WT_WATCHDOG_DIR') ?? path.join(userHome(), '.local', 'state', 'factory-watchdog'), 'last.json');
  try {
    if (Date.now() - statSync(file).mtimeMs > RECEIPT_MAX_AGE_MS) {
      return null;
    }
    const raw: unknown = JSON.parse(readFileSync(file, 'utf-8'));
    return isJsonObject(raw) ? parseReceipts(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Tells if the last pass of the Watchdog adopted this merge: the merged PR with the same number, head and merge commit, with the
 * verdict `adopted` (green CI on the promoted commit, or the local gate on a repo without CI), and no CI or deploy finding on that PR.
 * A missing, stale or malformed `last.json` is no receipt.
 */
export const watchdogAdopted = (repo: string, proof: FinishPullRequest): boolean => {
  const receipts = readReceipts();
  const key = prKey(repo, proof.number);
  return receipts !== null && receipts.adopted.has(`${key}@${proof.headRefOid}:${proof.mergeCommit}`) && !receipts.flagged.has(key);
};
