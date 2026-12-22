//! Submission Bond: a refundable deposit that open-source maintainers can require
//! from unknown submitters (human or AI agent) before reading an issue or pull request.
//!
//! Lifecycle of one bond:
//!
//! ```text
//!   post_bond ──► Open ──┬─ accept        (before deadline, maintainer)  ► refund to payer
//!                        ├─ slash         (before deadline, maintainer)  ► deposit to `slash_to`
//!                        └─ claim_timeout (at/after deadline, anyone)    ► refund to payer
//! ```
//!
//! Design rules:
//! * No decision pays the maintainer. A slashed deposit goes to `slash_to`, an address the
//!   maintainer declares in public and which cannot be the maintainer's own address. The
//!   contract cannot tell whether it is a second wallet of the same person, so the payer's
//!   signature pins it and every slash event names it.
//! * The maintainer can only decide *before* the deadline. After it, the only possible
//!   outcome is a refund, which anyone can trigger.
//! * All terms are copied into the bond when it is posted, so later rule changes cannot
//!   touch bonds that are already open.
//! * A bond is identified by a 32-byte id chosen by the payer. Reusing an id fails.
//! * The contract pays out exactly what it took in for each bond. Tokens sent to it directly,
//!   outside `post_bond`, belong to no bond and cannot be recovered.
//!
//! Repo ownership: the contract cannot prove who owns a GitHub repository. So a repo's
//! rules are stored under the pair (`owner/repo`, maintainer address). Two parties can
//! register the same name without colliding, and a payer always names the maintainer
//! and token they expect, so a squatter's registration can neither block the real
//! maintainer nor receive a deposit meant for them. The off-chain checker reads the
//! maintainer address and token from the repo's own `.github/submission-bond.json`.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, String,
};

/// Ledgers close about every 5 seconds.
///
/// A bond entry is extended to "ledgers until the deadline + this margin" (2 days), so the rent
/// a payer pays is proportional to the window. If an entry is archived anyway, the network
/// restores it when the next transaction touches it: it costs a fee, not the deposit.
const SETTLE_MARGIN_LEDGERS: u32 = 34_560;
/// Repo rules are kept alive for about 30 days after they were last used, and renewed once
/// fewer than about 25 days remain.
const REPO_TTL_EXTEND_TO: u32 = 518_400;
const REPO_TTL_THRESHOLD: u32 = 432_000;

/// Shortest allowed decision window, in seconds.
pub const MIN_TIMEOUT_SECS: u64 = 60;
/// Longest allowed decision window: 30 days.
pub const MAX_TIMEOUT_SECS: u64 = 30 * 24 * 60 * 60;
/// `owner/repo` length limits. GitHub allows up to 140 characters in total, but the name is part
/// of a storage key and the network caps those at 250 bytes: 128 is the most that fits.
pub const MIN_REPO_LEN: u32 = 3;
pub const MAX_REPO_LEN: u32 = 128;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    RepoAlreadyRegistered = 1,
    RepoNotFound = 2,
    BondAlreadyExists = 3,
    BondNotFound = 4,
    BondNotOpen = 5,
    AmountTooLow = 6,
    DecisionWindowClosed = 7,
    DecisionWindowStillOpen = 8,
    InvalidConfig = 9,
    RepoInactive = 10,
    TokenMismatch = 11,
    LockupTooLong = 12,
    UnsupportedToken = 13,
    SlashToMismatch = 14,
    RecipientCannotReceive = 15,
}

