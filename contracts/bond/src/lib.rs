//! Submission Bond: a refundable deposit that open-source maintainers can require
//! from unknown submitters (human or AI agent) before reading an issue or pull request.
//!
//! Lifecycle of one bond:
//!
//! ```text
//!   post_bond ──► Open ──┬─ accept        (before deadline, maintainer)  ► refund to payer
//!                        ├─ slash         (before deadline, maintainer)  ► deposit to maintainer
//!                        └─ claim_timeout (at/after deadline, anyone)    ► refund to payer
//! ```
//!
//! Design rules, each covered by a test in `test.rs`:
//! * The maintainer can only decide *before* the deadline. After it, the only possible
//!   outcome is a refund, so ignoring submissions can never make the maintainer money.
//! * The maintainer address and token are copied into the bond when it is posted,
//!   so later config changes cannot touch bonds that are already open.
//! * A bond is identified by a 32-byte id chosen by the payer. Reusing an id fails.
//! * The contract holds funds only while a bond is `Open`. It never holds a balance
//!   that belongs to nobody.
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
/// A bond entry must outlive its decision window plus time to settle, so on every touch it is
/// extended to "ledgers until the deadline + this margin" (2 days). Sizing it per bond keeps
/// the rent a payer pays proportional to the window they chose; a flat 60-day extension
/// measured at roughly 160 XLM of rent on testnet.
const SETTLE_MARGIN_LEDGERS: u32 = 34_560;
/// Repo rules are extended to about 8 days. They are small and `bump_repo` is open to anyone.
/// The threshold must stay above the network's minimum persistent lifetime (testnet: a new
/// entry starts at 120,960 ledgers, about 7 days), otherwise a fresh entry would never be
/// extended.
const REPO_TTL_EXTEND_TO: u32 = 138_240;
const REPO_TTL_THRESHOLD: u32 = 129_600;

/// Shortest allowed decision window, in seconds.
pub const MIN_TIMEOUT_SECS: u64 = 60;
/// Longest allowed decision window: 30 days.
pub const MAX_TIMEOUT_SECS: u64 = 30 * 24 * 60 * 60;
/// `owner/repo` length limits.
pub const MIN_REPO_LEN: u32 = 3;
pub const MAX_REPO_LEN: u32 = 100;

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
}

/// Per-repo rules set by the maintainer.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RepoConfig {
    pub maintainer: Address,
    /// Token contract used for bonds (a Stellar Asset Contract such as USDC).
    pub token: Address,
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
    pub amount: i128,
    pub created_at: u64,
    pub deadline: u64,
    pub status: BondStatus,
}

#[contracttype]
enum DataKey {
    Repo(String, Address),
    Bond(BytesN<32>),
}

#[contractevent(topics = ["repo_registered"])]
pub struct RepoRegistered {
    #[topic]
    pub repo: String,
    pub maintainer: Address,
    pub min_amount: i128,
    pub timeout_secs: u64,
}

#[contractevent(topics = ["repo_updated"])]
pub struct RepoUpdated {
    #[topic]
    pub repo: String,
    pub maintainer: Address,
    pub min_amount: i128,
    pub timeout_secs: u64,
    pub active: bool,
}

#[contractevent(topics = ["bond_posted"])]
pub struct BondPosted {
    #[topic]
    pub bond_id: BytesN<32>,
    pub repo: String,
    pub payer: Address,
    pub amount: i128,
    pub deadline: u64,
}

#[contractevent(topics = ["bond_accepted"])]
pub struct BondAccepted {
    #[topic]
    pub bond_id: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
}

#[contractevent(topics = ["bond_slashed"])]
pub struct BondSlashed {
    #[topic]
    pub bond_id: BytesN<32>,
    pub payer: Address,
    pub maintainer: Address,
    pub amount: i128,
}

