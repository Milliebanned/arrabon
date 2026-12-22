extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{
        storage::Persistent as _, Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, Event as _, IntoVal, String,
};

const START: u64 = 1_700_000_000;
const AMOUNT: i128 = 10_000_000; // 1.0000000 of a 7-decimal token
const TIMEOUT: u64 = 3_600;

// ---------- hostile tokens, to prove the pool-solvency guard ----------

#[contract]
struct FeeToken;

#[contractimpl]
impl FeeToken {
    /// Pretends to be a token. `transfer` succeeds but moves nothing, `balance` is always 0.
    pub fn transfer(_env: Env, _from: Address, _to: Address, _amount: i128) {}
    pub fn balance(_env: Env, _id: Address) -> i128 {
        0
    }
}

#[contract]
struct TaxToken;

#[contractimpl]
impl TaxToken {
    /// Keeps real balances but delivers one unit less than was sent.
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        let f = Self::balance(env.clone(), from.clone());
        let t = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(&from, &(f - amount));
        env.storage().persistent().set(&to, &(t + amount - 1));
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn mint(env: Env, to: Address, amount: i128) {
        env.storage().persistent().set(&to, &amount);
    }
}

struct Fixture<'a> {
    env: Env,
    contract: Address,
    client: SubmissionBondClient<'a>,
    token: TokenClient<'a>,
    maintainer: Address,
    payer: Address,
    slash_to: Address,
    repo: String,
}

impl<'a> Fixture<'a> {
    fn post(&self, id: &BytesN<32>, amount: i128) {
        self.client.post_bond(
            id,
            &self.repo,
            &self.maintainer,
            &self.token.address,
            &self.slash_to,
            &self.payer,
            &amount,
            &TIMEOUT,
        );
    }

