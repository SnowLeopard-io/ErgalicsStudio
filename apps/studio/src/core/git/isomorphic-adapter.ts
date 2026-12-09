// ==========================================================================
// Ergalics Studio — Browser Git Adapter (isomorphic-git + LightningFS)
//
// isomorphic-git v1 in the browser, backed by an IndexedDB filesystem
// (@isomorphic-git/lightning-fs). Repository contents live under a virtual
// per-project path (see projectStore#getProjectRepoPath), so every project is
// a standalone Git repo inside one IndexedDB database.
// ==========================================================================

import * as Git from 'isomorphic-git';
import http from 'isomorphic-git/http/web';
import LightningFS from '@isomorphic-git/lightning-fs';
import {
  GitAdapter,
  GitStatus,
  GitStatusEntry,
  GitCommit,
  GitBranch,
  GitRemote,
  GitHook,
  GitError,
  DiffResult,
  DiffHunk,
  LogOptions,
  CloneOptions,
  CommitOptions,
  MergeResult,
  PushOptions,
  PullOptions,
  DiffOptions,
  HookType,
  RepoEntry,
  GIT_ERROR_CODES,
} from './types';
import { materializeHunk } from '@/core/workbench/diffText';
import { STANDARD_HOOKS, STANDARD_TEMPLATE_FILES } from './templates';
import { assertValidGitRef } from './refname';

// Lazy singleton: constructing LightningFS requires `indexedDB`, which does
// not exist in Node (unit tests) — so instantiate on first use, not at import.
let fsInstance: LightningFS | null = null;

function getFS(): LightningFS {
  if (!fsInstance) fsInstance = new LightningFS('ergalics-git');
  return fsInstance;
}

/** Resolve a branch/tag/short hash to the object id used by tree readers. */
async function resolveOid(fs: LightningFS, dir: string, ref: string): Promise<string> {
  try {
    return await Git.resolveRef({ fs, dir, ref });
  } catch {
    return ref;
  }
}

/** Recursively list blob paths in a commit tree (for commit-vs-commit diff). */
async function listCommitFiles(fs: LightningFS, dir: string, ref: string): Promise<string[]> {
  const oid = await resolveOid(fs, dir, ref);
  const out: string[] = [];
  const stack: string[] = [''];
  while (stack.length > 0) {
    const prefix = stack.pop()!;
    const { tree } = await Git.readTree({ fs, dir, oid, filepath: prefix || undefined });
    for (const entry of tree) {
      const path = prefix ? `${prefix}/${entry.path}` : entry.path;
      if (entry.type === 'tree') stack.push(path);
      else if (entry.type === 'blob') out.push(path);
    }
  }
  return out;
}

const GIT_DIR = (repoPath: string) => `${repoPath}/.git`;
const DEFAULT_AUTHOR = { name: 'Ergalics Studio', email: 'studio@ergalics.local' };

// ---- CORS proxy -------------------------------------------------------------
// Browser git needs a CORS proxy for every remote HTTP call. The public
// isomorphic-git proxy does not cover every host (gitee notably fails with a
// bare ERR_FAILED), so the proxy is user-configurable and persisted in
// localStorage; `setGitCorsProxy('')` restores the public default.
const CORS_PROXY_KEY = 'ergalics:git-cors-proxy';
const DEFAULT_GIT_CORS_PROXY = 'https://cors.isomorphic-git.org';
let gitCorsProxy = DEFAULT_GIT_CORS_PROXY;
if (typeof localStorage !== 'undefined') {
  gitCorsProxy = localStorage.getItem(CORS_PROXY_KEY) || DEFAULT_GIT_CORS_PROXY;
}

export function getGitCorsProxy(): string {
  return gitCorsProxy;
}

export function setGitCorsProxy(url: string): void {
  const next = url.trim();
  gitCorsProxy = next.length > 0 ? next : DEFAULT_GIT_CORS_PROXY;
  try {
    localStorage.setItem(CORS_PROXY_KEY, gitCorsProxy);
  } catch {
    // Private-mode storage quota — the in-memory value still applies.
  }
}

/** Per-call override falling back to the persisted global proxy. */
const proxyFor = (opts?: { corsProxy?: string }) => opts?.corsProxy ?? getGitCorsProxy();

// ---- Git identity & remote credentials --------------------------------------
// Commit authorship and push/pull authentication come from the settings
// "用户资料" page (UserProfilePanel). That store persists to
// 'ergalics:user-profile' on every keystroke, so reading localStorage here
// keeps the core adapter free of store imports while always seeing fresh
// values at git-call time.
const USER_PROFILE_KEY = 'ergalics:user-profile';

