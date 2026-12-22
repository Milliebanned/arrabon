import { TESTNET } from "./constants.js";

export function txExplorerUrl(hash: string): string {
  return `${TESTNET.explorerBase}/tx/${hash}`;
}
export function contractExplorerUrl(contractId: string): string {
  return `${TESTNET.explorerBase}/contract/${contractId}`;
}