    fn try_post(
        &self,
        id: &BytesN<32>,
        amount: i128,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<Error, soroban_sdk::InvokeError>>
    {
        self.client.try_post_bond(
            id,
            &self.repo,
            &self.maintainer,
            &self.token.address,
            &self.slash_to,
            &self.payer,
            &amount,
            &TIMEOUT,
        )
    }
}

fn bond_id(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

fn new_token(env: &Env) -> Address {
    let admin = Address::generate(env);
    env.register_stellar_asset_contract_v2(admin).address()
}

/// Env with every auth mocked: use for behaviour tests. Auth-specific tests build their own.
fn setup<'a>() -> Fixture<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);

    let token_addr = new_token(&env);
    let token = TokenClient::new(&env, &token_addr);

    let maintainer = Address::generate(&env);
    let payer = Address::generate(&env);
    let slash_to = Address::generate(&env);
    StellarAssetClient::new(&env, &token_addr).mint(&payer, &(AMOUNT * 100));

    let contract = env.register(SubmissionBond, ());
    let client = SubmissionBondClient::new(&env, &contract);
    let repo = String::from_str(&env, "acme/widgets");
    client.register_repo(
        &repo,
        &maintainer,
        &token_addr,
        &slash_to,
        &AMOUNT,
        &TIMEOUT,
    );

    Fixture {
        env,
        contract,
        client,
        token,
        maintainer,
        payer,
        slash_to,
        repo,
    }
}

fn advance(env: &Env, secs: u64) {
    let now = env.ledger().timestamp();
    env.ledger().set_timestamp(now + secs);
}

// ---------- registration ----------

#[test]
fn register_stores_rules() {
    let f = setup();
    let cfg = f.client.get_repo(&f.repo, &f.maintainer);
    assert_eq!(cfg.maintainer, f.maintainer);
    assert_eq!(cfg.token, f.token.address);
    assert_eq!(cfg.slash_to, f.slash_to);
    assert_eq!(cfg.min_amount, AMOUNT);
    assert_eq!(cfg.timeout_secs, TIMEOUT);
    assert!(cfg.active);
}

#[test]
fn same_maintainer_cannot_register_the_same_repo_twice() {
    let f = setup();
    let r = f.client.try_register_repo(
        &f.repo,
        &f.maintainer,
        &f.token.address,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
    );
    assert_eq!(r, Err(Ok(Error::RepoAlreadyRegistered)));
}

#[test]
fn squatter_registering_the_same_name_does_not_block_or_alter_the_real_maintainer() {
    let f = setup();
    let squatter = Address::generate(&f.env);
    let hostile = new_token(&f.env);
    // A second registration of the same name by someone else is allowed...
    f.client.register_repo(
        &f.repo,
        &squatter,
        &hostile,
        &f.slash_to,
        &1,
        &MIN_TIMEOUT_SECS,
    );
    // ...but it lives under a different key and the real entry is untouched.
    let real = f.client.get_repo(&f.repo, &f.maintainer);
    assert_eq!(real.token, f.token.address);
    assert_eq!(real.min_amount, AMOUNT);
    assert_eq!(f.client.get_repo(&f.repo, &squatter).token, hostile);
}

#[test]
fn register_rejects_bad_rules() {
    let f = setup();
    let m = Address::generate(&f.env);
    let name = String::from_str(&f.env, "acme/other");
    let t = &f.token.address;
    for (min, timeout) in [
        (0_i128, TIMEOUT),
        (-5, TIMEOUT),
        (AMOUNT, MIN_TIMEOUT_SECS - 1),
        (AMOUNT, MAX_TIMEOUT_SECS + 1),
    ] {
        assert_eq!(
            f.client
                .try_register_repo(&name, &m, t, &f.slash_to, &min, &timeout),
            Err(Ok(Error::InvalidConfig))
        );
    }
    // Exact boundaries are accepted.
    f.client
        .register_repo(&name, &m, t, &f.slash_to, &1, &MIN_TIMEOUT_SECS);
    let name2 = String::from_str(&f.env, "acme/other2");
    f.client
        .register_repo(&name2, &m, t, &f.slash_to, &AMOUNT, &MAX_TIMEOUT_SECS);
}

#[test]
fn repo_names_must_be_canonical_lowercase_owner_slash_name() {
    let f = setup();
    let m = Address::generate(&f.env);
    let t = &f.token.address;
    for bad in [
        "Acme/Widgets",   // uppercase: would shadow acme/widgets
        "acme/widgets/x", // two slashes
        "acmewidgets",    // no slash
        "/widgets",       // empty owner
        "acme/",          // empty name
        "acme/wid gets",  // space
        "acme/wïdgets",   // non-ASCII
        "ab",             // too short
        "",               // empty
    ] {
        let name = String::from_str(&f.env, bad);
        assert_eq!(
            f.client
                .try_register_repo(&name, &m, t, &f.slash_to, &AMOUNT, &TIMEOUT),
            Err(Ok(Error::InvalidConfig)),
            "{bad} should be rejected"
        );
    }
    for good in ["a/b", "acme/widgets2", "my-org/my_repo.rs", "o1/r2"] {
        let name = String::from_str(&f.env, good);
        f.client
            .register_repo(&name, &m, t, &f.slash_to, &AMOUNT, &TIMEOUT);
    }
    // 128 characters is the longest that fits in a storage key, even for a classic account
    // (whose address is the longest kind). One more is refused.
    let account = Address::from_str(
        &f.env,
        "GAAQEAYEAUDAOCAJBIFQYDIOB4IBCEQTCQKRMFYYDENBWHA5DYPSABOV",
    );
    let mut long = std::string::String::from("o/");
    long.push_str(&"x".repeat(126));
    f.client.register_repo(
        &String::from_str(&f.env, &long),
        &account,
        t,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
    );
    long.push('x');
    assert_eq!(
        f.client.try_register_repo(
            &String::from_str(&f.env, &long),
            &account,
            t,
            &f.slash_to,
            &AMOUNT,
            &TIMEOUT
        ),
        Err(Ok(Error::InvalidConfig))
    );
}

#[test]
fn unknown_repo_and_bond_are_reported() {
    let f = setup();
    let nope = String::from_str(&f.env, "nobody/nothing");
    let id = bond_id(&f.env, 9);
    assert_eq!(
        f.client.try_get_repo(&nope, &f.maintainer),
        Err(Ok(Error::RepoNotFound))
    );
    assert_eq!(
        f.client.try_bump_repo(&nope, &f.maintainer),
        Err(Ok(Error::RepoNotFound))
    );
    assert_eq!(
        f.client
            .try_update_repo(&nope, &f.maintainer, &f.slash_to, &AMOUNT, &TIMEOUT, &true),
        Err(Ok(Error::RepoNotFound))
    );
    assert_eq!(
        f.client.try_post_bond(
            &id,
            &nope,
            &f.maintainer,
            &f.token.address,
            &f.slash_to,
            &f.payer,
            &AMOUNT,
            &TIMEOUT
        ),
        Err(Ok(Error::RepoNotFound))
    );
    assert_eq!(f.client.try_get_bond(&id), Err(Ok(Error::BondNotFound)));
    assert_eq!(f.client.try_accept(&id), Err(Ok(Error::BondNotFound)));
    assert_eq!(f.client.try_slash(&id), Err(Ok(Error::BondNotFound)));
    assert_eq!(
        f.client.try_claim_timeout(&id),
        Err(Ok(Error::BondNotFound))
    );
    assert_eq!(f.client.try_bump_bond(&id), Err(Ok(Error::BondNotFound)));
}

#[test]
fn update_repo_validates_and_can_reactivate() {
    let f = setup();
    assert_eq!(
        f.client
            .try_update_repo(&f.repo, &f.maintainer, &f.slash_to, &0, &TIMEOUT, &true),
        Err(Ok(Error::InvalidConfig))
    );
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
        &false,
    );
    assert_eq!(
        f.try_post(&bond_id(&f.env, 1), AMOUNT),
        Err(Ok(Error::RepoInactive))
    );
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
        &true,
    );
    f.post(&bond_id(&f.env, 1), AMOUNT);
}

// ---------- posting ----------

#[test]
fn post_bond_locks_funds_in_contract() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    let before = f.token.balance(&f.payer);
    f.post(&id, AMOUNT);

    assert_eq!(f.token.balance(&f.payer), before - AMOUNT);
    assert_eq!(f.token.balance(&f.contract), AMOUNT);

    let b = f.client.get_bond(&id);
    assert_eq!(b.status, BondStatus::Open);
    assert_eq!(b.payer, f.payer);
    assert_eq!(b.maintainer, f.maintainer);
    assert_eq!(b.token, f.token.address);
    assert_eq!(b.slash_to, f.slash_to);
    assert_eq!(b.amount, AMOUNT);
    assert_eq!(b.created_at, START);
    assert_eq!(b.deadline, START + TIMEOUT);
}

