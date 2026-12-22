import { Account, Contract, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { decodeBond, decodeRepo } from '../core/decode';
import type { BondInfo, ChainResult, RepoInfo } from '../core/types';
import type { ChainReader } from './ports';

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const CONTRACT_ERROR = /Error\(Contract, #(\d+)\)/;
const ERR_REPO_NOT_FOUND = 2;
const ERR_BOND_NOT_FOUND = 4;

/**
 * Turn a simulation response into either the contract's native return value, a typed contract error code,
 * or an infrastructure error. Pure given the response, so it is tested with real SDK objects.
 */
export type SimOutcome =
  | { kind: 'value'; native: unknown }
  | { kind: 'contract_error'; code: number }
  | { kind: 'error'; message: string };

export function interpretSimulation(sim: rpc.Api.SimulateTransactionResponse): SimOutcome {
  if (rpc.Api.isSimulationError(sim)) {
    const m = CONTRACT_ERROR.exec(sim.error);
    if (m && m[1]) return { kind: 'contract_error', code: Number(m[1]) };
    return { kind: 'error', message: `simulation failed: ${sim.error.split('\n')[0]}` };
  }
  if (rpc.Api.isSimulationRestore(sim)) {
    return {
      kind: 'error',
      message: 'ledger entry is archived and needs a restore transaction (call bump_bond/bump_repo or restore it) before it can be read',
    };
  }
  if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
    try {
      return { kind: 'value', native: scValToNative(sim.result.retval) };
    } catch (e) {
      return { kind: 'error', message: `could not decode return value: ${(e as Error).message}` };
    }
  }
  return { kind: 'error', message: 'simulation returned no result' };
}

export function toResult<T>(outcome: SimOutcome, notFoundCode: number, decode: (n: unknown) => T): ChainResult<T> {
  switch (outcome.kind) {
    case 'value':
      try {
        return { kind: 'ok', value: decode(outcome.native) };
      } catch (e) {
        return { kind: 'error', message: (e as Error).message };
      }
    case 'contract_error':
      return outcome.code === notFoundCode
        ? { kind: 'not_found' }
        : { kind: 'error', message: `contract error #${outcome.code}` };
    default:
      return { kind: 'error', message: outcome.message };
  }
}

export interface ChainOptions {
  rpcUrl: string;
  contract: string;
  passphrase?: string;
  timeoutMs?: number;
  attempts?: number;
}

/**
 * Reads the contract through Soroban RPC `simulateTransaction`. Nothing is signed or submitted, and the
 * source account is the all-zero public key, so no secret key is ever involved.
 */
export class SorobanChainReader implements ChainReader {
  private readonly server: rpc.Server;
  private readonly contract: Contract;
  private readonly passphrase: string;
  private readonly timeoutMs: number;
  private readonly attempts: number;

  constructor(opts: ChainOptions) {
    if (!StrKey.isValidContract(opts.contract)) throw new Error(`invalid contract address: ${opts.contract}`);
    const url = new URL(opts.rpcUrl);
    this.server = new rpc.Server(opts.rpcUrl, { allowHttp: url.protocol === 'http:' });
    this.contract = new Contract(opts.contract);
    this.passphrase = opts.passphrase ?? TESTNET_PASSPHRASE;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.attempts = opts.attempts ?? 3;
  }

  private async simulate(method: string, ...args: xdr.ScVal[]): Promise<SimOutcome> {
    const source = new Account(StrKey.encodeEd25519PublicKey(Buffer.alloc(32)), '0');
    const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: this.passphrase })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    let last = 'unknown error';
    for (let i = 0; i < this.attempts; i++) {
      try {
        const sim = await withTimeout(this.server.simulateTransaction(tx), this.timeoutMs);
        return interpretSimulation(sim);
      } catch (e) {
        last = (e as Error).message || String(e);
        if (i < this.attempts - 1) await sleep(500 * 2 ** i);
      }
    }
    return { kind: 'error', message: `RPC request failed after ${this.attempts} attempts: ${last}` };
  }

  /** Rules are keyed by (repo, maintainer); the repo name is always sent lowercase (SPEC section 3). */
  async getRepo(repo: string, maintainer: string): Promise<ChainResult<RepoInfo>> {
    if (!StrKey.isValidEd25519PublicKey(maintainer)) return { kind: 'error', message: 'invalid maintainer address' };
    const out = await this.simulate(
      'get_repo',
      nativeToScVal(repo.toLowerCase(), { type: 'string' }),
      nativeToScVal(maintainer, { type: 'address' }),
    );
    return toResult(out, ERR_REPO_NOT_FOUND, decodeRepo);
  }

  async getBond(bondIdHex: string): Promise<ChainResult<BondInfo>> {
    if (!/^[0-9a-f]{64}$/.test(bondIdHex)) return { kind: 'error', message: 'bond id must be 64 hex characters' };
    const out = await this.simulate('get_bond', xdr.ScVal.scvBytes(Buffer.from(bondIdHex, 'hex')));
    return toResult(out, ERR_BOND_NOT_FOUND, decodeBond);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
