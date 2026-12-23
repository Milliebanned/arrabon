import type { CommentState } from './state';
import { writeHeader } from './state';
import type { BondInfo, RepoConfigFile, RepoInfo, RequiredReason, Status, Submission } from './types';

export const PROJECT_URL = 'https://github.com/Milliebanned/arrabon';

const SCALE = 10n ** 7n;

/** `15000000` -> `1.5`. Amounts are integers in the token's smallest unit, 7 decimals (SPEC section 1). */
export function formatAmount(units: bigint): string {
  const abs = units < 0n ? -units : units;
  const frac = (abs % SCALE).toString().padStart(7, '0').replace(/0+$/, '');
  return `${units < 0n ? '-' : ''}${abs / SCALE}${frac ? `.${frac}` : ''}`;
}

/** `259200` -> `3 days`. */
export function formatDuration(secs: bigint): string {
  for (const [size, name] of [[86_400n, 'day'], [3_600n, 'hour'], [60n, 'minute']] as const) {
    if (secs >= size && secs % size === 0n) return `${secs / size} ${name}${secs === size ? '' : 's'}`;
  }
  return `${secs} seconds`;
}

/** Everything a comment may contain. Free text written by the submitter must never be added here. */
export interface RenderContext {
  status: Status;
  reason?: string;
  submission: Submission;
  config: RepoConfigFile;
  repoInfo?: RepoInfo;
  bond?: BondInfo;
  /** The deposit this submission needs, at least the minimum. */
  amount?: bigint;
  bondId?: string;
  priorUse?: number[];
  /** Null when this item will not be closed for age. */
  graceDeadline?: Date | null;
  /** Written to the hidden header. */
  state: CommentState;
  /** True when the submission is closed now, or is being closed in this run. */
  isClosed: boolean;
  now: Date;
}

/** Native XLM as a token contract on testnet. */
export const TESTNET_XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
/** Circle's test USDC as a token contract on testnet. */
export const TESTNET_USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

const amountOf = (units: bigint, token: string): string =>
  `${formatAmount(units)} ${token === TESTNET_XLM ? 'testnet XLM' : token === TESTNET_USDC ? 'testnet USDC' : 'testnet tokens'}`;

const FOOTER =
  `\n\n---\n<sub>[Arrabon](${PROJECT_URL}) runs on Stellar testnet, where tokens have no monetary value. ` +
  'This comment is updated in place.</sub>';

const kindOf = (c: RenderContext): string => (c.submission.kind === 'pull_request' ? 'pull request' : 'issue');

function problem(c: RenderContext): string {
  switch (c.reason as RequiredReason | undefined) {
    case 'malformed_marker':
      return 'There is a `Bond-Nonce:` line in the description, but it is not valid. It must be alone on its line: `Bond-Nonce: ` followed by exactly 32 characters from 0-9 and a-f.';
    case 'bond_not_found':
      return `The description has a \`Bond-Nonce:\` line, but no deposit was found for it and the login \`${c.submission.author.login}\` (deposit id \`${c.bondId}\`). It may not be confirmed yet, the line may have a typo, or the deposit was made for another login.`;
    case 'wrong_repo':
      return 'The deposit in the description was made for a different repository.';
    case 'wrong_maintainer':
      return 'The deposit in the description was made to a different maintainer address than the one this repository uses now.';
    case 'nonce_reused':
      return `The deposit in the description already belongs to ${(c.priorUse ?? []).map((n) => `#${n}`).join(', ')}. One deposit covers one submission, so this one needs its own.`;
    case 'already_refunded':
      return 'The deposit in the description was already paid back because nobody answered in time, so it no longer covers anything. Post a new one and replace the line.';
    case 'too_old':
      return 'The deposit in the description was posted too long ago: less than half of its decision time is left, which is not enough for a maintainer to look at this. Post a new one and replace the line. The old one comes back to you when its time ends.';
    case 'amount_too_low':
      return `The deposit in the description is ${c.bond ? amountOf(c.bond.amount, c.config.token) : 'too small'}, and this submission needs ${amountOf(c.amount ?? 0n, c.config.token)}. Post one of that size and replace the line. The smaller one comes back to you when its decision time ends.`;
    default:
      return '';
  }
}

