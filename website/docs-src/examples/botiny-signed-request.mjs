// Sign a Botiny agent request (proofs, earnings) with the wallet that paid for the search.
import { privateKeyToAccount } from "viem/accounts";
import { createHash } from "node:crypto";
const BASE = "https://preview.botiny.blackboxmerkle.xyz";
const account = privateKeyToAccount(process.env.BOTINY_KEY);

async function signedFetch(method, path, bodyText = "") {
  const ts = String(Math.floor(Date.now() / 1000));                       // unix seconds, ±5 min
  const message = [
    "Botiny signed request v1", `method: ${method}`, `path: ${path}`,
    `wallet: ${account.address.toLowerCase()}`, `timestamp: ${ts}`,
    `body-sha256: ${createHash("sha256").update(bodyText).digest("hex")}`,
  ].join("\n");
  const signature = await account.signMessage({ message });              // EIP-191 personal_sign
  return fetch(BASE + path, {
    method, body: bodyText || undefined,
    headers: { "content-type": "application/json", "x-bot-wallet": account.address, "x-bot-timestamp": ts, "x-bot-signature": signature },
  });
}

// Earnings for the paying wallet (no body):
console.log(await (await signedFetch("GET", "/v1/bots/me/earnings")).json());
