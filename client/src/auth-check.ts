import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { AuthMismatchError } from "./errors.js";

/** The one token movement a call is allowed to make with the signer's authority. */
export interface ExpectedTransfer {
  token: string;
  from: string;
  to: string;
  amount: bigint;
}

export interface ExpectedCall {
  contract: string;
  method: string;
  args: xdr.ScVal[];
  /** Set for post_bond only. */
  transfer?: ExpectedTransfer | undefined;
}

/** Contract functions that need the signer's authority. Every other function must ask for none. */
const SIGNED_METHODS = new Set(["register_repo", "update_repo", "post_bond", "accept", "slash"]);

const invocation = (contract: string, method: string, args: xdr.ScVal[], subInvocations: xdr.SorobanAuthorizedInvocation[]) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args }),
    ),
    subInvocations,
  });

/** The exact authorization tree this call should need, built from our own inputs. */
export function expectedAuth(call: ExpectedCall): xdr.SorobanAuthorizationEntry[] {
  if (!SIGNED_METHODS.has(call.method)) return [];
  const t = call.transfer;
  const subs = t
    ? [invocation(t.token, "transfer", [new Address(t.from).toScVal(), new Address(t.to).toScVal(), nativeToScVal(t.amount, { type: "i128" })], [])]
    : [];
  return [
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: invocation(call.contract, call.method, call.args, subs),
    }),
  ];
}

/**
 * Signing a transaction grants every authorization entry inside it, and those entries come from the RPC server's
 * simulation. So compare them byte for byte with the only tree we intend to grant and refuse anything else.
 */
export function verifyAuth(actual: xdr.SorobanAuthorizationEntry[], call: ExpectedCall): void {
  const want = expectedAuth(call);
  if (actual.length !== want.length) {
    throw new AuthMismatchError(`${call.method} asked for ${actual.length} authorizations, expected ${want.length}. The contract or RPC server is not behaving like Submission Bond.`);
  }
  want.forEach((w, i) => {
    if (actual[i]!.toXDR("base64") !== w.toXDR("base64")) {
      throw new AuthMismatchError(
        `${call.method} asked for authority beyond ${call.transfer ? "this one deposit" : "this one call"} (for example an extra token transfer). The contract or RPC server is not behaving like Submission Bond.`,
      );
    }
  });
}
