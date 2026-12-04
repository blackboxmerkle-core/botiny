// Pay for one Botiny search with x402 test USDC on Base Sepolia. Node 18+, `npm i viem`.
// BOTINY_KEY = private key of a TESTNET wallet that holds a little test USDC (no ETH needed).
import { privateKeyToAccount } from "viem/accounts";
import { keccak256, concat, toBytes, toHex } from "viem";
import { randomBytes } from "node:crypto";

const BASE = "https://preview.botiny.blackboxmerkle.xyz";
const account = privateKeyToAccount(process.env.BOTINY_KEY);

// Canonical JSON: keys sorted, no whitespace, integers only (this is what the server hashes).
const canon = (v) =>
  v === null ? "null"
  : Array.isArray(v) ? "[" + v.map(canon).join(",") + "]"
  : typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}"
  : JSON.stringify(v);

const route = "/v1/recommend";
const params = { query: "weather api for agents", k: 3 };
const body = JSON.stringify(params);
const post = (headers = {}) =>
  fetch(BASE + route, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

// 1. Ask without paying: the server answers 402 with what it wants.
const r1 = await post();
if (r1.status !== 402) throw new Error("expected 402, got " + r1.status);
const challenge = await r1.json();
const accept = challenge.accepts.find((a) => a.network === "base-sepolia");
const tos = challenge.tos;

// 2. Sign an EIP-3009 transferWithAuthorization. The nonce binds the Terms of Service,
//    this exact request and a random salt: keccak256(tosHash || requestHash || salt).
const salt = toHex(randomBytes(32));
const requestHash = keccak256(toBytes(canon({ route, params })));
const nonce = keccak256(concat([tos.sha256, requestHash, salt]));
const now = Math.floor(Date.now() / 1000);
const authorization = {
  from: account.address, to: accept.payTo, value: accept.maxAmountRequired,
  validAfter: String(now - 600), validBefore: String(now + accept.maxTimeoutSeconds), nonce,
};
const signature = await account.signTypedData({
  domain: { name: accept.extra.name, version: accept.extra.version, chainId: accept.extra.chainId, verifyingContract: accept.asset },
  types: { TransferWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" } ] },
  primaryType: "TransferWithAuthorization",
  message: { ...authorization, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore) },
});
const xPayment = Buffer.from(JSON.stringify({
  x402Version: 1, scheme: "exact", network: accept.network, payload: { signature, authorization },
})).toString("base64");

// 3. Retry with the payment. Botiny verifies, ranks, logs, then settles through its relayer.
const r2 = await post({ "X-PAYMENT": xPayment, "X-TOS-ACCEPT": tos.sha256, "X-TOS-SALT": salt });
const out = await r2.json();
console.log(r2.status, JSON.stringify(out.response?.results?.map((r) => [r.rank, r.name, r.address]), null, 1));
console.log("request_id:", out.request_id, "\nsettle tx:", out.payment?.settle_tx);
console.log("verify:", `${BASE}/v1/requests/${out.request_id}/replay`);
