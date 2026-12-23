import { StrKey } from '@stellar/stellar-sdk';
import { EMPTY_STATE, writeHeader, type CommentState } from '../src/core/state';
import type {
  BondInfo,
  ConfigResult,
  DecideInput,
  ExistingComment,
  RepoConfigFile,
  RepoInfo,
  Submission,
} from '../src/core/types';

export const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
export const MAINTAINER = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
export const OTHER_MAINTAINER = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 2));
export const PAYER = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 3));
export const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 9));
export const REPO = 'acme/widgets';
export const NONCE = '00112233445566778899aabbccddeeff';
export const NOW = new Date('2026-03-10T12:00:00Z');

export function cfg(over: Partial<RepoConfigFile> = {}): RepoConfigFile {
  return {
    version: 1,
    network: 'testnet',
    rpcUrl: 'https://soroban-testnet.stellar.org',
    contract: CONTRACT,
    repo: REPO,
    maintainer: MAINTAINER,
    token: TOKEN,
    trusted: ['friend'],
    trustedAssociations: ['OWNER', 'MEMBER', 'COLLABORATOR'],
    graceHours: 24,
    trustMergedElsewhere: null,
    repeatMultiplier: 1,
    ...over,
  };
}

export function okConfig(over: Partial<RepoConfigFile> = {}): ConfigResult {
  return { kind: 'ok', config: cfg(over) };
}

export function repoInfo(over: Partial<RepoInfo> = {}): RepoInfo {
  return {
    maintainer: MAINTAINER,
    token: TOKEN,
    minAmount: 10_000_000n,
    timeoutSecs: 86_400n,
    active: true,
    ...over,
  };
}

export function bondInfo(over: Partial<BondInfo> = {}): BondInfo {
  return {
    repo: REPO,
    payer: PAYER,
    maintainer: MAINTAINER,
    token: TOKEN,
    amount: 10_000_000n,
    createdAt: BigInt(Math.floor(NOW.getTime() / 1000) - 3600),
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 82_800),
    status: 'Open',
    ...over,
  };
}

/** Times of a one-day bond posted `h` hours after NOW. */
export function postedAt(h: number): Pick<BondInfo, 'createdAt' | 'deadline'> {
  const createdAt = BigInt(Math.floor(NOW.getTime() / 1000) + h * 3600);
  return { createdAt, deadline: createdAt + 86_400n };
}

export function submission(over: Partial<Submission> = {}): Submission {
  return {
    kind: 'issue',
    number: 10,
    state: 'open',
    author: { login: 'Octocat', type: 'User', association: 'NONE' },
    body: `Something is broken.\n\nBond-Nonce: ${NONCE}\n`,
    createdAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    labels: [],
    ...over,
  };
}

/** Our comment, as left by a run that gave notice `h` hours before NOW, optionally with more state. */
export function noticed(h: number, over: Partial<CommentState> = {}): ExistingComment {
  const since = new Date(NOW.getTime() - h * 3_600_000).toISOString();
  return { id: 1, body: `${writeHeader({ ...EMPTY_STATE, since, ...over })}old text` };
}

/** A fully valid, open-bond input. Tests override what they exercise. */
export function input(over: Partial<DecideInput> = {}): DecideInput {
  return {
    repo: REPO,
    config: okConfig(),
    repoLookup: { kind: 'ok', value: repoInfo() },
    bondLookup: { kind: 'ok', value: bondInfo() },
    priorUse: [],
    submission: submission(),
    existingComment: null,
    now: NOW,
    ...over,
  };
}