/** The configured help page, told which deposit this is about. All of these values are already public in the comment. */
function helpLink(helpUrl: string, params: Record<string, string>, section: string): string {
  const u = new URL(helpUrl);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (!u.hash) u.hash = section;
  return u.href;
}

function howTo(c: RenderContext): string {
  const { config, submission } = c;
  const more = c.repoInfo && c.amount && c.amount > c.repoInfo.minAmount ? formatAmount(c.amount) : null;
  const lines = ['**How to post it**', ''];
  if (config.helpUrl) lines.push(`**[Post the deposit in your browser](${helpLink(config.helpUrl, { repo: config.repo, login: submission.author.login, item: String(submission.number), ...(more ? { amount: more } : {}) }, 'post')})**`, '', 'Or use the command line (Node 22.12+, git):');
  else lines.push('With the command line (Node 22.12+, git):');
  const funding =
    config.token === TESTNET_XLM
      ? 'It also gets free testnet XLM from Stellar\'s faucet (Friendbot), which covers the deposit and fees.'
      : config.token === TESTNET_USDC
        ? 'It also gets free testnet XLM for fees and prepares the key to hold USDC. Get free testnet USDC from [Circle\'s faucet](https://faucet.circle.com): choose Stellar Testnet and paste the account that `setup` prints. Do that before the `post` step.'
        : `It also gets free testnet XLM for fees. You need the deposit token as well: \`${config.token}\`. If you cannot get that token, say so in a comment here and a maintainer can decide.`;
  lines.push(
    '',
    '```sh',
    `git clone ${PROJECT_URL} && cd arrabon/client && npm ci && npm run build`,
    `node dist/cli.js setup${config.token === TESTNET_XLM ? '' : ` --token ${config.token === TESTNET_USDC ? 'USDC' : config.token}`}`,
    `node dist/cli.js post --repo ${config.repo} --login ${submission.author.login}${more ? ` --amount ${more}` : ''}`,
    '```',
    '',
    `\`setup\` creates a new Stellar **testnet** key on your computer. ${funding} Never paste a secret key on GitHub.`,
    '',
    `You get one line back, \`Bond-Nonce: ...\`. Edit the **description** of this ${kindOf(c)} (not a comment) and add it on a line of its own.${submission.kind === 'pull_request' ? ' Then leave any comment here to have it checked right away.' : ''}`,
  );
  return lines.join('\n');
}

function requiredBody(c: RenderContext): string {
  const amount = c.repoInfo ? `**${amountOf(c.amount ?? c.repoInfo.minAmount, c.config.token)}**` : 'testnet tokens';
  const window = c.repoInfo ? ` within ${formatDuration(c.repoInfo.timeoutSecs)}` : '';
  const why = problem(c);
  const parts = [
    '### A small refundable deposit is needed',
    `Hi @${c.submission.author.login}, thanks for contributing. This repository asks people it does not know yet for a refundable deposit of ${amount} before their submission is reviewed.`,
    ...(c.repoInfo && c.amount && c.amount > c.repoInfo.minAmount
      ? [`The usual deposit is ${amountOf(c.repoInfo.minAmount, c.config.token)}. It is higher here because nobody has decided yet on earlier submissions of yours in this repository. It goes down as they are decided, and it never goes up after this notice.`]
      : []),
    ...(why ? [why] : []),
    [
      '- **You get it back** when a maintainer accepts this submission.',
      `- **If nobody decides${window}** of the deposit, it can only go back to you.`,
      '- **You lose it** only if a maintainer marks this submission as spam. That is their judgement, and there is no appeal. It is then locked in the contract for good: nobody receives it, including the maintainer.',
    ].join('\n'),
    howTo(c),
  ];
  if (c.isClosed) {
    parts.push(
      c.state.closed === 'grace_expired'
        ? '**Closed for now:** no deposit was linked in time. Add one and this reopens by itself, or a maintainer can reopen it without a deposit.'
        : 'This submission is closed. A maintainer can reopen it.',
    );
  } else if (c.graceDeadline) {
    parts.push(`Without a deposit this ${kindOf(c)} is closed automatically after **${c.graceDeadline.toISOString().slice(0, 16).replace('T', ' ')} UTC**.`);
  }
  return parts.join('\n\n');
}