function readUserProfile(): Record<string, unknown> | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(USER_PROFILE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Commit author from the user profile, falling back to the studio default
 *  field by field (a name-only or email-only profile still works). */
function gitAuthor(): { name: string; email: string } {
  const p = readUserProfile();
  const name = typeof p?.name === 'string' ? p.name.trim() : '';
  const email = typeof p?.email === 'string' ? p.email.trim() : '';
  if (!name && !email) return DEFAULT_AUTHOR;
  return {
    name: name || DEFAULT_AUTHOR.name,
    email: email || DEFAULT_AUTHOR.email,
  };
}

/** Remote credentials for push/pull/fetch/clone; `undefined` until the user
 *  configured both a username and a token in settings. */
function gitAuth(): { username: string; password: string } | undefined {
  const p = readUserProfile();
  const username = typeof p?.gitUsername === 'string' ? p.gitUsername.trim() : '';
  const password = typeof p?.gitToken === 'string' ? p.gitToken : '';
  if (!username || !password) return undefined;
  return { username, password };
}

/**
 * Create `dirPath` segment by segment (absolute, from the fs root).
 * LightningFS `mkdir` has no `recursive` option and `writeFile` does not
 * create missing parents, so every level must be mkdir'ed explicitly. The
 * first implementation double-prefixed the repo path and never created the
 * target directory itself, which broke every nested write (runs/, hooks/…).
 */
async function mkdirp(fs: LightningFS, dirPath: string): Promise<void> {
  const parts = dirPath.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current = `${current}/${part}`;
    await fs.promises.mkdir(current, undefined).catch(() => {
      /* already exists */
    });
  }
}

function toProgressHandler(
  onProgress?: (phase: string, loaded: number, total: number) => void,
): ((event: { phase: string; loaded: number; total: number }) => void) | undefined {
  return onProgress
    ? (event) => onProgress(event.phase, event.loaded, event.total)
    : undefined;
}

function mapCommit(commit: Awaited<ReturnType<typeof Git.readCommit>>): GitCommit {
  return {
    hash: commit.oid,
    shortHash: commit.oid.slice(0, 7),
    message: commit.commit.message,
    author: {
      name: commit.commit.author.name,
      email: commit.commit.author.email,
    },
    timestamp: commit.commit.author.timestamp * 1000,
    parents: commit.commit.parent,
  };
}

/**
 * Map an isomorphic-git status matrix row to the Ergalics GitStatus buckets.
 * Row layout: [filepath, HEAD(0|1), workdir(0|1|2), stage(0|1)] where
 * 0 = absent, 1 = identical, 2 = workdir differs from the index.
 */
function mapStatusRow(row: readonly (string | number | undefined)[], out: GitStatus): void {
  const file = String(row[0] ?? '');
  const head = Number(row[1] ?? 0);
  const workdir = Number(row[2] ?? 0);
  const stage = Number(row[3] ?? 0);
  const entry: GitStatusEntry = { path: file, staged: null, worktree: null };
  if (head === 0 && stage === 0) {
    if (workdir !== 0) {
      out.untracked.push(file);
      entry.worktree = 'U';
    }
  } else if (stage !== head) {
    out.staged.push(file);
    entry.staged = head === 0 ? 'A' : stage === 0 ? 'D' : 'M';
  } else if (workdir !== stage) {
    out.unstaged.push(file);
    entry.worktree = workdir === 0 ? 'D' : 'M';
  }
  if (entry.staged || entry.worktree) (out.entries ??= []).push(entry);
}

// ---- Minimal line diff (LCS) ----------------------------------------------

function lcsDiffLines(
  oldLines: string[],
  newLines: string[],
): Array<{ type: 'context' | 'add' | 'del'; content: string }> {
  const n = oldLines.length;
  const m = newLines.length;
  // Guard against pathological inputs: fall back to full replace.
  if (n * m > 4_000_000) {
    return [
      ...oldLines.map((content) => ({ type: 'del' as const, content })),
      ...newLines.map((content) => ({ type: 'add' as const, content })),
    ];
  }
  // DP table of LCS lengths (uint32 rows to keep allocation reasonable).
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const rowI = dp[i]!;
    const rowI1 = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j--) {
      rowI[j] =
        oldLines[i] === newLines[j]
          ? (rowI1[j + 1] ?? 0) + 1
          : Math.max(rowI1[j] ?? 0, rowI[j + 1] ?? 0);
    }
  }
  const out: Array<{ type: 'context' | 'add' | 'del'; content: string }> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const a = oldLines[i]!;
    const b = newLines[j]!;
    if (a === b) {
      out.push({ type: 'context', content: a });
      i++;
      j++;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      out.push({ type: 'del', content: a });
      i++;
    } else {
      out.push({ type: 'add', content: b });
      j++;
    }
  }
  while (i < n) out.push({ type: 'del', content: oldLines[i++]! });
  while (j < m) out.push({ type: 'add', content: newLines[j++]! });
  return out;
}