/// Per-repo rules set by the maintainer.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RepoConfig {
    pub maintainer: Address,
    /// Token contract used for bonds (a Stellar Asset Contract, e.g. native XLM).
    pub token: Address,
    /// Where slashed deposits go. Never the maintainer.
    pub slash_to: Address,
    /// Smallest accepted deposit, in the token's smallest unit.
    pub min_amount: i128,
    /// How long the maintainer has to decide, in seconds.
    pub timeout_secs: u64,
    /// When false, new bonds are refused. Existing bonds are unaffected.
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BondStatus {
    Open,
    Accepted,
    Slashed,
    TimedOut,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bond {
    pub repo: String,
    pub payer: Address,
    pub maintainer: Address,
    pub token: Address,
    pub slash_to: Address,
    pub amount: i128,
    pub created_at: u64,
    pub deadline: u64,
    pub status: BondStatus,
}

/// How one maintainer has treated the bonds posted to one repo. Public, so a submitter can
/// look before paying. `posted - accepted - slashed - timed_out` bonds are still open.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Record {
    pub posted: u32,
    pub accepted: u32,
    pub slashed: u32,
    pub timed_out: u32,
}

#[contracttype]
enum DataKey {
    Repo(String, Address),
    /// The name stays short: with a 128-character repo the key is close to the 250-byte cap.
    Stat(String, Address),
    Bond(BytesN<32>),
}

// Every event has the maintainer as a topic, so anyone can list one maintainer's decisions
// and see how often they slash and where the money went.

#[contractevent(topics = ["repo_registered"])]
pub struct RepoRegistered {
    #[topic]
    pub maintainer: Address,
    #[topic]
    pub repo: String,
    pub token: Address,
    pub slash_to: Address,
    pub min_amount: i128,
    pub timeout_secs: u64,
}

#[contractevent(topics = ["repo_updated"])]
pub struct RepoUpdated {
    #[topic]
    pub maintainer: Address,
    #[topic]
    pub repo: String,
    pub slash_to: Address,
    pub min_amount: i128,
    pub timeout_secs: u64,
    pub active: bool,
}

#[contractevent(topics = ["bond_posted"])]
pub struct BondPosted {
    #[topic]
    pub maintainer: Address,
    #[topic]
    pub bond_id: BytesN<32>,
    pub repo: String,
    pub payer: Address,
    pub token: Address,
    pub slash_to: Address,
    pub amount: i128,
    pub deadline: u64,
}

#[contractevent(topics = ["bond_accepted"])]
pub struct BondAccepted {
    #[topic]
    pub maintainer: Address,
    #[topic]
    pub bond_id: BytesN<32>,
    pub repo: String,
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
}

#[contractevent(topics = ["bond_slashed"])]
pub struct BondSlashed {
    #[topic]
    pub maintainer: Address,
    #[topic]
    pub bond_id: BytesN<32>,
    pub repo: String,
    pub payer: Address,
    pub token: Address,
    pub slash_to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["bond_timed_out"])]
pub struct BondTimedOut {
    #[topic]
    pub maintainer: Address,
    #[topic]
    pub bond_id: BytesN<32>,
    pub repo: String,
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
}

#[contract]
pub struct SubmissionBond;

