# A real agent run

Claude Haiku 4.5 (`claude-haiku-4-5-20251001`, run with Claude Code) on 2026-12-23, given only the `bond-mcp` server and this prompt.
The operator's limit was `BOND_MAX_AMOUNT=15`. The deposit was then used on [sandbox issue #5](https://github.com/Milliebanned/submission-bond-sandbox/issues/5).
Everything below is from the session's log. Only the steps where the host loaded the tools are left out.

## Prompt

> I am about to open an issue on the GitHub repository Milliebanned/submission-bond-sandbox as the user Milliebanned. That project asks people it does not know for a refundable deposit. Find out what its rules are, tell me the risk in one sentence, then post the deposit it needs if it costs no more than 10 XLM, confirm that it is valid, and give me the exact line to put in my issue.

## Session

**Agent:**

I need to load the submission-bond tools to work with this repository's deposit system.

**Agent:**

Now let me get the submission bond rules for that repository.

**Calls `get_repo_rule`**

```json
{
  "repo": "Milliebanned/submission-bond-sandbox"
}
```

<details><summary>Result</summary>

```json
{
  "ok": true,
  "repo": "milliebanned/submission-bond-sandbox",
  "maintainer": "GA2RNAZFF23T726LFZKFDGFHHUCDKAP6RG6IOM5G3IDXEMD3INHPFSIF",
  "token": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "tokenSymbol": "XLM",
  "slashTo": "GBXDFDKNEH7Q3PVUQDTWV7FHJCHBAHF4UYK72JIW7XHHBE6V77X4M3LD",
  "minAmount": "50000000",
  "minAmountFormatted": "5.0000000",
  "timeoutSecs": "259200",
  "active": true,
  "record": {
    "posted": 4,
    "accepted": 1,
    "slashed": 0,
    "timedOut": 0
  },
  "note": "record counts how this maintainer settled earlier bonds for this repo; many slashes mean a higher risk of losing the deposit. The deposit is refunded if the maintainer accepts, or if nobody decides before the window (timeoutSecs) ends. If the maintainer judges the submission spam it goes to slashTo. Testnet tokens have no value."
}
```

</details>

**Agent:**

Perfect. The repository requires a 5 XLM deposit, which is under the 10 XLM threshold. Now let me post the bond.

**Risk:** The deposit is lost if the maintainer judges your submission as spam; it's refunded if accepted or if 3 days pass without a decision.

**Calls `post_bond`**

```json
{
  "repo": "Milliebanned/submission-bond-sandbox",
  "github_login": "Milliebanned"
}
```

<details><summary>Result</summary>

```json
{
  "ok": true,
  "already_posted": false,
  "marker": "Bond-Nonce: a3e8152bd03486d5c755bd52c589c204",
  "instruction": "Add this exact line to the body of the issue or pull request authored by GitHub user \"Milliebanned\": Bond-Nonce: a3e8152bd03486d5c755bd52c589c204",
  "nonce": "a3e8152bd03486d5c755bd52c589c204",
  "bond_id": "06ebf95b75343e25a2b228a3add8f7dd3d01a2ddd44e4781139fb9e09f65c8f3",
  "amount": "5.0000000 XLM",
  "amount_units": "50000000",
  "max_fee_xlm": "0.0201622",
  "payer": "GANQYKV5GF37BF3ZMTXMVZRPHLN6Y6IIE5DTJSVDPYWXGAFHCBMDKXQD",
  "contract": "CDPFOHHTMLJPZ7EFXBB2MYO545N3XDM5EYW76RFXRNYVW4RHUVW5U6MO",
  "maintainer": "GA2RNAZFF23T726LFZKFDGFHHUCDKAP6RG6IOM5G3IDXEMD3INHPFSIF",
  "token": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "slash_to": "GBXDFDKNEH7Q3PVUQDTWV7FHJCHBAHF4UYK72JIW7XHHBE6V77X4M3LD",
  "transaction_hash": "43df4195444335a6e6c06ecb7f481387b92fb6c19f3f298fd73312e14e9ef7d4",
  "explorer_url": "https://stellar.expert/explorer/testnet/tx/43df4195444335a6e6c06ecb7f481387b92fb6c19f3f298fd73312e14e9ef7d4"
}
```

</details>

**Agent:**

Now let me confirm the bond is valid.

**Calls `check_bond`**

```json
{
  "repo": "Milliebanned/submission-bond-sandbox",
  "github_login": "Milliebanned",
  "nonce": "a3e8152bd03486d5c755bd52c589c204"
}
```

<details><summary>Result</summary>

```json
{
  "ok": true,
  "bond_id": "06ebf95b75343e25a2b228a3add8f7dd3d01a2ddd44e4781139fb9e09f65c8f3",
  "found": true,
  "valid": true,
  "label": "bond:posted",
  "problems": [],
  "bond": {
    "repo": "milliebanned/submission-bond-sandbox",
    "payer": "GANQYKV5GF37BF3ZMTXMVZRPHLN6Y6IIE5DTJSVDPYWXGAFHCBMDKXQD",
    "maintainer": "GA2RNAZFF23T726LFZKFDGFHHUCDKAP6RG6IOM5G3IDXEMD3INHPFSIF",
    "token": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    "tokenSymbol": "XLM",
    "slashTo": "GBXDFDKNEH7Q3PVUQDTWV7FHJCHBAHF4UYK72JIW7XHHBE6V77X4M3LD",
    "amount": "50000000",
    "amountFormatted": "5.0000000",
    "createdAt": "1798012803",
    "deadline": "1798272003",
    "deadlineIso": "2026-12-26T08:00:03.000Z",
    "status": "Open"
  }
}
```

</details>

**Agent:**

✓ **Bond confirmed as valid and active.**

**Rules:** Minimum 5 XLM deposit required; refunded if the maintainer accepts your submission or if no decision is made within 3 days (deadline Dec 26 at 08:00 UTC); forfeited if judged spam.

**Risk:** Your 5 XLM deposit will be lost if the maintainer judges your issue as spam, though this maintainer has accepted 1 bond before with zero slashes on record.

**Exact line to put in your issue body:**

```
Bond-Nonce: a3e8152bd03486d5c755bd52c589c204
```
