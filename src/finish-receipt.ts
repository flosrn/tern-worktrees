import { lstatSync, readFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { isJsonObject, isString } from './json.ts';
import { watchdogDir } from './paths.ts';
import type { FinishPullRequest } from './finish-types.ts';
import { ownedByCurrentUser } from './finish-store.ts';

/** The Watchdog writes `last.json` after each pass, by default at 120 s intervals. An older file shows that it stopped, so its verdicts can be out of date. */
const RECEIPT_MAX_AGE_MS = 10 * 60_000;

/** The flag of a CI or deploy finding that names no PR: it can be about each adoption of the pass. */
const UNATTRIBUTED = '*';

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

/** The PR key of a finding that the Watchdog gives on a merged PR after its CI or deploy, {@link UNATTRIBUTED} when it names no PR, or null for other findings. */
const flaggedKey = (finding: RawFinding): string | null => {
  if (!isString(finding.type) || (finding.type !== 'promoted_checks_red' && !finding.type.startsWith('child_run_'))) {
    return null;
  }
  const ids: RawIds = isJsonObject(finding.ids) ? finding.ids : {};
  return isString(ids.repo) && Number.isSafeInteger(ids.pr) ? prKey(ids.repo, Number(ids.pr)) : UNATTRIBUTED;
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
  const flaggedKeys = new Set(flagged.filter(isString));
  return flaggedKeys.has(UNATTRIBUTED) ? null : { adopted: new Set(adopted.filter(isString)), flagged: flaggedKeys };
};

/** A file of the current user, not a symbolic link, that group and others cannot write, written in the last {@link RECEIPT_MAX_AGE_MS}. */
const trustedFile = (stat: Stats): boolean => {
  if (!stat.isFile() || !ownedByCurrentUser(stat)) {
    return false;
  }
  // The group-write and other-write permission bits.
  const sharedWrite = [0o20, 0o2].some(bit => Math.trunc(stat.mode / bit) % 2 === 1);
  return !sharedWrite && Math.abs(Date.now() - stat.mtimeMs) <= RECEIPT_MAX_AGE_MS;
};

const readReceipts = (): Receipts | null => {
  const file = path.join(watchdogDir(), 'last.json');
  try {
    if (!trustedFile(lstatSync(file))) {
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
 * A missing, stale, malformed or untrusted `last.json` is no receipt.
 */
export const watchdogAdopted = (repo: string, proof: FinishPullRequest): boolean => {
  const receipts = readReceipts();
  const key = prKey(repo, proof.number);
  return receipts !== null && receipts.adopted.has(`${key}@${proof.headRefOid}:${proof.mergeCommit}`) && !receipts.flagged.has(key);
};