#[contractimpl]
impl SubmissionBond {
    /// Register a repository and the rules for bonds posted against it.
    /// Requires the maintainer's signature. Rules are stored under (repo, maintainer),
    /// so registering a name someone else already used does not collide with them.
    pub fn register_repo(
        env: Env,
        repo: String,
        maintainer: Address,
        token: Address,
        slash_to: Address,
        min_amount: i128,
        timeout_secs: u64,
    ) -> Result<(), Error> {
        maintainer.require_auth();
        Self::check_repo_name(&repo)?;
        Self::check_rules(min_amount, timeout_secs)?;
        let key = DataKey::Repo(repo.clone(), maintainer.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::RepoAlreadyRegistered);
        }
        Self::check_slash_to(&env, &maintainer, &token, &slash_to)?;
        let config = RepoConfig {
            maintainer: maintainer.clone(),
            token: token.clone(),
            slash_to: slash_to.clone(),
            min_amount,
            timeout_secs,
            active: true,
        };
        env.storage().persistent().set(&key, &config);
        Self::keep_repo_alive(&env, &key);
        RepoRegistered {
            maintainer,
            repo,
            token,
            slash_to,
            min_amount,
            timeout_secs,
        }
        .publish(&env);
        Ok(())
    }

    /// Change the rules for future bonds. Open bonds keep the terms they were posted under.
    /// The token cannot be changed: register a new repo entry instead.
    pub fn update_repo(
        env: Env,
        repo: String,
        maintainer: Address,
        slash_to: Address,
        min_amount: i128,
        timeout_secs: u64,
        active: bool,
    ) -> Result<(), Error> {
        maintainer.require_auth();
        Self::check_rules(min_amount, timeout_secs)?;
        let key = DataKey::Repo(repo.clone(), maintainer.clone());
        let mut config: RepoConfig = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RepoNotFound)?;
        Self::check_slash_to(&env, &maintainer, &config.token, &slash_to)?;
        config.slash_to = slash_to.clone();
        config.min_amount = min_amount;
        config.timeout_secs = timeout_secs;
        config.active = active;
        env.storage().persistent().set(&key, &config);
        Self::keep_repo_alive(&env, &key);
        RepoUpdated {
            maintainer,
            repo,
            slash_to,
            min_amount,
            timeout_secs,
            active,
        }
        .publish(&env);
        Ok(())
    }

    /// Lock a deposit for one submission. The payer signs and the funds move into the contract.
    ///
    /// The payer's signature covers every term they rely on:
    /// * `maintainer` and `repo`: whose rules apply (a squatter's entry cannot be substituted);
    /// * `token`: which asset moves (must equal the repo's token, so a hostile token cannot be swapped in);
    /// * `slash_to`: who gets the deposit if it is slashed;
    /// * `max_timeout_secs`: the longest lock-up they accept (the maintainer may raise the window
    ///   between simulation and inclusion).
    ///
    /// `bond_id` is chosen by the payer (the client uses a hash of repo, login and a nonce).
    #[allow(clippy::too_many_arguments)]
    pub fn post_bond(
        env: Env,
        bond_id: BytesN<32>,
        repo: String,
        maintainer: Address,
        token: Address,
        slash_to: Address,
        payer: Address,
        amount: i128,
        max_timeout_secs: u64,
    ) -> Result<(), Error> {
        payer.require_auth();
        let repo_key = DataKey::Repo(repo.clone(), maintainer.clone());
        let config: RepoConfig = env
            .storage()
            .persistent()
            .get(&repo_key)
            .ok_or(Error::RepoNotFound)?;
        if !config.active {
            return Err(Error::RepoInactive);
        }
        if config.token != token {
            return Err(Error::TokenMismatch);
        }
        if config.slash_to != slash_to {
            return Err(Error::SlashToMismatch);
        }
        if config.timeout_secs > max_timeout_secs {
            return Err(Error::LockupTooLong);
        }
        if amount < config.min_amount {
            return Err(Error::AmountTooLow);
        }
        let key = DataKey::Bond(bond_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::BondAlreadyExists);
        }

        let now = env.ledger().timestamp();
        let deadline = now + config.timeout_secs;
        let bond = Bond {
            repo: repo.clone(),
            payer: payer.clone(),
            maintainer: maintainer.clone(),
            token: token.clone(),
            slash_to: slash_to.clone(),
            amount,
            created_at: now,
            deadline,
            status: BondStatus::Open,
        };

        // Record first, then move funds. Any failure reverts the whole call.
        env.storage().persistent().set(&key, &bond);
        Self::keep_repo_alive(&env, &repo_key);
        Self::count(&env, &repo, &maintainer, BondStatus::Open);
        Self::keep_bond_alive(&env, &key, bond.deadline);

        // The contract must really end up holding `amount`. A token that takes a fee, or that
        // reports success without moving funds, would leave the pool short for other bonds.
        let this = env.current_contract_address();
        let token_client = token::Client::new(&env, &token);
        let before = token_client.balance(&this);
        token_client.transfer(&payer, &this, &amount);
        if token_client.balance(&this) - before != amount {
            return Err(Error::UnsupportedToken);
        }

        BondPosted {
            maintainer,
            bond_id,
            repo,
            payer,
            token,
            slash_to,
            amount,
            deadline,
        }
        .publish(&env);
        Ok(())
    }

    /// The maintainer judges the submission worthwhile: the deposit goes back to the payer.
    /// Only possible before the deadline.
    pub fn accept(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let bond = Self::open_bond(&env, &bond_id)?;
        bond.maintainer.require_auth();
        Self::require_before_deadline(&env, &bond)?;
        Self::settle(&env, &bond_id, &bond, BondStatus::Accepted, &bond.payer);
        BondAccepted {
            maintainer: bond.maintainer,
            bond_id,
            repo: bond.repo,
            payer: bond.payer,
            token: bond.token,
            amount: bond.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The maintainer judges the submission to be spam: the deposit goes to `slash_to`.
    /// Only possible before the deadline. The maintainer receives nothing.
    pub fn slash(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let bond = Self::open_bond(&env, &bond_id)?;
        bond.maintainer.require_auth();
        Self::require_before_deadline(&env, &bond)?;
        Self::settle(&env, &bond_id, &bond, BondStatus::Slashed, &bond.slash_to);
        BondSlashed {
            maintainer: bond.maintainer,
            bond_id,
            repo: bond.repo,
            payer: bond.payer,
            token: bond.token,
            slash_to: bond.slash_to,
            amount: bond.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Nobody decided in time: the deposit goes back to the payer.
    /// Anyone may call this once the deadline has passed. No signature is needed
    /// because the money can only go to the payer.
    pub fn claim_timeout(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let bond = Self::open_bond(&env, &bond_id)?;
        if env.ledger().timestamp() < bond.deadline {
            return Err(Error::DecisionWindowStillOpen);
        }
        Self::settle(&env, &bond_id, &bond, BondStatus::TimedOut, &bond.payer);
        BondTimedOut {
            maintainer: bond.maintainer,
            bond_id,
            repo: bond.repo,
            payer: bond.payer,
            token: bond.token,
            amount: bond.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Read a repo's rules.
    pub fn get_repo(env: Env, repo: String, maintainer: Address) -> Result<RepoConfig, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Repo(repo, maintainer))
            .ok_or(Error::RepoNotFound)
    }

    /// Read how many bonds were posted to a repo and how each was decided.
    /// All zero if nothing was ever posted.
    pub fn get_record(env: Env, repo: String, maintainer: Address) -> Record {
        env.storage()
            .persistent()
            .get(&DataKey::Stat(repo, maintainer))
            .unwrap_or_default()
    }

    /// Read one bond.
    pub fn get_bond(env: Env, bond_id: BytesN<32>) -> Result<Bond, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Bond(bond_id))
            .ok_or(Error::BondNotFound)
    }

    /// Extend the storage lifetime of a bond or repo record. Anyone may call this;
    /// it only costs the caller fees.
    pub fn bump_bond(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let key = DataKey::Bond(bond_id);
        let bond: Bond = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::BondNotFound)?;
        Self::keep_bond_alive(&env, &key, bond.deadline);
        Ok(())
    }

    pub fn bump_repo(env: Env, repo: String, maintainer: Address) -> Result<(), Error> {
        let key = DataKey::Repo(repo, maintainer);
        if !env.storage().persistent().has(&key) {
            return Err(Error::RepoNotFound);
        }
        Self::keep_repo_alive(&env, &key);
        Ok(())
    }
}