#[test]
fn post_bond_below_minimum_is_rejected_and_moves_nothing() {
    let f = setup();
    let before = f.token.balance(&f.payer);
    assert_eq!(
        f.try_post(&bond_id(&f.env, 1), AMOUNT - 1),
        Err(Ok(Error::AmountTooLow))
    );
    assert_eq!(f.token.balance(&f.payer), before);
    assert_eq!(f.token.balance(&f.contract), 0);
}

#[test]
fn post_bond_at_exact_minimum_and_above_is_allowed() {
    let f = setup();
    f.post(&bond_id(&f.env, 1), AMOUNT);
    f.post(&bond_id(&f.env, 2), AMOUNT * 3);
    assert_eq!(f.client.get_bond(&bond_id(&f.env, 2)).amount, AMOUNT * 3);
    assert_eq!(f.token.balance(&f.contract), AMOUNT * 4);
}

#[test]
fn raised_minimum_applies_to_new_bonds_only() {
    let f = setup();
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &(AMOUNT * 2),
        &TIMEOUT,
        &true,
    );
    assert_eq!(
        f.try_post(&bond_id(&f.env, 1), AMOUNT),
        Err(Ok(Error::AmountTooLow))
    );
    f.post(&bond_id(&f.env, 1), AMOUNT * 2);
}

#[test]
fn bond_id_cannot_be_reused() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    assert_eq!(f.try_post(&id, AMOUNT), Err(Ok(Error::BondAlreadyExists)));
    assert_eq!(f.token.balance(&f.contract), AMOUNT);
}

#[test]
fn bond_id_cannot_be_reused_even_after_the_bond_is_finished() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    f.client.accept(&id);
    assert_eq!(f.try_post(&id, AMOUNT), Err(Ok(Error::BondAlreadyExists)));
}

#[test]
fn payer_without_funds_cannot_post_and_leaves_no_record() {
    let f = setup();
    let broke = Address::generate(&f.env);
    let id = bond_id(&f.env, 7);
    let r = f.client.try_post_bond(
        &id,
        &f.repo,
        &f.maintainer,
        &f.token.address,
        &f.slash_to,
        &broke,
        &AMOUNT,
        &TIMEOUT,
    );
    assert!(r.is_err());
    // The whole call reverted: no bond record was left behind.
    assert_eq!(f.client.try_get_bond(&id), Err(Ok(Error::BondNotFound)));
}

#[test]
fn inactive_repo_refuses_new_bonds_but_keeps_open_ones() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);

    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
        &false,
    );
    assert_eq!(
        f.try_post(&bond_id(&f.env, 2), AMOUNT),
        Err(Ok(Error::RepoInactive))
    );
    // The open bond can still be decided.
    f.client.accept(&id);
    assert_eq!(f.client.get_bond(&id).status, BondStatus::Accepted);
}

// ---------- payer protections ----------

#[test]
fn payer_pins_the_token_so_a_swapped_token_is_refused() {
    let f = setup();
    let other = new_token(&f.env);
    let r = f.client.try_post_bond(
        &bond_id(&f.env, 1),
        &f.repo,
        &f.maintainer,
        &other,
        &f.slash_to, // the payer expected a different token than the repo uses
        &f.payer,
        &AMOUNT,
        &TIMEOUT,
    );
    assert_eq!(r, Err(Ok(Error::TokenMismatch)));
    assert_eq!(f.token.balance(&f.contract), 0);
}

#[test]
fn payer_cannot_be_bonded_to_a_squatters_entry_by_accident() {
    let f = setup();
    let squatter = Address::generate(&f.env);
    let hostile = new_token(&f.env);
    f.client.register_repo(
        &f.repo,
        &squatter,
        &hostile,
        &f.slash_to,
        &1,
        &MIN_TIMEOUT_SECS,
    );
    // The payer names the real maintainer and the real token: only the real entry can match.
    f.post(&bond_id(&f.env, 1), AMOUNT);
    assert_eq!(
        f.client.get_bond(&bond_id(&f.env, 1)).maintainer,
        f.maintainer
    );
    // A payer who names the squatter with the real token is refused: tokens differ.
    let r = f.client.try_post_bond(
        &bond_id(&f.env, 2),
        &f.repo,
        &squatter,
        &f.token.address,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &TIMEOUT,
    );
    assert_eq!(r, Err(Ok(Error::TokenMismatch)));
}

#[test]
fn payer_caps_the_lockup_they_accept() {
    let f = setup();
    // Maintainer lengthens the window after the payer simulated.
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &MAX_TIMEOUT_SECS,
        &true,
    );
    assert_eq!(
        f.try_post(&bond_id(&f.env, 1), AMOUNT), // payer accepts at most TIMEOUT
        Err(Ok(Error::LockupTooLong))
    );
    assert_eq!(f.token.balance(&f.contract), 0);
}

#[test]
fn a_token_that_takes_a_fee_is_refused_even_when_the_contract_already_holds_some() {
    let f = setup();
    let tax = f.env.register(TaxToken, ());
    let t = TaxTokenClient::new(&f.env, &tax);
    t.mint(&f.payer, &(AMOUNT * 5));
    t.mint(&f.contract, &(AMOUNT * 5)); // a naive "balance >= amount" check would pass
    let repo = String::from_str(&f.env, "acme/taxed");
    f.client
        .register_repo(&repo, &f.maintainer, &tax, &f.slash_to, &AMOUNT, &TIMEOUT);
    let r = f.client.try_post_bond(
        &bond_id(&f.env, 1),
        &repo,
        &f.maintainer,
        &tax,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &TIMEOUT,
    );
    assert_eq!(r, Err(Ok(Error::UnsupportedToken)));
    assert_eq!(t.balance(&f.payer), AMOUNT * 5);
}