function decisionWindow(bond: BondInfo, now: Date): string {
  const d = new Date(Number(bond.deadline) * 1000);
  const when = `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return now.getTime() >= d.getTime()
    ? `The decision window ended ${when}. The deposit can now only be refunded, and anyone can trigger that with \`claim_timeout\`.`
    : `A maintainer can accept it or mark it as spam until ${when}. After that the deposit can only be refunded.`;
}

/** How the people who run the project answer. Both ways need the maintainer's key, so a reader cannot act on it. */
function maintainerSteps(c: RenderContext): string {
  const yes = c.submission.kind === 'pull_request' ? 'merge it, or add the label `accepted`' : 'add the label `accepted`';
  return `\n\n**For maintainers.** Good work: ${yes}. Spam: add the label \`spam\`. Then run \`arrabon settle --repo ${c.config.repo}\`, which settles every decided submission at once.`;
}

function closedNote(c: RenderContext): string {
  return c.isClosed && c.state.closed ? ' This submission was closed earlier by the deposit check; a maintainer can reopen it.' : '';
}

function text(c: RenderContext): string | null {
  switch (c.status) {
    case 'required':
      if (c.reason === 'already_settled') {
        return (
          '### This deposit was settled before it was linked here\n\n' +
          `The deposit in the description (\`${c.bondId}\`) was already refunded when this check first saw it, so it cannot be linked automatically. ` +
          'If a maintainer settled it for this submission, nothing more is needed. If not, post a new deposit and replace the `Bond-Nonce:` line. This will not be closed automatically.'
        );
      }
      return requiredBody(c);
    case 'posted':
      return `### Deposit locked\n\nThe deposit (\`${c.bondId}\`, ${c.bond ? amountOf(c.bond.amount, c.bond.token) : '?'}) is locked for this submission. ${c.bond ? decisionWindow(c.bond, c.now) : ''}${closedNote(c)}${
        c.config.helpUrl && c.bondId ? `\n\n[See this deposit on Stellar](${helpLink(c.config.helpUrl, { bond: c.bondId }, 'check')}).` : ''
      }${c.bond && c.now.getTime() < Number(c.bond.deadline) * 1000 ? maintainerSteps(c) : ''}`;
    case 'accepted':
      return `### Deposit returned\n\nA maintainer accepted this submission and the deposit (\`${c.bondId}\`) was refunded.${closedNote(c)}`;
    case 'slashed':
      return `### Marked as spam\n\nA maintainer marked this submission as spam. The deposit (\`${c.bondId}\`) is locked in the contract for good: nobody received it, including the maintainer.${c.isClosed ? ' This submission is closed. A maintainer can reopen it.' : ''}`;
    case 'expired':
      return `### Time ran out, deposit returned\n\nNo maintainer decided in time, so the deposit (\`${c.bondId}\`) was refunded.${closedNote(c)}`;
    case 'exempt':
      return '### No deposit needed\n\nNo deposit is needed for this submission.';
    case 'paused':
      return '### Deposit check paused\n\nThis repository is not taking deposits at the moment, so none is needed for now.';
    case 'unprotected':
      return `### Deposit check inactive\n\n${
        c.reason === 'token_mismatch'
          ? `The token registered on-chain for \`${c.config.repo}\` differs from the one in the repository's config file`
          : `\`${c.config.repo}\` is not registered on the Arrabon contract under the maintainer address in its config file`
      }, so this repository is **not protected** and no deposit is required.`;
    default:
      return null;
  }
}

/** Body of the single bot comment for this submission, or null when no comment should exist for this status. */
export function renderComment(c: RenderContext): string | null {
  const t = text(c);
  return t === null ? null : writeHeader(c.state) + t + FOOTER;
}