export class IsomorphicGitAdapter implements GitAdapter {
  private controllers: Map<string, AbortController> = new Map();

  /**
   * Injection point for unit tests: Node has no `indexedDB`, so tests pass a
   * minimal in-memory fs (promises: readFile/writeFile/mkdir/rmdir/unlink/
   * readdir/stat/lstat — the subset isomorphic-git's FileSystem wraps).
   */
  constructor(private readonly fsOverride?: LightningFS) {}

  private getFS(): LightningFS {
    return this.fsOverride ?? getFS();
  }

  async init(repoPath: string, template: 'standard' | 'minimal' = 'standard'): Promise<void> {
    const fs = this.getFS();
    await mkdirp(fs, repoPath);
    await Git.init({ fs, dir: repoPath, defaultBranch: 'main' });
    if (template === 'standard') {
      await this.writeStandardTemplate(repoPath);
      // §3.6: preinstall the Ergalics hooks into .git/hooks.
      await this.installHooks(repoPath, STANDARD_HOOKS);
    }
  }

  private async writeStandardTemplate(repoPath: string): Promise<void> {
    const fs = this.getFS();

    for (const f of STANDARD_TEMPLATE_FILES) {
      const fullPath = `${repoPath}/${f.path}`;
      await mkdirp(fs, fullPath.substring(0, fullPath.lastIndexOf('/')));
      await fs.promises.writeFile(fullPath, f.content);
    }

    await Git.add({ fs, dir: repoPath, filepath: '.' });
    await Git.commit({
      fs,
      dir: repoPath,
      message: 'chore: init project with standard structure',
      author: gitAuthor(),
    });
  }

  async clone(url: string, targetPath: string, opts?: CloneOptions): Promise<void> {
    if (opts?.branch) assertValidGitRef(opts.branch, 'branch');
    const controller = new AbortController();
    this.controllers.set(`${targetPath}:clone`, controller);
    const fs = this.getFS();
    await mkdirp(fs, targetPath);

    try {
      await Git.clone({
        fs,
        http,
        dir: targetPath,
        url,
        corsProxy: proxyFor(opts),
        onAuth: () => gitAuth(),
        // Follow the remote's HEAD when no branch is given — hardcoding
        // 'main' breaks remotes whose default branch is master/trunk.
        ...(opts?.branch ? { ref: opts.branch } : {}),
        singleBranch: opts?.singleBranch ?? true,
        depth: opts?.depth,
        onProgress: toProgressHandler(opts?.onProgress),
        // NOTE: isomorphic-git 1.43 clone() accepts no AbortSignal (push does),
        // so abort(repoPath, 'clone') cannot cancel a running clone — the
        // controller is registered for API symmetry only.
      });
    } finally {
      this.controllers.delete(`${targetPath}:clone`);
    }
  }

  async isRepo(repoPath: string): Promise<boolean> {
    try {
      // LightningFS exposes no `access`; stat the .git dir instead.
      await this.getFS().promises.stat(GIT_DIR(repoPath));
      return true;
    } catch {
      return false;
    }
  }

  async status(repoPath: string): Promise<GitStatus> {
    const fs = this.getFS();
    const matrix = await Git.statusMatrix({ fs, dir: repoPath });
    const result: GitStatus = {
      clean: true,
      staged: [],
      unstaged: [],
      untracked: [],
      ahead: 0,
      behind: 0,
      currentBranch: 'main',
      entries: [],
    };
    for (const row of matrix) mapStatusRow(row, result);
    result.clean =
      result.staged.length === 0 &&
      result.unstaged.length === 0 &&
      result.untracked.length === 0;
    try {
      const branch = await Git.currentBranch({ fs, dir: repoPath });
      result.currentBranch = branch || 'main';
      result.currentCommit = await this.getCurrentCommit(repoPath);
      const aheadBehind = await this.computeAheadBehind(repoPath, result.currentBranch);
      result.ahead = aheadBehind.ahead;
      result.behind = aheadBehind.behind;
    } catch {
      // Freshly init'ed repo without commits — defaults stand.
    }
    return result;
  }