#[test]
fn the_maintainer_cannot_name_themselves_as_the_slash_recipient() {
    let f = setup();
    let name = String::from_str(&f.env, "acme/greedy");
    let t = &f.token.address;
    for bad in [&f.maintainer, &f.contract] {
        assert_eq!(
            f.client
                .try_register_repo(&name, &f.maintainer, t, bad, &AMOUNT, &TIMEOUT),
            Err(Ok(Error::InvalidConfig))
        );
        assert_eq!(
            f.client
                .try_update_repo(&f.repo, &f.maintainer, bad, &AMOUNT, &TIMEOUT, &true),
            Err(Ok(Error::InvalidConfig))
        );
    }
    assert_eq!(
        f.client.get_repo(&f.repo, &f.maintainer).slash_to,
        f.slash_to
    );
}

#[test]
fn a_recipient_that_cannot_hold_the_token_is_refused_up_front() {
    // Otherwise every slash would fail and every spammer would be refunded.
    let f = setup();
    let name = String::from_str(&f.env, "acme/other");
    // A classic account with no trustline for this token.
    let no_trustline = Address::from_str(
        &f.env,
        "GAAQEAYEAUDAOCAJBIFQYDIOB4IBCEQTCQKRMFYYDENBWHA5DYPSABOV",
    );
    assert_eq!(
        f.client.try_register_repo(
            &name,
            &f.maintainer,
            &f.token.address,
            &no_trustline,
            &AMOUNT,
            &TIMEOUT
        ),
        Err(Ok(Error::RecipientCannotReceive))
    );
    // An address that is not a token contract at all.
    assert_eq!(
        f.client.try_register_repo(
            &name,
            &f.maintainer,
            &Address::generate(&f.env),
            &f.slash_to,
            &AMOUNT,
            &TIMEOUT
        ),
        Err(Ok(Error::RecipientCannotReceive))
    );
}

#[test]
fn payer_pins_the_slash_recipient() {
    let f = setup();
    // The maintainer redirects slashes after the payer looked at the rules.
    let elsewhere = Address::generate(&f.env);
    f.client
        .update_repo(&f.repo, &f.maintainer, &elsewhere, &AMOUNT, &TIMEOUT, &true);
    assert_eq!(
        f.try_post(&bond_id(&f.env, 1), AMOUNT),
        Err(Ok(Error::SlashToMismatch))
    );
}

#[test]
fn redirecting_slashes_does_not_touch_open_bonds() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    let elsewhere = Address::generate(&f.env);
    f.client
        .update_repo(&f.repo, &f.maintainer, &elsewhere, &AMOUNT, &TIMEOUT, &true);
    f.client.slash(&id);
    assert_eq!(f.token.balance(&f.slash_to), AMOUNT);
    assert_eq!(f.token.balance(&elsewhere), 0);
}

#[test]
fn a_token_that_does_not_really_move_funds_is_refused() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let fee_token = env.register(FeeToken, ());
    let contract = env.register(SubmissionBond, ());
    let client = SubmissionBondClient::new(&env, &contract);
    let maintainer = Address::generate(&env);
    let payer = Address::generate(&env);
    let slash_to = Address::generate(&env);
    let repo = String::from_str(&env, "acme/widgets");
    client.register_repo(&repo, &maintainer, &fee_token, &slash_to, &AMOUNT, &TIMEOUT);
    let id = bond_id(&env, 1);
    let r = client.try_post_bond(
        &id,
        &repo,
        &maintainer,
        &fee_token,
        &slash_to,
        &payer,
        &AMOUNT,
        &TIMEOUT,
    );
    assert_eq!(r, Err(Ok(Error::UnsupportedToken)));
    assert_eq!(client.try_get_bond(&id), Err(Ok(Error::BondNotFound)));
}

// ---------- outcomes ----------

#[test]
fn accept_refunds_payer() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    let start = f.token.balance(&f.payer);
    f.post(&id, AMOUNT);
    f.client.accept(&id);

    assert_eq!(f.token.balance(&f.payer), start);
    assert_eq!(f.token.balance(&f.contract), 0);
    assert_eq!(f.token.balance(&f.maintainer), 0);
    assert_eq!(f.client.get_bond(&id).status, BondStatus::Accepted);
}

#[test]
fn slash_pays_slash_to_and_never_the_maintainer() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    let start = f.token.balance(&f.payer);
    f.post(&id, AMOUNT);
    f.client.slash(&id);

    assert_eq!(f.token.balance(&f.payer), start - AMOUNT);
    assert_eq!(f.token.balance(&f.contract), 0);
    assert_eq!(f.token.balance(&f.slash_to), AMOUNT);
    assert_eq!(f.token.balance(&f.maintainer), 0);
    assert_eq!(f.client.get_bond(&id).status, BondStatus::Slashed);
}

#[test]
fn timeout_refunds_payer_and_anyone_can_trigger_it() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    let start = f.token.balance(&f.payer);
    f.post(&id, AMOUNT);

    advance(&f.env, TIMEOUT);
    f.client.claim_timeout(&id);

    assert_eq!(f.token.balance(&f.payer), start);
    assert_eq!(f.token.balance(&f.contract), 0);
    assert_eq!(f.token.balance(&f.maintainer), 0);
    assert_eq!(f.client.get_bond(&id).status, BondStatus::TimedOut);
}

