import { getOctokit } from '@actions/github';
import { LABEL_META, isBondLabel } from '../core/labels';
import { isUndecided } from '../core/sweep';
import { bodyHasNonce, parseMarker } from '../core/marker';
import { hasCommentMarker, readState } from '../core/state';
import type { Action, ExistingComment, Submission } from '../core/types';
import type { BondUse, GitHubPort } from './ports';

export const DEFAULT_BOT_LOGIN = 'github-actions[bot]';
const RECENT_DAYS = 7;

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
  closed_by?: { login: string } | null;
}

function toSubmission(i: RawIssue, botLogin: string): Submission {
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
    closedByUs: i.state === 'closed' && i.closed_by?.login.toLowerCase() === botLogin.toLowerCase(),
  };
}

export class OctokitGitHub implements GitHubPort {
  private readonly ensured = new Set<string>();

  constructor(
    private readonly octokit: Octokit,
    private readonly owner: string,
    private readonly repo: string,
    private readonly botLogin: string = DEFAULT_BOT_LOGIN,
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
    return toSubmission(res.data as RawIssue, this.botLogin);
  }

  async findBotComment(number: number): Promise<ExistingComment | null> {
    const found = await this.octokit.paginate(
      this.octokit.rest.issues.listComments,
      { owner: this.owner, repo: this.repo, issue_number: number, per_page: 100 },
      (res, done) => {
        // Our own account only, and only when the comment starts with the marker: neither a user nor another bot that
        // quotes our text can take over the slot.
        const mine = res.data.filter(
          (c) => c.user?.login.toLowerCase() === this.botLogin.toLowerCase() && typeof c.body === 'string' && hasCommentMarker(c.body),
        );
        if (mine.length > 0) done();
        return mine;
      },
    );
    return found[0] ? { id: found[0].id, body: found[0].body ?? '' } : null;
  }

  private async list(params: { state: 'open' | 'closed' | 'all'; creator?: string; labels?: string; since?: string }): Promise<Submission[]> {
    const items = await this.octokit.paginate(this.octokit.rest.issues.listForRepo, {
      owner: this.owner,
      repo: this.repo,
      sort: 'created',
      direction: 'asc',
      per_page: 100,
      ...params,
    });
    return (items as RawIssue[]).map((i) => toSubmission(i, this.botLogin));
  }

  /** Lists the author's own items instead of using the search API, which lags and allows only ~30 requests a minute. */
  async findPriorUse(use: BondUse): Promise<number[] | null> {
    try {
      const login = use.login.toLowerCase();
      const others = (await this.list({ state: 'all', creator: use.login })).filter(
        (s) => s.number !== use.number && s.author.login.toLowerCase() === login,
      );
      const byBody = others.filter((s) => s.number < use.number && bodyHasNonce(s.body, use.nonce));
      if (byBody.length > 0) return byBody.map((s) => s.number);
      // The author may have edited the nonce out of the first item. Our comment there still records the bond.
      for (const s of others.filter((o) => o.labels.some(isBondLabel))) {
        const c = await this.findBotComment(s.number);
        if (c && readState(c.body).bond === use.bondId) return [s.number];
      }
      return [];
    } catch {
      return null;
    }
  }

  async countMergedElsewhere(login: string, minStars: number): Promise<number | null> {
    try {
      const res = await this.octokit.graphql<{ search: { nodes: Array<{ repository?: { stargazerCount: number } } | null> } }>(
        'query($q: String!) { search(type: ISSUE, first: 100, query: $q) { nodes { ... on PullRequest { repository { stargazerCount } } } } }',
        { q: `is:pr is:merged is:public author:${login} -user:${login} sort:created-desc` },
      );
      return res.search.nodes.filter((n) => (n?.repository?.stargazerCount ?? 0) >= minStars).length;
    } catch {
      return null;
    }
  }

  async countUndecidedBefore(submission: Submission, enforceFrom?: string): Promise<number | null> {
    try {
      const login = submission.author.login.toLowerCase();
      const creator = submission.author.login;
      const since = new Date(Date.parse(submission.createdAt) - RECENT_DAYS * 86_400_000).toISOString();
      const items = [...(await this.list({ state: 'open', creator })), ...(await this.list({ state: 'closed', creator, since }))];
      return items.filter(
        (s) => s.number < submission.number && s.author.login.toLowerCase() === login && isUndecided(s, submission, enforceFrom),
      ).length;
    } catch {
      return null;
    }
  }

  async listOpen(): Promise<Submission[]> {
    return this.list({ state: 'open' });
  }

  async listClosedToRefresh(now: Date): Promise<Submission[]> {
    const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString();
    const waiting = await this.list({ state: 'closed', labels: 'bond:posted' });
    const unbonded = await this.list({ state: 'closed', labels: 'bond:required', since });
    return [...unbonded.filter((s) => parseMarker(s.body).kind === 'found'), ...waiting];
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
      case 'reopen':
        await this.octokit.rest.issues.update({ ...base, issue_number: number, state: 'open' });
        return;
    }
  }
}