  /**
   * Count commits ahead/behind the upstream (`<remote>/<branch>`, remote
   * defaults to `origin`, then the first configured remote). No upstream ref
   * (offline repo, never pushed) → 0/0. Histories are capped at 1000 commits
   * each; isomorphic-git has no merge-base primitive, so set differences of
   * the two walks stand in for one.
   */
  private async computeAheadBehind(
    repoPath: string,
    branch: string,
  ): Promise<{ ahead: number; behind: number }> {
    try {
      const fs = this.getFS();
      const remotes = await Git.listRemotes({ fs, dir: repoPath });
      const remote = remotes.find((r) => r.remote === 'origin')?.remote ?? remotes[0]?.remote;
      if (!remote) return { ahead: 0, behind: 0 };
      const localRef = `refs/heads/${branch}`;
      const upstreamRef = `refs/remotes/${remote}/${branch}`;
      const [local, upstream] = await Promise.all([
        Git.resolveRef({ fs, dir: repoPath, ref: localRef }).catch(() => null),
        Git.resolveRef({ fs, dir: repoPath, ref: upstreamRef }).catch(() => null),
      ]);
      if (!local || !upstream || local === upstream) return { ahead: 0, behind: 0 };
      const [localLog, upstreamLog] = await Promise.all([
        Git.log({ fs, dir: repoPath, ref: localRef, depth: 1000 }),
        Git.log({ fs, dir: repoPath, ref: upstreamRef, depth: 1000 }),
      ]);
      const localOids = new Set(localLog.map((c) => c.oid));
      const upstreamOids = new Set(upstreamLog.map((c) => c.oid));
      let ahead = 0;
      for (const oid of localOids) if (!upstreamOids.has(oid)) ahead++;
      let behind = 0;
      for (const oid of upstreamOids) if (!localOids.has(oid)) behind++;
      return { ahead, behind };
    } catch {
      return { ahead: 0, behind: 0 };
    }
  }

  async log(repoPath: string, opts?: LogOptions): Promise<GitCommit[]> {
    const fs = this.getFS();
    const commits = await Git.log({
      fs,
      dir: repoPath,
      depth: opts?.limit || 100,
      since: opts?.since !== undefined ? new Date(opts.since) : undefined,
    });
    return commits.map(mapCommit);
  }

  /**
   * Workspace-vs-HEAD diff. Note: isomorphic-git v1 exposes no index-content
   * reader, so `opts.staged` falls back to a worktree-vs-HEAD diff (staged
   * content cannot be isolated without an index reader).
   */
  async diff(repoPath: string, opts?: DiffOptions): Promise<DiffResult[]> {
    const fs = this.getFS();
    const results: DiffResult[] = [];
    // Commit-to-commit comparison reads both trees directly instead of the
    // worktree/status matrix. The UI passes the user-selected pair, or HEAD
    // vs HEAD~1 when a history row is opened.
    if (opts?.commitA || opts?.commitB) {
      const a = opts.commitA ?? 'HEAD';
      const b = opts.commitB ?? 'HEAD';
      const [oidA, oidB, filesA, filesB] = await Promise.all([
        resolveOid(fs, repoPath, a),
        resolveOid(fs, repoPath, b),
        listCommitFiles(fs, repoPath, a),
        listCommitFiles(fs, repoPath, b),
      ]);
      const files = [...new Set([...filesA, ...filesB])].sort();
      for (const file of files) {
        if (opts.filePath && file !== opts.filePath) continue;
        const readAt = async (oid: string) => {
          try {
            const blob = await Git.readBlob({ fs, dir: repoPath, oid, filepath: file });
            return new TextDecoder().decode(blob.blob);
          } catch {
            return '';
          }
        };
        const [oldText, newText] = await Promise.all([readAt(oidA), readAt(oidB)]);
        if (oldText === newText) continue;
        results.push(this.buildDiff(file, oldText, newText));
      }
      return results;
    }
    const matrix = await Git.statusMatrix({ fs, dir: repoPath });
    let files: string[] = matrix.map((row) => row[0]);
    if (opts?.filePath) {
      files = files.filter((f) => f === opts.filePath);
    }
    let headOid: string | undefined;
    try {
      headOid = await Git.resolveRef({ fs, dir: repoPath, ref: 'HEAD' });
    } catch {
      headOid = undefined;
    }

    for (const file of files) {
      let oldText = '';
      if (headOid) {
        try {
          const blob = await Git.readBlob({ fs, dir: repoPath, oid: headOid, filepath: file });
          oldText = new TextDecoder().decode(blob.blob);
        } catch {
          oldText = ''; // New file in HEAD's eyes.
        }
      }
      let newText = '';
      try {
        const data = await fs.promises.readFile(`${repoPath}/${file}`);
        newText = typeof data === 'string' ? data : new TextDecoder().decode(data);
      } catch {
        // Deleted from the worktree — render as a pure deletion when the file
        // existed in HEAD; otherwise it never existed, nothing to diff.
        if (oldText !== '') results.push(this.buildDiff(file, oldText, ''));
        continue;
      }
      if (oldText === newText) continue;
      results.push(this.buildDiff(file, oldText, newText));
    }
    return results;
  }