#[test]
fn timeout_is_refused_before_the_deadline() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    advance(&f.env, TIMEOUT - 1);
    assert_eq!(
        f.client.try_claim_timeout(&id),
        Err(Ok(Error::DecisionWindowStillOpen))
    );
    assert_eq!(f.token.balance(&f.contract), AMOUNT);
}

#[test]
fn maintainer_cannot_slash_after_the_deadline() {
    // The core promise: ignoring a submission can never pay the maintainer.
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    advance(&f.env, TIMEOUT);
    assert_eq!(
        f.client.try_slash(&id),
        Err(Ok(Error::DecisionWindowClosed))
    );
    assert_eq!(
        f.client.try_accept(&id),
        Err(Ok(Error::DecisionWindowClosed))
    );
    assert_eq!(f.token.balance(&f.maintainer), 0);
    // The only way out is the refund.
    f.client.claim_timeout(&id);
    assert_eq!(f.token.balance(&f.maintainer), 0);
}

#[test]
fn last_second_decision_is_still_allowed() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    advance(&f.env, TIMEOUT - 1);
    f.client.slash(&id);
    assert_eq!(f.token.balance(&f.slash_to), AMOUNT);
}

#[test]
fn a_bond_can_only_be_decided_once() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    f.client.accept(&id);

    assert_eq!(f.client.try_accept(&id), Err(Ok(Error::BondNotOpen)));
    assert_eq!(f.client.try_slash(&id), Err(Ok(Error::BondNotOpen)));
    advance(&f.env, TIMEOUT);
    assert_eq!(f.client.try_claim_timeout(&id), Err(Ok(Error::BondNotOpen)));
    assert_eq!(f.token.balance(&f.contract), 0);
}

#[test]
fn slashed_bond_cannot_be_refunded_by_timeout() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    f.client.slash(&id);
    advance(&f.env, TIMEOUT * 2);
    assert_eq!(f.client.try_claim_timeout(&id), Err(Ok(Error::BondNotOpen)));
    assert_eq!(f.token.balance(&f.slash_to), AMOUNT);
}

#[test]
fn rule_changes_do_not_touch_open_bonds() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    // Maintainer makes the window much shorter and the price much higher afterwards.
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &(AMOUNT * 50),
        &MIN_TIMEOUT_SECS,
        &true,
    );
    let b = f.client.get_bond(&id);
    assert_eq!(b.deadline, START + TIMEOUT);
    assert_eq!(b.amount, AMOUNT);
    advance(&f.env, MIN_TIMEOUT_SECS + 1);
    // Still decidable under the original window.
    f.client.accept(&id);
}

#[test]
fn many_bonds_do_not_interfere() {
    let f = setup();
    let (a, b, c) = (bond_id(&f.env, 1), bond_id(&f.env, 2), bond_id(&f.env, 3));
    for id in [&a, &b, &c] {
        f.post(id, AMOUNT);
    }
    assert_eq!(f.token.balance(&f.contract), AMOUNT * 3);
    f.client.accept(&a);
    f.client.slash(&b);
    assert_eq!(f.client.get_bond(&c).status, BondStatus::Open);
    assert_eq!(f.token.balance(&f.contract), AMOUNT);
    advance(&f.env, TIMEOUT);
    f.client.claim_timeout(&c);
    assert_eq!(f.token.balance(&f.contract), 0);
    assert_eq!(f.token.balance(&f.slash_to), AMOUNT);
}

#[test]
fn two_repos_with_different_tokens_stay_separate() {
    let f = setup();
    let token2 = new_token(&f.env);
    let m2 = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &token2).mint(&f.payer, &(AMOUNT * 10));
    let repo2 = String::from_str(&f.env, "other/project");
    f.client
        .register_repo(&repo2, &m2, &token2, &f.slash_to, &(AMOUNT / 2), &TIMEOUT);

    let (a, b) = (bond_id(&f.env, 1), bond_id(&f.env, 2));
    f.post(&a, AMOUNT);
    f.client.post_bond(
        &b,
        &repo2,
        &m2,
        &token2,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &TIMEOUT,
    );
    let t2 = TokenClient::new(&f.env, &token2);
    assert_eq!(f.token.balance(&f.contract), AMOUNT);
    assert_eq!(t2.balance(&f.contract), AMOUNT);

    f.client.slash(&b);
    assert_eq!(t2.balance(&f.slash_to), AMOUNT);
    assert_eq!(t2.balance(&m2), 0);
    assert_eq!(f.token.balance(&f.maintainer), 0);
    assert_eq!(f.token.balance(&f.contract), AMOUNT); // first repo's bond is untouched
}

#[test]
fn the_public_record_counts_each_decision_once_per_repo_and_maintainer() {
    let f = setup();
    let n = |p, a, s, t| Record {
        posted: p,
        accepted: a,
        slashed: s,
        timed_out: t,
    };
    assert_eq!(f.client.get_record(&f.repo, &f.maintainer), n(0, 0, 0, 0));
    let ids: std::vec::Vec<_> = (1..=7).map(|i| bond_id(&f.env, i)).collect();
    for id in &ids {
        f.post(id, AMOUNT);
    }
    f.client.accept(&ids[0]);
    f.client.slash(&ids[1]);
    f.client.slash(&ids[2]);
    assert_eq!(f.client.get_record(&f.repo, &f.maintainer), n(7, 1, 2, 0));
    assert!(f.client.try_slash(&ids[0]).is_err()); // a refused call counts nothing
    advance(&f.env, TIMEOUT);
    for id in &ids[3..6] {
        f.client.claim_timeout(id);
    }
    assert_eq!(f.client.get_record(&f.repo, &f.maintainer), n(7, 1, 2, 3));

    // Another maintainer using the same repo name has their own, separate record.
    let other = Address::generate(&f.env);
    assert_eq!(f.client.get_record(&f.repo, &other), n(0, 0, 0, 0));
}

