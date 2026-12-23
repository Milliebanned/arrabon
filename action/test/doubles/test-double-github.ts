/** TEST DOUBLE. In-memory stand-in for the GitHub API, used only by tests; never imported from src/. */
import { bodyHasNonce } from '../../src/core/marker';
import { isUndecided } from '../../src/core/sweep';
import { COMMENT_MARKER, readState } from '../../src/core/state';
import type { Action, ExistingComment, Submission } from '../../src/core/types';
import type { BondUse, GitHubPort } from '../../src/io/ports';

interface Item extends Submission {
  comments: Array<{ id: number; body: string; botAuthored: boolean }>;
}

export class TestDoubleGitHub implements GitHubPort {
  items = new Map<number, Item>();
  private nextCommentId = 1000;
  searchBroken = false;
  mutations: Action[] = [];
  /** Merged pull requests elsewhere, by login. */
  merged = new Map<string, number>();
  authorLookups: string[] = [];
  authorBroken = false;

  addItem(s: Partial<Submission> & { number: number }): Item {
    const item: Item = {
      kind: 'issue',
      state: 'open',
      author: { login: 'stranger', type: 'User', association: 'NONE' },
      body: '',
      createdAt: '2026-01-01T00:00:00Z',
      labels: [],
      comments: [],
      ...s,
    };
    this.items.set(s.number, item);
    return item;
  }

  private get(n: number): Item {
    const it = this.items.get(n);
    if (!it) throw new Error(`no item #${n}`);
    return it;
  }

  async getSubmission(n: number): Promise<Submission> {
    const { comments: _c, ...rest } = this.get(n);
    return { ...rest, labels: [...rest.labels], author: { ...rest.author } };
  }

  async findBotComment(n: number): Promise<ExistingComment | null> {
    const c = this.get(n).comments.find((x) => x.botAuthored && x.body.includes(COMMENT_MARKER));
    return c ? { id: c.id, body: c.body } : null;
  }

  async findPriorUse(use: BondUse): Promise<number[] | null> {
    if (this.searchBroken) return null;
    const others = [...this.items.values()].filter((i) => i.number !== use.number && i.author.login === use.login);
    const byBody = others.filter((i) => i.number < use.number && bodyHasNonce(i.body, use.nonce));
    if (byBody.length > 0) return byBody.map((i) => i.number);
    return others.filter((i) => i.comments.some((c) => c.botAuthored && readState(c.body).bond === use.bondId)).map((i) => i.number);
  }

  async countMergedElsewhere(login: string): Promise<number | null> {
    this.authorLookups.push(`merged ${login}`);
    return this.authorBroken ? null : (this.merged.get(login) ?? 0);
  }

  async countUndecidedBefore(s: Submission, enforceFrom?: string): Promise<number | null> {
    this.authorLookups.push(`undecided #${s.number}`);
    if (this.authorBroken) return null;
    return [...this.items.values()].filter((i) => i.number < s.number && i.author.login === s.author.login && isUndecided(i, s, enforceFrom)).length;
  }

  async listOpen(): Promise<Submission[]> {
    return [...this.items.values()].filter((i) => i.state === 'open').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async listClosedToRefresh(): Promise<Submission[]> {
    return [...this.items.values()].filter((i) => i.state === 'closed' && i.labels.includes('bond:posted'));
  }

  remainingRequests(): number {
    return Infinity;
  }

  async apply(n: number, _kind: Submission['kind'], a: Action): Promise<void> {
    const it = this.get(n);
    this.mutations.push(a);
    switch (a.type) {
      case 'add_label':
        if (!it.labels.includes(a.label)) it.labels.push(a.label);
        return;
      case 'remove_label':
        it.labels = it.labels.filter((l) => l !== a.label);
        return;
      case 'create_comment':
        it.comments.push({ id: this.nextCommentId++, body: a.body, botAuthored: true });
        return;
      case 'update_comment': {
        const c = it.comments.find((x) => x.id === a.id);
        if (!c) throw new Error('no such comment');
        c.body = a.body;
        return;
      }
      case 'delete_comment':
        it.comments = it.comments.filter((x) => x.id !== a.id);
        return;
      case 'close':
        it.state = 'closed';
        it.closedByUs = true;
        return;
      case 'reopen':
        it.state = 'open';
        it.closedByUs = false;
        return;
    }
  }

  botComments(n: number): string[] {
    return this.get(n).comments.filter((c) => c.botAuthored).map((c) => c.body);
  }
}
