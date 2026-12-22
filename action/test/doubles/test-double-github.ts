/** TEST DOUBLE. In-memory stand-in for the GitHub API, used only by tests; never imported from src/. */
import { bodyHasNonce } from '../../src/core/marker';
import { COMMENT_MARKER } from '../../src/core/render';
import { isBondLabel } from '../../src/core/labels';
import type { Action, ExistingComment, Submission } from '../../src/core/types';
import type { GitHubPort } from '../../src/io/ports';

interface Item extends Submission {
  comments: Array<{ id: number; body: string; botAuthored: boolean }>;
}

export class TestDoubleGitHub implements GitHubPort {
  items = new Map<number, Item>();
  private nextCommentId = 1000;
  searchBroken = false;
  mutations: Action[] = [];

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

  async findEarlierWithNonce(nonce: string, before: number): Promise<number[] | null> {
    if (this.searchBroken) return null;
    return [...this.items.values()]
      .filter((i) => i.number < before && bodyHasNonce(i.body, nonce))
      .map((i) => i.number)
      .sort((a, b) => a - b);
  }

  async listOpenBondItems(max: number): Promise<number[]> {
    return [...this.items.values()]
      .filter((i) => i.state === 'open' && i.labels.some(isBondLabel))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, max)
      .map((i) => i.number);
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
      case 'close':
        it.state = 'closed';
        return;
    }
  }

  botComments(n: number): string[] {
    return this.get(n).comments.filter((c) => c.botAuthored).map((c) => c.body);
  }
}