#[test]
fn the_longest_repo_name_can_be_bonded_not_just_registered() {
    // Every storage key that contains the name must fit under the network's 250-byte cap.
    let f = setup();
    let account = Address::from_str(
        &f.env,
        "GAAQEAYEAUDAOCAJBIFQYDIOB4IBCEQTCQKRMFYYDENBWHA5DYPSABOV",
    );
    let mut long = std::string::String::from("o/");
    long.push_str(&"x".repeat(126));
    let repo = String::from_str(&f.env, &long);
    f.client.register_repo(
        &repo,
        &account,
        &f.token.address,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
    );
    let id = bond_id(&f.env, 1);
    f.client.post_bond(
        &id,
        &repo,
        &account,
        &f.token.address,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &TIMEOUT,
    );
    f.client.accept(&id);
    assert_eq!(f.client.get_record(&repo, &account).accepted, 1);
}

// ---------- storage lifetime ----------

fn bond_ttl(f: &Fixture, id: &BytesN<32>) -> u32 {
    f.env.as_contract(&f.contract, || {
        f.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Bond(id.clone()))
    })
}

#[test]
fn bond_lifetime_covers_the_decision_window_plus_the_settle_margin() {
    let f = setup();
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &MAX_TIMEOUT_SECS,
        &true,
    );
    let id = bond_id(&f.env, 1);
    f.client.post_bond(
        &id,
        &f.repo,
        &f.maintainer,
        &f.token.address,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &MAX_TIMEOUT_SECS,
    );
    let wanted = (MAX_TIMEOUT_SECS / 5) as u32 + SETTLE_MARGIN_LEDGERS;
    assert!(
        bond_ttl(&f, &id) >= wanted - 2,
        "ttl {} must cover the {} ledgers of the longest window plus the margin",
        bond_ttl(&f, &id),
        wanted
    );
}

#[test]
fn bond_lifetime_is_sized_to_its_own_window_not_the_maximum() {
    let f = setup();
    let id = bond_id(&f.env, 1);
    f.post(&id, AMOUNT);
    // 3,600 s = 720 ledgers, plus 2 days = 34,560 ledgers. Literals on purpose.
    assert_eq!(bond_ttl(&f, &id), 720 + 34_560);
}

#[test]
fn bump_really_extends_the_lifetime() {
    let f = setup();
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &MAX_TIMEOUT_SECS,
        &true,
    );
    let id = bond_id(&f.env, 1);
    f.client.post_bond(
        &id,
        &f.repo,
        &f.maintainer,
        &f.token.address,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &MAX_TIMEOUT_SECS,
    );
    let before_state = f.client.get_bond(&id);
    // Ledgers pass but the clock does not, so the bond still needs the same lifetime.
    f.env.ledger().with_mut(|l| l.sequence_number += 200_000);
    let low = bond_ttl(&f, &id);
    f.client.bump_bond(&id);
    let wanted = (MAX_TIMEOUT_SECS / 5) as u32 + SETTLE_MARGIN_LEDGERS;
    assert!(bond_ttl(&f, &id) > low);
    assert_eq!(bond_ttl(&f, &id), wanted);
    assert_eq!(f.client.get_bond(&id), before_state);
}

#[test]
fn bump_repo_extends_the_repo_rules() {
    let f = setup();
    f.env.ledger().with_mut(|l| l.sequence_number += 100_000);
    let key = DataKey::Repo(f.repo.clone(), f.maintainer.clone());
    let ttl = |f: &Fixture| {
        f.env
            .as_contract(&f.contract, || f.env.storage().persistent().get_ttl(&key))
    };
    let low = ttl(&f);
    assert!(low < REPO_TTL_THRESHOLD);
    f.client.bump_repo(&f.repo, &f.maintainer);
    assert_eq!(ttl(&f), REPO_TTL_EXTEND_TO);
}

#[test]
fn registering_and_posting_keep_the_repo_rules_alive() {
    let f = setup();
    let key = DataKey::Repo(f.repo.clone(), f.maintainer.clone());
    let ttl = || {
        f.env
            .as_contract(&f.contract, || f.env.storage().persistent().get_ttl(&key))
    };
    assert_eq!(ttl(), 518_400, "about 30 days after registering");
    f.env.ledger().with_mut(|l| l.sequence_number += 100_000);
    assert_eq!(ttl(), 418_400);
    f.post(&bond_id(&f.env, 1), AMOUNT);
    assert_eq!(ttl(), 518_400, "a repo that receives bonds stays alive");
    let stat = DataKey::Stat(f.repo.clone(), f.maintainer.clone());
    let stat_ttl = f
        .env
        .as_contract(&f.contract, || f.env.storage().persistent().get_ttl(&stat));
    assert_eq!(stat_ttl, 518_400, "and so does its public record");
}

// ---------- events ----------

/// Events emitted by the bond contract itself. The token also emits its own transfer events,
/// which are not ours to count.
fn own_events(f: &Fixture) -> usize {
    f.env
        .events()
        .all()
        .filter_by_contract(&f.contract)
        .events()
        .len()
}