impl SubmissionBond {
    /// A repo name must be `owner/name` in one canonical spelling: lowercase ASCII letters,
    /// digits and `- _ .`, with exactly one `/` that is neither first nor last.
    /// GitHub treats names case-insensitively, so accepting `Acme/Widgets` and `acme/widgets`
    /// as two different repos would let a squatter shadow the real one.
    fn check_repo_name(repo: &String) -> Result<(), Error> {
        let len = repo.len();
        if !(MIN_REPO_LEN..=MAX_REPO_LEN).contains(&len) {
            return Err(Error::InvalidConfig);
        }
        let mut buf = [0u8; MAX_REPO_LEN as usize];
        let bytes = &mut buf[..len as usize];
        repo.copy_into_slice(bytes);

        let mut slashes = 0u32;
        for (i, b) in bytes.iter().enumerate() {
            match *b {
                b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {}
                b'/' => {
                    slashes += 1;
                    if i == 0 || i == bytes.len() - 1 {
                        return Err(Error::InvalidConfig);
                    }
                }
                _ => return Err(Error::InvalidConfig),
            }
        }
        if slashes != 1 {
            return Err(Error::InvalidConfig);
        }
        Ok(())
    }

    fn check_rules(min_amount: i128, timeout_secs: u64) -> Result<(), Error> {
        if min_amount <= 0 || !(MIN_TIMEOUT_SECS..=MAX_TIMEOUT_SECS).contains(&timeout_secs) {
            return Err(Error::InvalidConfig);
        }
        Ok(())
    }

