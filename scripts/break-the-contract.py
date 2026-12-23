#!/usr/bin/env python3
"""Breaks the contract on purpose, one defence at a time, and checks that the tests notice.

    python3 scripts/break-the-contract.py

Works on temporary copies; your files are not touched. Needs cargo and Python 3.9+. Takes a few minutes.
"""
import concurrent.futures, os, pathlib, queue, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIB = "contracts/bond/src/lib.rs"
WORKERS = min(4, os.cpu_count() or 1)
PAYER_AUTH = "        payer.require_auth();\n"
BEFORE_DEADLINE = "        Self::require_before_deadline(&env, &bond)?;\n"
MAINTAINER_AUTH = "        bond.maintainer.require_auth();\n"
NOTHING = ""

# (what is broken, original text, replacement, which occurrence)
MUTANTS = [
    ("slashing refunds the payer", "&bond, BondStatus::Slashed);", "&bond, BondStatus::Slashed);\n        Self::refund(&env, &bond);", 0),
    ("slashing pays the maintainer", "&bond, BondStatus::Slashed);", "&bond, BondStatus::Slashed);\n        token::Client::new(&env, &bond.token).transfer(&env.current_contract_address(), &bond.maintainer, &bond.amount);", 0),
    ("refunds go to the maintainer", "            &bond.payer,\n            &bond.amount,", "            &bond.maintainer,\n            &bond.amount,", 0),
    ("refunds are one unit short", "            &bond.payer,\n            &bond.amount,", "            &bond.payer,\n            &(bond.amount - 1),", 0),
    ("accepting pays nothing back", "BondStatus::Accepted);\n        Self::refund(&env, &bond);", "BondStatus::Accepted);", 0),
    ("a timeout pays nothing back", "BondStatus::TimedOut);\n        Self::refund(&env, &bond);", "BondStatus::TimedOut);", 0),
    ("a settled bond can be settled again", "bond.status != BondStatus::Open", "false", 0),
    ("anyone can accept", MAINTAINER_AUTH, NOTHING, 0),
    ("anyone can slash", MAINTAINER_AUTH, NOTHING, 1),
    ("accepting after the deadline", BEFORE_DEADLINE, NOTHING, 0),
    ("slashing after the deadline", BEFORE_DEADLINE, NOTHING, 1),
    ("slashing exactly at the deadline", "timestamp() >= bond.deadline", "timestamp() > bond.deadline", 0),
    ("claiming before the deadline", "env.ledger().timestamp() < bond.deadline", "false", 0),
    ("claiming only after the deadline, not at it", "timestamp() < bond.deadline", "timestamp() <= bond.deadline", 0),
    ("posting without the payer's signature", PAYER_AUTH, NOTHING, 0),
    ("registering without the maintainer's signature", "        maintainer.require_auth();\n", NOTHING, 0),
    ("changing rules without the maintainer's signature", "        maintainer.require_auth();\n", NOTHING, 1),
    ("the event hides that a repo was paused", "            timeout_secs,\n            active,\n        }\n        .publish(&env);", "            timeout_secs,\n            active: true,\n        }\n        .publish(&env);", 0),
    ("a paused repo takes bonds", "if !config.active {", "if false {", 0),
    ("the payer's token is not checked", "config.token != token", "false", 0),
    ("the payer's longest lock-up is not checked", "config.timeout_secs > max_timeout_secs", "false", 0),
    ("the minimum is not checked", "amount < config.min_amount", "false", 0),
    ("a bond id can be reused", "        if env.storage().persistent().has(&key) {\n            return Err(Error::BondAlreadyExists);", "        if false {\n            return Err(Error::BondAlreadyExists);", 0),
    ("a token that keeps a fee is taken", "token_client.balance(&this) - before != amount", "false", 0),
    ("something that is not a token is taken", "        Self::check_token(&env, &token)?;\n", NOTHING, 0),
    ("a repo can be registered twice", "        if env.storage().persistent().has(&key) {\n            return Err(Error::RepoAlreadyRegistered);", "        if false {\n            return Err(Error::RepoAlreadyRegistered);", 0),
    ("names are not checked", "        Self::check_repo_name(&repo)?;\n", NOTHING, 0),
    ("rules are not checked when registering", "        Self::check_rules(min_amount, timeout_secs)?;\n", NOTHING, 0),
    ("rules are not checked when updating", "        Self::check_rules(min_amount, timeout_secs)?;\n", NOTHING, 1),
    ("spam decisions are recorded as accepted", "BondStatus::Slashed => n.slashed += 1", "BondStatus::Slashed => n.accepted += 1", 0),
    ("ignored bonds are not recorded", "BondStatus::TimedOut => n.timed_out += 1", "BondStatus::TimedOut => {}", 0),
    ("posted bonds are not recorded", "        Self::count(&env, &repo, &maintainer, BondStatus::Open);\n", NOTHING, 0),
    ("a bond can expire before it is settled", "        Self::keep_bond_alive(&env, &key, bond.deadline);\n\n", "\n", 0),
    ("rules can expire while in use", "        Self::keep_repo_alive(&env, &repo_key);\n", NOTHING, 0),
]


def replace_nth(text, old, new, n):
    at = -1
    for _ in range(n + 1):
        at = text.find(old, at + 1)
        if at < 0:
            return None
    return text[:at] + new + text[at + len(old):]


def main():
    source = (ROOT / LIB).read_text()
    with tempfile.TemporaryDirectory() as tmp:
        free = queue.Queue()
        for i in range(WORKERS):
            d = pathlib.Path(tmp) / str(i)
            shutil.copytree(ROOT, d, ignore=shutil.ignore_patterns("target", "node_modules", ".git", "client", "action", "web", "evidence", "study", "docs"))
            free.put(d)

        def test(d, text):
            (d / LIB).write_text(text)
            r = subprocess.run(["cargo", "test", "-q"], cwd=d, capture_output=True, text=True)
            return r.returncode == 0, "could not compile" in r.stdout + r.stderr

        def run(mutant):
            name, old, new, n = mutant
            text = replace_nth(source, old, new, n)
            if text is None:
                return name, "SCRIPT OUT OF DATE: text not found"
            d = free.get()
            try:
                passed, broken = test(d, text)
            finally:
                free.put(d)
            return name, "DOES NOT COMPILE" if broken else "NOT NOTICED" if passed else "caught"

        # The untouched contract must pass first, or "caught" would mean nothing.
        d = free.get()
        passed, _ = test(d, source)
        free.put(d)
        if not passed:
            sys.exit("The tests fail even without any change.")
        bad = 0
        with concurrent.futures.ThreadPoolExecutor(WORKERS) as pool:
            for name, result in pool.map(run, MUTANTS):
                bad += result != "caught"
                print(f"{result:8}  {name}", flush=True)
    print(f"\n{len(MUTANTS) - bad} of {len(MUTANTS)} caught")
    sys.exit(1 if bad else 0)


main()
