import { createPublicClient, http, verifyMessage, getAddress } from "viem";
import { configuredChains } from "./chains";

/**
 * Wallet message-signature check used by sign-in (SIWE), advertiser ToS acceptance and listing claims.
 * 1. EOA: local ecrecover, no network.
 * 2. Smart-contract wallet (ERC-1271, or ERC-6492 for a not-yet-deployed wallet): viem's public-client verifyMessage runs the
 *    on-chain validator against a PUBLIC TESTNET RPC for the chain in the signed message (testnets only; mainnet is never configured).
 * The RPC call only happens when the EOA check fails, with a 5 s timeout and no retries; callers are already rate limited.
 */
export interface SigCheck { address: string; message: string; signature: string; chainId?: number }
export type ContractSigVerifier = (a: { address: `0x${string}`; message: string; signature: `0x${string}`; chainId: number }) => Promise<boolean>;

const DEFAULT_CHAIN_ID = 84532;   // Base Sepolia
export const MAX_SIGNATURE_HEX = 16_384;   // ERC-6492 wrappers carry factory calldata; still bounded

const rpcVerifier: ContractSigVerifier = async ({ address, message, signature, chainId }) => {
  if (process.env.CONTRACT_SIG_VERIFY === "off") return false;   // switch for offline/hermetic runs (the test script sets it)
  const c = configuredChains().find(x => x.chainId === chainId) ?? configuredChains().find(x => x.chainId === DEFAULT_CHAIN_ID);
  if (!c || !c.testnet || !c.rpc) return false;
  const pc = createPublicClient({ transport: http(c.rpc, { timeout: 5000, retryCount: 0 }) });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([pc.verifyMessage({ address, message, signature }), new Promise<boolean>(ok => { timer = setTimeout(() => ok(false), 6000); })]);
  } finally { clearTimeout(timer); }
};
let contractVerifier: ContractSigVerifier = rpcVerifier;
/** Test hook: replace (or with null restore) the on-chain smart-wallet verifier. */
export const _setContractSigVerifier = (f: ContractSigVerifier | null) => { contractVerifier = f ?? rpcVerifier; };

export async function verifyWalletSignature(a: SigCheck): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]+$/.test(a.signature) || a.signature.length > MAX_SIGNATURE_HEX + 2) return false;
  let address: `0x${string}`;
  try { address = getAddress(a.address); } catch { return false; }
  const signature = a.signature as `0x${string}`;
  try { if (await verifyMessage({ address, message: a.message, signature })) return true; } catch { /* not a valid EOA signature: try the contract path */ }
  try { return (await contractVerifier({ address, message: a.message, signature, chainId: a.chainId ?? DEFAULT_CHAIN_ID })) === true; } catch { return false; }
}
