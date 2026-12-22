import { getOctokit } from '@actions/github';
import { bodyHasNonce } from '../core/marker';
import { hasCommentMarker } from '../core/render';
import { ALL_BOND_LABELS, LABEL_META, isBondLabel } from '../core/labels';
import type { Action, ExistingComment, Submission } from '../core/types';
import type { GitHubPort } from './ports';

type Octokit = ReturnType<typeof getOctokit>;

interface RawIssue {
  number: number;
  state: string;
  body?: string | null;
  created_at: string;
  author_association?: string;
  user?: { login: string; type: string } | null;
  labels?: Array<string | { name?: string }>;
  pull_request?: unknown;
}

function toSubmission(i: RawIssue): Submission {
  return {
    kind: i.pull_request ? 'pull_request' : 'issue',
    number: i.number,
    state: i.state === 'open' ? 'open' : 'closed',
    author: {
      // A deleted account shows as null; GitHub renders it as "ghost".
      login: i.user?.login ?? 'ghost',
      type: i.user?.type ?? 'User',
      association: i.author_association ?? 'NONE',
    },
    body: i.body ?? '',
    createdAt: i.created_at,
    labels: (i.labels ?? []).map((l) => (typeof l === 'string' ? l : (l.name ?? ''))).filter(Boolean),
  };
}

export class OctokitGitHub implements GitHubPort {
  private readonly ensured = new Set<string>();

  constructor(
    private readonly octokit: Octokit,
    private readonly owner: string,
    private readonly repo: string,
  ) {}

  /** Read one file from a ref via the contents API. Null when the file does not exist. No checkout, no execution. */
  async getFileText(path: string, ref: string): Promise<string | null> {
    try {
      const res = await this.octokit.rest.repos.getContent({ owner: this.owner, repo: this.repo, path, ref });
      const data = res.data as { type?: string; content?: string; encoding?: string };
      if (Array.isArray(res.data) || data.type !== 'file' || typeof data.content !== 'string') {
        throw new Error(`${path} on ${ref} is not a regular file`);
      }
      return Buffer.from(data.content, 'base64').toString('utf8');
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  async getDefaultBranch(): Promise<string> {
    const res = await this.octokit.rest.repos.get({ owner: this.owner, repo: this.repo });
    return res.data.default_branch;
  }

  async getSubmission(number: number): Promise<Submission> {
    const res = await this.octokit.rest.issues.get({ owner: this.owner, repo: this.repo, issue_number: number });
    return toSubmission(res.data as RawIssue);
  }

  async findBotComment(number: number): Promise<ExistingComment | null> {
    const comments = await this.octokit.paginate(this.octokit.rest.issues.listComments, {
      owner: this.owner,
      repo: this.repo,
      issue_number: number,
      per_page: 100,
    });
    // Only Bot accounts: a user cannot hijack the comment slot by pasting the hidden marker.
    const mine = comments.find((c) => c.user?.type === 'Bot' && typeof c.body === 'string' && hasCommentMarker(c.body));
    return mine ? { id: mine.id, body: mine.body ?? '' } : null;
  }

  async findEarlierWithNonce(nonce: string, beforeNumber: number): Promise<number[] | null> {
    try {
      const res = await this.octokit.rest.search.issuesAndPullRequests({
        q: `repo:${this.owner}/${this.repo} ${nonce} in:body`,
        per_page: 50,
      });
      return res.data.items
        .filter((it) => it.number < beforeNumber && bodyHasNonce(it.body, nonce))
        .map((it) => it.number)
        .sort((a, b) => a - b);
    } catch {
      return null;
    }
  }

  async listOpenBondItems(max: number): Promise<number[]> {
    const seen = new Map<number, string>();
    for (const label of ALL_BOND_LABELS) {
      const items = await this.octokit.paginate(this.octokit.rest.issues.listForRepo, {
        owner: this.owner,
        repo: this.repo,
        state: 'open',
        labels: label,
        sort: 'created',
        direction: 'asc',
        per_page: 100,
      });
      for (const it of items) seen.set(it.number, it.created_at);
    }
    return [...seen.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .slice(0, max)
      .map(([n]) => n);
  }

  private async ensureLabel(name: string): Promise<void> {
    if (this.ensured.has(name) || !isBondLabel(name)) return;
    this.ensured.add(name);
    const meta = LABEL_META[name];
    try {
      await this.octokit.rest.issues.createLabel({
        owner: this.owner,
        repo: this.repo,
        name,
        color: meta?.color ?? 'ededed',
        description: meta?.description ?? '',
      });
    } catch (e) {
      if ((e as { status?: number }).status !== 422) throw e; // 422 = already exists
    }
  }

  async apply(number: number, kind: Submission['kind'], action: Action): Promise<void> {
    const base = { owner: this.owner, repo: this.repo };
    switch (action.type) {
      case 'add_label':
        await this.ensureLabel(action.label);
        await this.octokit.rest.issues.addLabels({ ...base, issue_number: number, labels: [action.label] });
        return;
      case 'remove_label':
        try {
          await this.octokit.rest.issues.removeLabel({ ...base, issue_number: number, name: action.label });
        } catch (e) {
          if ((e as { status?: number }).status !== 404) throw e;
        }
        return;
      case 'create_comment':
        await this.octokit.rest.issues.createComment({ ...base, issue_number: number, body: action.body });
        return;
      case 'update_comment':
        await this.octokit.rest.issues.updateComment({ ...base, comment_id: action.id, body: action.body });
        return;
      case 'close':
        await this.octokit.rest.issues.update({
          ...base,
          issue_number: number,
          state: 'closed',
          ...(kind === 'issue' ? { state_reason: 'not_planned' as const } : {}),
        });
        return;
    }
  }
}