  private buildDiff(filePath: string, oldText: string, newText: string): DiffResult {
    const oldLines = oldText.split('\n');
    const newLines = newText.split('\n');
    const raw = lcsDiffLines(oldLines, newLines);

    // Collapse raw line ops into hunks with 3 lines of context.
    const hunks: DiffHunk[] = [];
    let hunk: DiffHunk | null = null;
    let oldLine = 1;
    let newLine = 1;
    let additions = 0;
    let deletions = 0;
    const CONTEXT = 3;
    let sinceChange = Infinity;

    for (const op of raw) {
      if (op.type === 'context') {
        if (hunk && sinceChange <= CONTEXT) {
          hunk.lines.push({
            type: 'context',
            content: op.content,
            oldLineNumber: oldLine,
            newLineNumber: newLine,
          });
        }
        sinceChange++;
        oldLine++;
        newLine++;
        continue;
      }
      // A change separated from the previous one by more than CONTEXT context
      // lines starts a new hunk. The test must run BEFORE the reset below —
      // resetting first made `sinceChange === 0` always true, which forced a
      // new hunk for every single changed line.
      if (!hunk || sinceChange > CONTEXT) {
        hunk = { oldStart: oldLine, oldLines: 0, newStart: newLine, newLines: 0, lines: [] };
        hunks.push(hunk);
      }
      sinceChange = 0;
      if (op.type === 'add') {
        hunk.lines.push({ type: 'add', content: op.content, newLineNumber: newLine++ });
        hunk.newLines += 1;
        additions++;
      } else {
        hunk.lines.push({ type: 'del', content: op.content, oldLineNumber: oldLine++ });
        hunk.oldLines += 1;
        deletions++;
      }
    }
    return { filePath, isBinary: false, additions, deletions, hunks };
  }

  async branches(repoPath: string): Promise<GitBranch[]> {
    const fs = this.getFS();
    const names = await Git.listBranches({ fs, dir: repoPath });
    const current = await Git.currentBranch({ fs, dir: repoPath });
    const result: GitBranch[] = [];
    for (const name of names) {
      const branch: GitBranch = { name, current: name === current };
      try {
        const oid = await Git.resolveRef({ fs, dir: repoPath, ref: `refs/heads/${name}` });
        branch.lastCommit = mapCommit(await Git.readCommit({ fs, dir: repoPath, oid }));
      } catch {
        // Branch with no commits yet.
      }
      result.push(branch);
    }
    return result;
  }

  async remotes(repoPath: string): Promise<GitRemote[]> {
    const fs = this.getFS();
    const remotes = await Git.listRemotes({ fs, dir: repoPath });
    return remotes.map((r) => ({ name: r.remote, url: r.url }));
  }

  async add(repoPath: string, files: string[]): Promise<void> {
    const fs = this.getFS();
    for (const file of files) {
      // The file list comes from a status snapshot taken earlier. Entries
      // deleted on disk must be staged as removals (Git.remove) — otherwise
      // the deletion can never be committed and every autoCommit produces an
      // empty duplicate commit. Directories are skipped; commit picks up
      // whatever still exists.
      try {
        const st = await fs.promises.stat(`${repoPath}/${file}`);
        if (st.isDirectory()) continue;
      } catch {
        await Git.remove({ fs, dir: repoPath, filepath: file });
        continue;
      }
      await Git.add({ fs, dir: repoPath, filepath: file });
    }
  }

  /** Unstage files: resetIndex clears the index entry so a staged new file
   *  becomes untracked again and a staged modification falls back to its
   *  worktree state (isomorphic-git has no path-limited "checkout -- file"
   *  for the index, resetIndex IS that operation). */
  async resetIndex(repoPath: string, files: string[]): Promise<void> {
    const fs = this.getFS();
    for (const filepath of files) {
      await Git.resetIndex({ fs, dir: repoPath, filepath });
    }
  }

  async stageHunk(repoPath: string, filePath: string, hunk: DiffHunk): Promise<void> {
    const fs = this.getFS();
    const headOid = await resolveOid(fs, repoPath, 'HEAD');
    let headText = '';
    try {
      const blob = await Git.readBlob({ fs, dir: repoPath, oid: headOid, filepath: filePath });
      headText = new TextDecoder().decode(blob.blob);
    } catch {
      headText = '';
    }
    const stagedText = materializeHunk(headText, hunk, 'new');
    const oid = await Git.writeBlob({
      fs,
      dir: repoPath,
      blob: new TextEncoder().encode(stagedText),
    });
    await Git.updateIndex({ fs, dir: repoPath, filepath: filePath, oid, add: true, force: true });
  }

  async commit(repoPath: string, message: string, opts?: CommitOptions): Promise<string> {
    const fs = this.getFS();
    return Git.commit({
      fs,
      dir: repoPath,
      message,
      author: opts?.author || gitAuthor(),
    });
  }