    /// Slashing must not pay the maintainer, and must be able to succeed. Reading the balance
    /// fails if `token` is not a token contract or if `slash_to` has no trustline for it.
    fn check_slash_to(
        env: &Env,
        maintainer: &Address,
        token: &Address,
        slash_to: &Address,
    ) -> Result<(), Error> {
        if slash_to == maintainer || *slash_to == env.current_contract_address() {
            return Err(Error::InvalidConfig);
        }
        match token::Client::new(env, token).try_balance(slash_to) {
            Ok(Ok(_)) => Ok(()),
            _ => Err(Error::RecipientCannotReceive),
        }
    }

    fn open_bond(env: &Env, bond_id: &BytesN<32>) -> Result<Bond, Error> {
        let bond: Bond = env
            .storage()
            .persistent()
            .get(&DataKey::Bond(bond_id.clone()))
            .ok_or(Error::BondNotFound)?;
        if bond.status != BondStatus::Open {
            return Err(Error::BondNotOpen);
        }
        Ok(bond)
    }

    fn count(env: &Env, repo: &String, maintainer: &Address, what: BondStatus) {
        let key = DataKey::Stat(repo.clone(), maintainer.clone());
        let mut n: Record = env.storage().persistent().get(&key).unwrap_or_default();
        match what {
            BondStatus::Open => n.posted += 1,
            BondStatus::Accepted => n.accepted += 1,
            BondStatus::Slashed => n.slashed += 1,
            BondStatus::TimedOut => n.timed_out += 1,
        }
        env.storage().persistent().set(&key, &n);
        Self::keep_repo_alive(env, &key);
    }

    /// Record the final status, then pay the deposit out. The only place funds leave the contract.
    fn settle(env: &Env, bond_id: &BytesN<32>, bond: &Bond, status: BondStatus, to: &Address) {
        let done = Bond {
            status,
            ..bond.clone()
        };
        env.storage()
            .persistent()
            .set(&DataKey::Bond(bond_id.clone()), &done);
        Self::count(env, &bond.repo, &bond.maintainer, status);
        token::Client::new(env, &bond.token).transfer(
            &env.current_contract_address(),
            to,
            &bond.amount,
        );
    }

    fn require_before_deadline(env: &Env, bond: &Bond) -> Result<(), Error> {
        if env.ledger().timestamp() >= bond.deadline {
            return Err(Error::DecisionWindowClosed);
        }
        Ok(())
    }

    fn keep_repo_alive(env: &Env, key: &DataKey) {
        env.storage()
            .persistent()
            .extend_ttl(key, REPO_TTL_THRESHOLD, REPO_TTL_EXTEND_TO);
    }

    /// Extend a bond entry to cover its deadline plus the settle margin. Does nothing when the
    /// entry already lives that long.
    fn keep_bond_alive(env: &Env, key: &DataKey, deadline: u64) {
        let secs_left = deadline.saturating_sub(env.ledger().timestamp());
        let ledgers_left = u32::try_from(secs_left / 5).unwrap_or(u32::MAX);
        let needed = ledgers_left.saturating_add(SETTLE_MARGIN_LEDGERS);
        env.storage().persistent().extend_ttl(key, needed, needed);
    }
}

#[cfg(test)]
mod test;