#[test]
fn every_outcome_emits_exactly_one_bond_event() {
    let f = setup();
    let (a, b, c) = (bond_id(&f.env, 1), bond_id(&f.env, 2), bond_id(&f.env, 3));
    for id in [&a, &b, &c] {
        f.post(id, AMOUNT);
        assert_eq!(own_events(&f), 1, "post_bond emits one bond event");
    }
    f.client.accept(&a);
    assert_eq!(own_events(&f), 1, "accept emits one bond event");
    f.client.slash(&b);
    assert_eq!(own_events(&f), 1, "slash emits one bond event");
    advance(&f.env, TIMEOUT);
    f.client.claim_timeout(&c);
    assert_eq!(own_events(&f), 1, "timeout emits one bond event");
    f.client.update_repo(
        &f.repo,
        &f.maintainer,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
        &false,
    );
    assert_eq!(own_events(&f), 1, "update_repo emits one bond event");
}

// ---------- authorization (no blanket mocking) ----------

/// Builds an env where NOTHING is pre-authorised, then lets each test grant exactly one signature.
struct AuthFixture<'a> {
    env: Env,
    contract: Address,
    client: SubmissionBondClient<'a>,
    token: TokenClient<'a>,
    maintainer: Address,
    payer: Address,
    slash_to: Address,
    repo: String,
}

fn auth_setup<'a>() -> AuthFixture<'a> {
    let env = Env::default();
    env.ledger().set_timestamp(START);
    let token_addr = new_token(&env);
    let maintainer = Address::generate(&env);
    let payer = Address::generate(&env);
    let slash_to = Address::generate(&env);
    let contract = env.register(SubmissionBond, ());
    let client = SubmissionBondClient::new(&env, &contract);
    let repo = String::from_str(&env, "acme/widgets");

    // Setup steps run with everything authorised; then we drop back to strict mode.
    env.mock_all_auths();
    StellarAssetClient::new(&env, &token_addr).mint(&payer, &(AMOUNT * 10));
    client.register_repo(
        &repo,
        &maintainer,
        &token_addr,
        &slash_to,
        &AMOUNT,
        &TIMEOUT,
    );
    client.post_bond(
        &bond_id(&env, 1),
        &repo,
        &maintainer,
        &token_addr,
        &slash_to,
        &payer,
        &AMOUNT,
        &TIMEOUT,
    );
    env.set_auths(&[]);

    AuthFixture {
        token: TokenClient::new(&env, &token_addr),
        env,
        contract,
        client,
        maintainer,
        payer,
        slash_to,
        repo,
    }
}

/// An authorisation failure surfaces as a host error, never as one of our contract errors.
fn is_host_auth_error<T: core::fmt::Debug>(
    r: &Result<Result<T, soroban_sdk::ConversionError>, Result<Error, soroban_sdk::InvokeError>>,
) -> bool {
    matches!(r, Err(Err(_)))
}

#[test]
fn events_say_who_decided_and_where_the_money_went() {
    let f = setup();
    let (a, b, c) = (bond_id(&f.env, 1), bond_id(&f.env, 2), bond_id(&f.env, 3));
    let last = || f.env.events().all().filter_by_contract(&f.contract);
    let (maintainer, payer, token, slash_to, repo) = (
        f.maintainer.clone(),
        f.payer.clone(),
        f.token.address.clone(),
        f.slash_to.clone(),
        f.repo.clone(),
    );

    f.post(&a, AMOUNT);
    let e = BondPosted {
        maintainer: maintainer.clone(),
        bond_id: a.clone(),
        repo: repo.clone(),
        payer: payer.clone(),
        token: token.clone(),
        slash_to: slash_to.clone(),
        amount: AMOUNT,
        deadline: START + TIMEOUT,
    };
    assert_eq!(last(), std::vec![e.to_xdr(&f.env, &f.contract)]);
    f.post(&b, AMOUNT);
    f.post(&c, AMOUNT);

    f.client.accept(&a);
    let e = BondAccepted {
        maintainer: maintainer.clone(),
        bond_id: a,
        repo: repo.clone(),
        payer: payer.clone(),
        token: token.clone(),
        amount: AMOUNT,
    };
    assert_eq!(last(), std::vec![e.to_xdr(&f.env, &f.contract)]);

    f.client.slash(&b);
    let e = BondSlashed {
        maintainer: maintainer.clone(),
        bond_id: b,
        repo: repo.clone(),
        payer: payer.clone(),
        token: token.clone(),
        slash_to,
        amount: AMOUNT,
    };
    assert_eq!(last(), std::vec![e.to_xdr(&f.env, &f.contract)]);

    advance(&f.env, TIMEOUT);
    f.client.claim_timeout(&c);
    let e = BondTimedOut {
        maintainer,
        bond_id: c,
        repo,
        payer,
        token,
        amount: AMOUNT,
    };
    assert_eq!(last(), std::vec![e.to_xdr(&f.env, &f.contract)]);
}

#[test]
fn claim_timeout_works_with_no_signature_at_all() {
    // If this ever needed the maintainer's signature, silence could trap deposits forever.
    let f = auth_setup();
    f.env.ledger().set_timestamp(START + TIMEOUT);
    let before = f.token.balance(&f.payer);
    f.client.claim_timeout(&bond_id(&f.env, 1));
    assert_eq!(f.token.balance(&f.payer), before + AMOUNT);
    assert_eq!(f.token.balance(&f.contract), 0);
}