  /**
   * Switch to `ref`. A plain checkout (create=false) refuses to run with
   * staged/unstaged changes when the switch would rewrite files — switching
   * to a different commit discards them (the old implementation always
   * passed `force: true`). A ref resolving to the current HEAD commit (a
   * branch just created at HEAD, the "create branch" UI flow) only moves
   * HEAD, so a dirty tree is tolerated — `git switch -c` semantics. Untracked
   * files are allowed, matching git's tolerance when they are not overwritten.
   */
  async checkout(repoPath: string, ref: string, create = false): Promise<void> {
    assertValidGitRef(ref, 'branch/ref');
    const fs = this.getFS();
    if (create) {
      // Idempotent: the "create branch" UI may run on an existing branch.
      const existing = await Git.resolveRef({ fs, dir: repoPath, ref }).catch(() => undefined);
      if (existing === undefined) {
        await Git.branch({ fs, dir: repoPath, ref });
      }
    }
    // Same-commit fast path: pointing HEAD at `ref` cannot lose anything.
    // Rewrite HEAD without touching the working tree so uncommitted edits
    // survive (a force checkout would reset them to the commit content).
    const [headOid, targetOid] = await Promise.all([
      Git.resolveRef({ fs, dir: repoPath, ref: 'HEAD' }).catch(() => undefined),
      Git.resolveRef({ fs, dir: repoPath, ref }).catch(() => undefined),
    ]);
    const current = await Git.currentBranch({ fs, dir: repoPath }).catch(() => undefined);
    if (targetOid !== undefined && headOid !== undefined && targetOid === headOid) {
      if (current !== ref) {
        await fs.promises.writeFile(`${repoPath}/.git/HEAD`, `ref: refs/heads/${ref}\n`, 'utf8');
      }
      return;
    }
    if (!create && current) {
      const st = await this.status(repoPath);
      const dirty = [...st.staged, ...st.unstaged];
      if (dirty.length > 0) {
        const err = new Error(
          `Cannot checkout '${ref}': uncommitted changes would be lost. ` +
            'Commit these files first:\n' +
            dirty.map((f) => `  ${f}`).join('\n'),
        ) as GitError;
        err.code = GIT_ERROR_CODES.DIRTY;
        err.gitCommand = 'checkout';
        throw err;
      }
      // Untracked files survive a checkout in real git — unless the target
      // branch contains a file at the same path, in which case git refuses
      // instead of silently destroying them. Mirror that guard here: the
      // force checkout below would otherwise overwrite them.
      if (st.untracked.length > 0) {
        const targetFiles = new Set(
          await Git.listFiles({ fs, dir: repoPath, ref }).catch(() => [] as string[]),
        );
        const collisions = st.untracked.filter((f) => targetFiles.has(f));
        if (collisions.length > 0) {
          const err = new Error(
            `Cannot checkout '${ref}': untracked files would be overwritten. ` +
              'Add or commit them first:\n' +
              collisions.map((f) => `  ${f}`).join('\n'),
          ) as GitError;
          err.code = GIT_ERROR_CODES.DIRTY;
          err.gitCommand = 'checkout';
          throw err;
        }
      }
    }
    await Git.checkout({ fs, dir: repoPath, ref, force: true });
  }

  async branch(repoPath: string, name: string, startPoint?: string): Promise<void> {
    assertValidGitRef(name, 'branch');
    if (startPoint !== undefined) assertValidGitRef(startPoint, 'start point');
    const fs = this.getFS();
    await Git.branch({ fs, dir: repoPath, ref: name, object: startPoint });
  }

  async deleteBranch(repoPath: string, name: string): Promise<void> {
    assertValidGitRef(name, 'branch');
    const fs = this.getFS();
    await Git.deleteBranch({ fs, dir: repoPath, ref: name });
  }

  /**
   * Merge `branch` into the current branch. isomorphic-git v1 aborts the
   * merge on conflict instead of returning a conflict list, so any failure
   * surfaces as a generic conflict result.
   */
  async merge(repoPath: string, branch: string): Promise<MergeResult> {
    assertValidGitRef(branch, 'branch');
    const fs = this.getFS();
    try {
      const result = await Git.merge({ fs, dir: repoPath, theirs: branch });
      return { success: true, commitHash: result.oid };
    } catch (e) {
      // isomorphic-git aborts on conflict with a generic error; surface the
      // reason so callers can distinguish a real conflict from a hard failure.
      const message = e instanceof Error ? e.message : String(e);
      const conflicts = /conflict|merge/i.test(message) ? [branch] : [];
      return { success: false, conflicts, message };
    }
  }