#[contractevent(topics = ["bond_timed_out"])]
pub struct BondTimedOut {
    #[topic]
    pub bond_id: BytesN<32>,
    pub payer: Address,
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
        let config = RepoConfig {
            maintainer: maintainer.clone(),
            token,
            min_amount,
            timeout_secs,
            active: true,
        };
        env.storage().persistent().set(&key, &config);
        Self::keep_repo_alive(&env, &key);
        RepoRegistered {
            repo,
            maintainer,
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
        config.min_amount = min_amount;
        config.timeout_secs = timeout_secs;
        config.active = active;
        env.storage().persistent().set(&key, &config);
        Self::keep_repo_alive(&env, &key);
        RepoUpdated {
            repo,
            maintainer,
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
        payer: Address,
        amount: i128,
        max_timeout_secs: u64,
    ) -> Result<(), Error> {
        payer.require_auth();
        let config: RepoConfig = env
            .storage()
            .persistent()
            .get(&DataKey::Repo(repo.clone(), maintainer.clone()))
            .ok_or(Error::RepoNotFound)?;
        if !config.active {
            return Err(Error::RepoInactive);
        }
        if config.token != token {
            return Err(Error::TokenMismatch);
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
            maintainer: config.maintainer,
            token: config.token.clone(),
            amount,
            created_at: now,
            deadline,
            status: BondStatus::Open,
        };

        // Record first, then move funds. Any failure reverts the whole call.
        env.storage().persistent().set(&key, &bond);
        Self::keep_bond_alive(&env, &key, bond.deadline);

        // The contract must really end up holding `amount`. A token that takes a fee, or that
        // reports success without moving funds, would leave the pool short for other bonds.
        let this = env.current_contract_address();
        let token_client = token::Client::new(&env, &config.token);
        let before = token_client.balance(&this);
        token_client.transfer(&payer, &this, &amount);
        if token_client.balance(&this) - before != amount {
            return Err(Error::UnsupportedToken);
        }

        BondPosted {
            bond_id,
            repo,
            payer,
            amount,
            deadline,
        }
        .publish(&env);
        Ok(())
    }

    /// The maintainer judges the submission worthwhile: the deposit goes back to the payer.
    /// Only possible before the deadline.
    pub fn accept(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let (key, mut bond) = Self::open_bond(&env, &bond_id)?;
        bond.maintainer.require_auth();
        Self::require_before_deadline(&env, &bond)?;
        bond.status = BondStatus::Accepted;
        env.storage().persistent().set(&key, &bond);
        Self::keep_bond_alive(&env, &key, bond.deadline);
        token::Client::new(&env, &bond.token).transfer(
            &env.current_contract_address(),
            &bond.payer,
            &bond.amount,
        );
        BondAccepted {
            bond_id,
            payer: bond.payer,
            amount: bond.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The maintainer judges the submission to be spam: the deposit goes to the maintainer.
    /// Only possible before the deadline.
    pub fn slash(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let (key, mut bond) = Self::open_bond(&env, &bond_id)?;
        bond.maintainer.require_auth();
        Self::require_before_deadline(&env, &bond)?;
        bond.status = BondStatus::Slashed;
        env.storage().persistent().set(&key, &bond);
        Self::keep_bond_alive(&env, &key, bond.deadline);
        token::Client::new(&env, &bond.token).transfer(
            &env.current_contract_address(),
            &bond.maintainer,
            &bond.amount,
        );
        BondSlashed {
            bond_id,
            payer: bond.payer,
            maintainer: bond.maintainer,
            amount: bond.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Nobody decided in time: the deposit goes back to the payer.
    /// Anyone may call this once the deadline has passed. No signature is needed
    /// because the money can only go to the payer.
    pub fn claim_timeout(env: Env, bond_id: BytesN<32>) -> Result<(), Error> {
        let (key, mut bond) = Self::open_bond(&env, &bond_id)?;
        if env.ledger().timestamp() < bond.deadline {
            return Err(Error::DecisionWindowStillOpen);
        }
        bond.status = BondStatus::TimedOut;
        env.storage().persistent().set(&key, &bond);
        Self::keep_bond_alive(&env, &key, bond.deadline);
        token::Client::new(&env, &bond.token).transfer(
            &env.current_contract_address(),
            &bond.payer,
            &bond.amount,
        );
        BondTimedOut {
            bond_id,
            payer: bond.payer,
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

    /// Read one bond.
    pub fn get_bond(env: Env, bond_id: BytesN<32>) -> Result<Bond, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Bond(bond_id))
            .ok_or(Error::BondNotFound)
    }

    /// Extend the storage lifetime of a bond or repo record. Anyone may call this;
    /// it only costs the caller fees. Testnet entries expire if nobody touches them.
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

    fn open_bond(env: &Env, bond_id: &BytesN<32>) -> Result<(DataKey, Bond), Error> {
        let key = DataKey::Bond(bond_id.clone());
        let bond: Bond = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::BondNotFound)?;
        if bond.status != BondStatus::Open {
            return Err(Error::BondNotOpen);
        }
        Ok((key, bond))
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
    /// entry already lives that long, so settling a bond late in its window costs no rent.
    fn keep_bond_alive(env: &Env, key: &DataKey, deadline: u64) {
        let secs_left = deadline.saturating_sub(env.ledger().timestamp());
        let ledgers_left = u32::try_from(secs_left / 5).unwrap_or(u32::MAX);
        let needed = ledgers_left.saturating_add(SETTLE_MARGIN_LEDGERS);
        env.storage().persistent().extend_ttl(key, needed, needed);
    }
}

#[cfg(test)]
mod test;