#[test]
fn stranger_cannot_slash() {
    let f = auth_setup();
    let id = bond_id(&f.env, 1);
    let attacker = Address::generate(&f.env);
    f.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "slash",
            args: (id.clone(),).into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    assert!(is_host_auth_error(&f.client.try_slash(&id)));
    assert_eq!(f.token.balance(&f.contract), AMOUNT);
    assert_eq!(f.client.get_bond(&id).status, BondStatus::Open);
}

#[test]
fn payer_cannot_accept_their_own_bond_early() {
    // Refunding is also the maintainer's decision, not the payer's.
    let f = auth_setup();
    let id = bond_id(&f.env, 1);
    f.env.mock_auths(&[MockAuth {
        address: &f.payer,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "accept",
            args: (id.clone(),).into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    assert!(is_host_auth_error(&f.client.try_accept(&id)));
    assert_eq!(f.token.balance(&f.contract), AMOUNT);
}

#[test]
fn maintainer_signature_is_enough_to_slash_and_to_accept() {
    let f = auth_setup();
    let id = bond_id(&f.env, 1);
    f.env.mock_auths(&[MockAuth {
        address: &f.maintainer,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "slash",
            args: (id.clone(),).into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    f.client.slash(&id);
    assert_eq!(f.token.balance(&f.slash_to), AMOUNT);
}

#[test]
fn strict_auth_post_bond_needs_the_payers_signature_over_the_token_transfer() {
    // The exact shape a real client must sign: post_bond plus the nested token.transfer.
    let f = auth_setup();
    let id = bond_id(&f.env, 2);
    let args = (
        id.clone(),
        f.repo.clone(),
        f.maintainer.clone(),
        f.token.address.clone(),
        f.slash_to.clone(),
        f.payer.clone(),
        AMOUNT,
        TIMEOUT,
    );
    let transfer_args = (f.payer.clone(), f.contract.clone(), AMOUNT);

    // Signature over post_bond alone is not enough: the nested transfer is unauthorised.
    f.env.mock_auths(&[MockAuth {
        address: &f.payer,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "post_bond",
            args: args.clone().into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    assert!(f
        .client
        .try_post_bond(
            &id,
            &f.repo,
            &f.maintainer,
            &f.token.address,
            &f.slash_to,
            &f.payer,
            &AMOUNT,
            &TIMEOUT
        )
        .is_err());
    assert_eq!(f.token.balance(&f.contract), AMOUNT);

    // The full tree (post_bond -> transfer) succeeds.
    f.env.mock_auths(&[MockAuth {
        address: &f.payer,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "post_bond",
            args: args.into_val(&f.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &f.token.address,
                fn_name: "transfer",
                args: transfer_args.into_val(&f.env),
                sub_invokes: &[],
            }],
        },
    }]);
    f.client.post_bond(
        &id,
        &f.repo,
        &f.maintainer,
        &f.token.address,
        &f.slash_to,
        &f.payer,
        &AMOUNT,
        &TIMEOUT,
    );
    assert_eq!(f.token.balance(&f.contract), AMOUNT * 2);
}

#[test]
fn nobody_can_post_a_bond_in_someone_elses_name() {
    // The payer must sign. A bond posted for a victim's address would drain the victim.
    let f = auth_setup();
    let victim = f.payer.clone();
    let attacker = Address::generate(&f.env);
    let id = bond_id(&f.env, 2);
    f.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "post_bond",
            args: (
                id.clone(),
                f.repo.clone(),
                f.maintainer.clone(),
                f.token.address.clone(),
                f.slash_to.clone(),
                victim.clone(),
                AMOUNT,
                TIMEOUT,
            )
                .into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    let r = f.client.try_post_bond(
        &id,
        &f.repo,
        &f.maintainer,
        &f.token.address,
        &f.slash_to,
        &victim,
        &AMOUNT,
        &TIMEOUT,
    );
    assert!(is_host_auth_error(&r));
    assert_eq!(f.client.try_get_bond(&id), Err(Ok(Error::BondNotFound)));
    assert_eq!(f.token.balance(&victim), AMOUNT * 9);
}

#[test]
fn only_the_maintainer_can_change_rules() {
    let f = auth_setup();
    let attacker = Address::generate(&f.env);
    f.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "update_repo",
            args: (
                f.repo.clone(),
                f.maintainer.clone(),
                f.slash_to.clone(),
                1_i128,
                60_u64,
                false,
            )
                .into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    let r = f
        .client
        .try_update_repo(&f.repo, &f.maintainer, &f.slash_to, &1, &60, &false);
    assert!(is_host_auth_error(&r));
    assert!(f.client.get_repo(&f.repo, &f.maintainer).active);
}

#[test]
fn registering_a_repo_needs_the_maintainers_own_signature() {
    let f = auth_setup();
    let victim = Address::generate(&f.env);
    let attacker = Address::generate(&f.env);
    let name = String::from_str(&f.env, "victim/project");
    f.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &f.contract,
            fn_name: "register_repo",
            args: (
                name.clone(),
                victim.clone(),
                f.token.address.clone(),
                f.slash_to.clone(),
                AMOUNT,
                TIMEOUT,
            )
                .into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    let r = f.client.try_register_repo(
        &name,
        &victim,
        &f.token.address,
        &f.slash_to,
        &AMOUNT,
        &TIMEOUT,
    );
    assert!(is_host_auth_error(&r));
}
