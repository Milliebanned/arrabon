/** TEST DOUBLE. Used only by tests; never imported from src/. */
import type { BondInfo, ChainResult, RepoInfo } from '../../src/core/types';
import type { ChainReader } from '../../src/io/ports';

export class TestDoubleChain implements ChainReader {
  repos = new Map<string, RepoInfo>();
  bonds = new Map<string, BondInfo>();
  /** When set, every call returns this error (simulates RPC down). */
  down: string | null = null;
  repoCalls = 0;
  bondCalls = 0;

  /** Registered rules, keyed by `${repo}|${maintainer}` like the contract. */
  static key(repo: string, maintainer: string): string {
    return `${repo}|${maintainer}`;
  }
  lastRepoCall: { repo: string; maintainer: string } | null = null;

  async getRepo(repo: string, maintainer: string): Promise<ChainResult<RepoInfo>> {
    this.repoCalls++;
    this.lastRepoCall = { repo, maintainer };
    if (this.down) return { kind: 'error', message: this.down };
    const v = this.repos.get(TestDoubleChain.key(repo, maintainer));
    return v ? { kind: 'ok', value: v } : { kind: 'not_found' };
  }

  async getBond(id: string): Promise<ChainResult<BondInfo>> {
    this.bondCalls++;
    if (this.down) return { kind: 'error', message: this.down };
    const v = this.bonds.get(id);
    return v ? { kind: 'ok', value: v } : { kind: 'not_found' };
  }
}