  async push(repoPath: string, opts: PushOptions): Promise<void> {
    assertValidGitRef(opts.branch, 'branch');
    assertValidGitRef(opts.remote, 'remote');
    const controller = new AbortController();
    this.controllers.set(`${repoPath}:push`, controller);
    const fs = this.getFS();
    try {
      await Git.push({
        fs,
        http,
        dir: repoPath,
        remote: opts.remote,
        ref: opts.branch,
        force: opts.force,
        corsProxy: proxyFor(opts),
        onAuth: () => gitAuth(),
        onProgress: toProgressHandler(opts.onProgress),
        signal: controller.signal,
      });
    } finally {
      this.controllers.delete(`${repoPath}:push`);
    }
  }

  async pull(repoPath: string, opts: PullOptions): Promise<void> {
    assertValidGitRef(opts.branch, 'branch');
    assertValidGitRef(opts.remote, 'remote');
    const fs = this.getFS();
    // Note: isomorphic-git v1 has no `--rebase`; pulls are merge-based.
    await Git.pull({
      fs,
      http,
      dir: repoPath,
      remote: opts.remote,
      ref: opts.branch,
      corsProxy: proxyFor(opts),
      onAuth: () => gitAuth(),
      fastForward: true,
      singleBranch: true,
      author: gitAuthor(),
    });
  }

  async fetch(repoPath: string, remote: string): Promise<void> {
    const fs = this.getFS();
    await Git.fetch({
      fs,
      http,
      dir: repoPath,
      remote,
      corsProxy: getGitCorsProxy(),
      onAuth: () => gitAuth(),
    });
  }

  async addRemote(repoPath: string, name: string, url: string): Promise<void> {
    assertValidGitRef(name, 'remote');
    const fs = this.getFS();
    await Git.addRemote({ fs, dir: repoPath, remote: name, url });
  }

  async removeRemote(repoPath: string, name: string): Promise<void> {
    const fs = this.getFS();
    await Git.deleteRemote({ fs, dir: repoPath, remote: name });
  }

  async installHooks(repoPath: string, hooks: GitHook[]): Promise<void> {
    const fs = this.getFS();
    const hooksDir = `${GIT_DIR(repoPath)}/hooks`;
    await mkdirp(fs, hooksDir);
    for (const hook of hooks) {
      const hookPath = `${hooksDir}/${hook.type}`;
      await fs.promises.writeFile(hookPath, `#!/bin/sh\n${hook.content}`);
      // LightningFS exposes no `chmod`; the executable bit is only meaningful
      // on real filesystems (see the Node adapter).
    }
  }

  async writeFile(repoPath: string, filePath: string, content: string): Promise<void> {
    const fs = this.getFS();
    const fullPath = `${repoPath}/${filePath}`;
    await mkdirp(fs, fullPath.substring(0, fullPath.lastIndexOf('/')));
    await fs.promises.writeFile(fullPath, content);
  }

  async readFile(repoPath: string, filePath: string): Promise<string> {
    const data = await this.getFS().promises.readFile(`${repoPath}/${filePath}`);
    return typeof data === 'string' ? data : new TextDecoder().decode(data);
  }

  async writeFileBinary(repoPath: string, filePath: string, data: Uint8Array): Promise<void> {
    const fs = this.getFS();
    const fullPath = `${repoPath}/${filePath}`;
    await mkdirp(fs, fullPath.substring(0, fullPath.lastIndexOf('/')));
    await fs.promises.writeFile(fullPath, data);
  }

  async readFileBinary(repoPath: string, filePath: string): Promise<Uint8Array> {
    const data = await this.getFS().promises.readFile(`${repoPath}/${filePath}`);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
  }

  /** Recursively unlink every file under `dir` then remove the empty dir
   *  (LightningFS `rmdir` only removes empty directories). */
  private async removeTree(fs: LightningFS, dir: string): Promise<void> {
    let names: string[];
    try {
      names = (await fs.promises.readdir(dir)) as string[];
    } catch {
      return; // Already gone — nothing to do.
    }
    for (const name of names) {
      const child = `${dir}/${name}`;
      const st = (await fs.promises.stat(child)) as { isDirectory(): boolean };
      if (st.isDirectory()) {
        await this.removeTree(fs, child);
      } else {
        await fs.promises.unlink(child);
      }
    }
    await fs.promises.rmdir(dir).catch(() => {});
  }

  /** Recursively copy a directory tree (used to move dirs on fs without a
   *  rename primitive — LightningFS has no copyFile either). */
  private async copyTree(fs: LightningFS, fromDir: string, toDir: string): Promise<void> {
    await mkdirp(fs, toDir);
    const names = (await fs.promises.readdir(fromDir)) as string[];
    for (const name of names) {
      const fromChild = `${fromDir}/${name}`;
      const toChild = `${toDir}/${name}`;
      const st = (await fs.promises.stat(fromChild)) as { isDirectory(): boolean };
      if (st.isDirectory()) {
        await this.copyTree(fs, fromChild, toChild);
      } else {
        const data = (await fs.promises.readFile(fromChild)) as Uint8Array | string;
        await fs.promises.writeFile(toChild, data);
      }
    }
  }

