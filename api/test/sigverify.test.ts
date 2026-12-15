// Wallet signature check: EOA locally, smart-contract wallets (ERC-1271 / ERC-6492) through a testnet public RPC. No database needed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

let rpc: Server, calls: any[] = [], evalResult = "0x01";
let sv: typeof import("../src/sigverify");
before(async () => {
  delete process.env.CONTRACT_SIG_VERIFY;   // this file exercises the real RPC path against a local fake RPC
  // Fake Base Sepolia JSON-RPC: the on-chain validator is one eth_call that returns 0x01 (valid) or 0x00 (invalid).
  rpc = createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      const j = JSON.parse(b); calls.push(j);
      const result = j.method === "eth_call" ? evalResult : j.method === "eth_chainId" ? "0x14a34" : "0x0";
      res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result }));
    });
  }).listen(0, "127.0.0.1");
  await new Promise(r => rpc.once("listening", r));
  process.env.RPC_BASE_SEPOLIA = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;   // read by chains.ts at import time
  sv = await import("../src/sigverify");
});
after(() => { rpc.close(); sv._setContractSigVerifier(null); });

const acct = privateKeyToAccount(generatePrivateKey()), other = privateKeyToAccount(generatePrivateKey());
const msg = "Sign in to Botiny (testnet).";
const wallet = "0x" + "ab".repeat(20);                 // pretend smart-contract wallet address
const contractSig = "0x" + "11".repeat(130);          // opaque ERC-1271 / ERC-6492 style blob

test("EOA signature verifies locally, with no RPC call", async () => {
  calls = [];
  const signature = await acct.signMessage({ message: msg });
  assert.equal(await sv.verifyWalletSignature({ address: acct.address, message: msg, signature }), true);
  assert.equal(calls.length, 0);
});

test("a wrong EOA signer falls through to the on-chain check, which says no", async () => {
  calls = []; evalResult = "0x00";
  const signature = await other.signMessage({ message: msg });
  assert.equal(await sv.verifyWalletSignature({ address: acct.address, message: msg, signature, chainId: 84532 }), false);
  assert.ok(calls.some(c => c.method === "eth_call"), "the validator was consulted");
});

test("smart-contract wallet: default verifier calls the configured testnet RPC (valid and invalid)", async () => {
  calls = []; evalResult = "0x01";
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: contractSig, chainId: 84532 }), true);
  assert.ok(calls.some(c => c.method === "eth_call"));
  evalResult = "0x00";
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: contractSig, chainId: 84532 }), false);
});

test("unknown or mainnet chain ids fall back to Base Sepolia, never to a mainnet RPC", async () => {
  calls = []; evalResult = "0x01";
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: contractSig, chainId: 8453 }), true);
  assert.ok(calls.length > 0, "went to the Base Sepolia RPC configured above (the only RPC in this process)");
});

test("hook: injected verifier is used for non-EOA signatures and receives the chain id", async () => {
  let seen: any = null;
  sv._setContractSigVerifier(async a => { seen = a; return true; });
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: contractSig, chainId: 84532 }), true);
  assert.equal(seen.chainId, 84532); assert.equal(seen.message, msg);
  sv._setContractSigVerifier(async () => { throw new Error("rpc down"); });
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: contractSig }), false, "verifier errors are a plain no");
  sv._setContractSigVerifier(null);
});

test("malformed input is refused without any RPC call", async () => {
  calls = [];
  assert.equal(await sv.verifyWalletSignature({ address: "nope", message: msg, signature: contractSig }), false);
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: "0x12zz" }), false);
  assert.equal(await sv.verifyWalletSignature({ address: wallet, message: msg, signature: "0x" + "00".repeat(9000) }), false, "over the length cap");
  assert.equal(calls.length, 0);
});
