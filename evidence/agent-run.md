# A real agent run

Claude Haiku 4.5 (`claude-haiku-4-5-20251001`, run with Claude Code) on 2026-12-23, given only the `bond-mcp` server (now called `arrabon-mcp`) and this prompt.
The operator's limit was `BOND_MAX_AMOUNT=15`. The deposit was then used on [sandbox pull request #7](https://github.com/Milliebanned/submission-bond-sandbox/pull/7): we pasted the agent's line into the description, and later accepted it.
Everything below is from the session's log. Only the steps where the host loaded the tools are left out.

## Prompt

> I opened pull request #7 on the GitHub repository Milliebanned/submission-bond-sandbox as the user Milliebanned, and its bot asks for a refundable deposit. Find out what the rules are, tell me the risk in one sentence, then post the deposit if it costs no more than 10 XLM, confirm that it is valid, and give me the exact line to put in the description.

## Session

**Agent:**

I'll help you with the submission bond for PR #7. Let me first load the submission-bond tools and then check the rules.

**Agent:**

Now let me check the repo rules for Milliebanned/submission-bond-sandbox.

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
  "minAmount": "50000000",
  "minAmountFormatted": "5.0000000",
  "timeoutSecs": "259200",
  "active": true,
  "record": {
    "posted": 0,
    "accepted": 0,
    "slashed": 0,
    "timedOut": 0
  },
  "if_slashed": "If the maintainer marks it as spam, the deposit is locked in the contract for good. Nobody receives it.",
  "note": "record counts how this maintainer settled earlier bonds for this repo; many slashes mean a higher risk of losing the deposit. The deposit is refunded if the maintainer accepts, or if nobody decides before the window (timeoutSecs) ends. Testnet tokens have no value."
}
```

</details>

**Agent:**

Perfect! The repo requires a minimum deposit of **5 XLM**. Since this is under your 10 XLM limit, I'll proceed.

**Risk in one sentence:** If the maintainer marks it as spam, the 5 XLM deposit is locked in the contract forever and cannot be recovered.

Now let me post the bond:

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
  "marker": "Bond-Nonce: 3f7fbe1159fafc6e03b1aa5cc40b075d",
  "instruction": "Add this exact line to the body of the issue or pull request authored by GitHub user \"Milliebanned\": Bond-Nonce: 3f7fbe1159fafc6e03b1aa5cc40b075d",
  "nonce": "3f7fbe1159fafc6e03b1aa5cc40b075d",
  "bond_id": "b0a19019efc9934ab152dec7260eeb59e47a1dd3aa4bae35adee6d149e741265",
  "amount": "5.0000000 XLM",
  "amount_units": "50000000",
  "max_fee_xlm": "0.0515242",
  "payer": "GANQYKV5GF37BF3ZMTXMVZRPHLN6Y6IIE5DTJSVDPYWXGAFHCBMDKXQD",
  "contract": "CDFBEUYYQXUOTFPMZX2JE3K3W24DQV5KXUWJAPGDU3QWGGJCUBOA4I5F",
  "maintainer": "GA2RNAZFF23T726LFZKFDGFHHUCDKAP6RG6IOM5G3IDXEMD3INHPFSIF",
  "token": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "if_slashed": "If the maintainer marks it as spam, the deposit is locked in the contract for good. Nobody receives it.",
  "transaction_hash": "33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344",
  "explorer_url": "https://stellar.expert/explorer/testnet/tx/33cf4a196f335bede588522a5af044b3a13c382e406d70d99875c114f6ab5344"
}
```

</details>

**Agent:**

Excellent! Now let me verify the bond is valid:

**Calls `check_bond`**

```json
{
  "repo": "Milliebanned/submission-bond-sandbox",
  "github_login": "Milliebanned",
  "nonce": "3f7fbe1159fafc6e03b1aa5cc40b075d"
}
```

<details><summary>Result</summary>

```json
{
  "ok": true,
  "bond_id": "b0a19019efc9934ab152dec7260eeb59e47a1dd3aa4bae35adee6d149e741265",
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
    "amount": "50000000",
    "amountFormatted": "5.0000000",
    "createdAt": "1798016048",
    "deadline": "1798275248",
    "deadlineIso": "2026-12-26T08:54:08.000Z",
    "status": "Open"
  },
  "if_slashed": "If the maintainer marks it as spam, the deposit is locked in the contract for good. Nobody receives it."
}
```

</details>

**Agent:**

Perfect! ✓ The bond is valid and confirmed.

**Here's the exact line to add to your PR #7 description:**

```
Bond-Nonce: 3f7fbe1159fafc6e03b1aa5cc40b075d
```

**Summary:**
- **Deposit:** 5 XLM (Stellar testnet)
- **Status:** Open and valid
- **Decision deadline:** December 26, 2026 at 08:54 UTC (3 days from now)
- **What happens:** The maintainer will accept or reject your PR. If accepted or no decision is made within 3 days, your 5 XLM is refunded.