  private async isDirectory(repoPath: string, filePath: string): Promise<boolean> {
    try {
      const st = (await this.getFS().promises.stat(`${repoPath}/${filePath}`)) as {
        isDirectory(): boolean;
      };
      return st.isDirectory();
    } catch {
      return false;
    }
  }

  async deleteEntry(repoPath: string, targetPath: string, isDir: boolean): Promise<void> {
    const fs = this.getFS();
    const full = `${repoPath}/${targetPath}`;
    try {
      if (isDir) {
        await this.removeTree(fs, full);
      } else {
        await fs.promises.unlink(full);
      }
    } catch (err) {
      const e = err as GitError;
      e.code = GIT_ERROR_CODES.NOT_FOUND;
      throw e;
    }
  }

  /** Move/rename via read-binary → write-new-path → delete-old (works for
   *  files and, via copyTree/removeTree, whole directory trees). */
  async renameEntry(repoPath: string, from: string, to: string): Promise<void> {
    const fs = this.getFS();
    const fromFull = `${repoPath}/${from}`;
    const toFull = `${repoPath}/${to}`;
    await mkdirp(fs, toFull.substring(0, toFull.lastIndexOf('/')));
    if (await this.isDirectory(repoPath, from)) {
      await this.copyTree(fs, fromFull, toFull);
      await this.removeTree(fs, fromFull);
    } else {
      const data = (await fs.promises.readFile(fromFull)) as Uint8Array | string;
      await fs.promises.writeFile(toFull, data);
      await fs.promises.unlink(fromFull);
    }
  }

  /** LightningFS readdir yields bare names — stat each child for the
   *  dir/file split. N+1 stats are fine: explorer listings are small and
   *  lazy per directory. */
  async readDir(repoPath: string, dirPath: string): Promise<RepoEntry[]> {
    const fs = this.getFS();
    const full = dirPath ? `${repoPath}/${dirPath}` : repoPath;
    let names: string[];
    try {
      names = (await fs.promises.readdir(full)) as string[];
    } catch {
      return [];
    }
    const entries = await Promise.all(
      names.map(async (name) => {
        const path = dirPath ? `${dirPath}/${name}` : name;
        try {
          const st = (await fs.promises.stat(`${full}/${name}`)) as {
            isDirectory(): boolean;
            size?: number;
          };
          return { name, path, isDir: st.isDirectory(), size: st.size ?? 0 } satisfies RepoEntry;
        } catch {
          return { name, path, isDir: false, size: 0 } satisfies RepoEntry;
        }
      }),
    );
    return entries.sort((a, b) =>
      a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name),
    );
  }

  async getHook(repoPath: string, type: HookType): Promise<string | null> {
    const fs = this.getFS();
    try {
      const content = await fs.promises.readFile(`${GIT_DIR(repoPath)}/hooks/${type}`);
      const text = typeof content === 'string' ? content : new TextDecoder().decode(content);
      return text.replace(/^#![^\n]*\n/, '').trim();
    } catch {
      return null;
    }
  }

  async removeHook(repoPath: string, type: HookType): Promise<void> {
    const fs = this.getFS();
    try {
      await fs.promises.unlink(`${GIT_DIR(repoPath)}/hooks/${type}`);
    } catch {
      // Hook absent — nothing to remove.
    }
  }

  async getRootDir(repoPath: string): Promise<string | null> {
    try {
      const fs = this.getFS();
      return (await Git.findRoot({ fs, filepath: repoPath })) || null;
    } catch {
      return null;
    }
  }

  async getConfig(repoPath: string, key: string): Promise<string | null> {
    try {
      const fs = this.getFS();
      return (await Git.getConfig({ fs, dir: repoPath, path: key })) ?? null;
    } catch {
      return null;
    }
  }

  async setConfig(repoPath: string, key: string, value: string): Promise<void> {
    const fs = this.getFS();
    await Git.setConfig({ fs, dir: repoPath, path: key, value });
  }

  private async getCurrentCommit(repoPath: string): Promise<string | undefined> {
    try {
      const fs = this.getFS();
      return await Git.resolveRef({ fs, dir: repoPath, ref: 'HEAD' });
    } catch {
      return undefined;
    }
  }

  abort(repoPath: string, op: 'push' | 'clone'): void {
    this.controllers.get(`${repoPath}:${op}`)?.abort();
  }
}
