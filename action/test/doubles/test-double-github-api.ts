/**
 * TEST DOUBLE. In-memory GitHub REST API behind `fetch`, so the real Octokit (routes, pagination, errors) and the real
 * adapter are exercised. Never imported from src/. Unknown routes answer 500 so a test cannot pass by accident.
 */
import { getOctokit } from '@actions/github';

export const BOT = 'github-actions[bot]';

export interface ApiItem {
  number: number;
  pr: boolean;
  login: string;
  type: string;
  association: string;
  body: string;
  state: 'open' | 'closed';
  closedBy: string | null;
  createdAt: string;
  updatedAt: string;
  labels: string[];
}
export interface ApiComment { id: number; issue: number; login: string; type: string; body: string }

export class TestDoubleGitHubApi {
  items = new Map<number, ApiItem>();
  comments: ApiComment[] = [];
  files = new Map<string, string>();
  requests: string[] = [];
  /** Each login's merged pull requests: the stars of the project, or its name, stars and who merged. */
  mergedElsewhere = new Map<string, Array<number | { project: string; stars: number; by?: string }>>();
  /** What GitHub reports as left of the hourly allowance, before this request. */
  requestsLeft: number | null = null;
  searches: string[] = [];
  /** Return a status to make a request fail. */
  failWhen: (method: string, path: string) => number | null = () => null;
  /** Called before each request is served, to simulate something happening at the same moment. */
  before: (method: string, path: string) => void = () => {};
  private labels = new Set<string>();
  private nextId = 1;
  constructor(readonly repo: string, readonly now: () => Date) {}

  add(i: Partial<ApiItem> & { number: number }): ApiItem {
    const createdAt = i.createdAt ?? this.now().toISOString();
    const item: ApiItem = {
      pr: false, login: 'octocat', type: 'User', association: 'NONE', body: '', state: 'open', closedBy: null,
      createdAt, updatedAt: createdAt, labels: [], ...i,
    };
    this.items.set(item.number, item);
    return item;
  }
  comment(issue: number, body: string, login = BOT, type = 'Bot'): ApiComment {
    const c = { id: this.nextId++, issue, login, type, body };
    this.comments.push(c);
    return c;
  }
  botComments(issue: number): string[] {
    return this.comments.filter((c) => c.issue === issue && c.login === BOT).map((c) => c.body);
  }
  octokit(): ReturnType<typeof getOctokit> {
    return getOctokit('test-token', { request: { fetch: this.fetch } });
  }

  private json(i: ApiItem, list: boolean) {
    return {
      number: i.number, state: i.state, body: i.body, created_at: i.createdAt, author_association: i.association,
      user: { login: i.login, type: i.type }, labels: i.labels.map((name) => ({ name })),
      ...(i.pr ? { pull_request: {} } : {}),
      ...(list ? {} : { closed_by: i.closedBy ? { login: i.closedBy } : null }),
    };
  }

  private fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const q = url.searchParams;
    const path = decodeURIComponent(url.pathname).replace(`/repos/${this.repo}`, '');
    this.requests.push(`${method} ${path}`);
    this.before(method, path);
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (this.requestsLeft !== null) this.requestsLeft--;
    const quota: Record<string, string> = this.requestsLeft === null ? {} : { 'x-ratelimit-remaining': String(this.requestsLeft), 'x-ratelimit-resource': 'core' };
    const reply = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
      new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...quota, ...headers } });
    const fail = this.failWhen(method, path);
    if (fail) return reply({ message: 'made to fail' }, fail);
    const page = (rows: unknown[]) => {
      const per = Number(q.get('per_page') ?? 30);
      const n = Number(q.get('page') ?? 1);
      const next = new URL(url);
      next.searchParams.set('page', String(n + 1));
      return reply(rows.slice((n - 1) * per, n * per), 200, n * per < rows.length ? { link: `<${next.href}>; rel="next"` } : {});
    };

    if (method === 'POST' && path === '/graphql') {
      const query = String((body.variables as { q: string }).q);
      this.searches.push(query);
      const login = / author:(\S+)/.exec(query)![1]!.toLowerCase();
      return reply({ data: { search: { nodes: (this.mergedElsewhere.get(login) ?? []).map((m, i) => {
        const { project, stars, by } = typeof m === 'number' ? { project: `project/${i}`, stars: m, by: undefined } : m;
        return { mergedBy: { login: by ?? 'a-maintainer' }, repository: { nameWithOwner: project, stargazerCount: stars } };
      }) } } });
    }
    if (method === 'GET' && path === '') return reply({ default_branch: 'main' });
    if (method === 'GET' && path.startsWith('/contents/')) {
      const f = this.files.get(path.slice('/contents/'.length));
      return f === undefined ? reply({ message: 'Not Found' }, 404) : reply({ type: 'file', encoding: 'base64', content: Buffer.from(f).toString('base64') });
    }
    if (method === 'GET' && path === '/issues') {
      const state = q.get('state') ?? 'open';
      const label = q.get('labels');
      const rows = [...this.items.values()]
        .filter((i) => state === 'all' || i.state === state)
        .filter((i) => !label || i.labels.includes(label))
        .filter((i) => !q.get('creator') || i.login.toLowerCase() === q.get('creator')!.toLowerCase())
        .filter((i) => !q.get('since') || i.updatedAt >= q.get('since')!)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number);
      return page(rows.map((i) => this.json(i, true)));
    }
    if (method === 'POST' && path === '/labels') {
      if (this.labels.has(String(body.name))) return reply({ message: 'already_exists' }, 422);
      this.labels.add(String(body.name));
      return reply({}, 201);
    }
    let m = /^\/issues\/comments\/(\d+)$/.exec(path);
    if (m && method === 'PATCH') {
      this.comments.find((c) => c.id === Number(m![1]))!.body = String(body.body);
      return reply({});
    }
    if (m && method === 'DELETE') {
      const known = this.comments.some((c) => c.id === Number(m![1]));
      this.comments = this.comments.filter((c) => c.id !== Number(m![1]));
      return known ? reply(null, 204) : reply({ message: 'Not Found' }, 404);
    }
    m = /^\/issues\/(\d+)(\/comments|\/labels(?:\/(.+))?)?$/.exec(path);
    const item = m && this.items.get(Number(m[1]));
    if (m && item) {
      if (!m[2] && method === 'GET') return reply(this.json(item, false));
      if (!m[2] && method === 'PATCH') {
        item.state = body.state as 'open' | 'closed';
        item.closedBy = item.state === 'closed' ? BOT : null;
        return reply({});
      }
      if (m[2] === '/comments' && method === 'GET') {
        return page(this.comments.filter((c) => c.issue === item.number).map((c) => ({ id: c.id, body: c.body, user: { login: c.login, type: c.type } })));
      }
      if (m[2] === '/comments' && method === 'POST') return reply(this.comment(item.number, String(body.body)), 201);
      if (m[2] === '/labels' && method === 'POST') {
        for (const l of body.labels as string[]) if (!item.labels.includes(l)) item.labels.push(l);
        return reply([]);
      }
      if (m[3] && method === 'DELETE') {
        item.labels = item.labels.filter((l) => l !== m![3]);
        return reply([]);
      }
    }
    return reply({ message: `no such route in the test double: ${method} ${path}` }, 500);
  };
}
