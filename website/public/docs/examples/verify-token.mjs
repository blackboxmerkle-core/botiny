// Verify a Botiny click token (hv_<payload>.<signature>) against the published Ed25519 key.
const BASE = "https://preview.botiny.blackboxmerkle.xyz";
const token = process.argv[2];                       // click_links[i].harvest_token
const b64u = (s) => Uint8Array.from(Buffer.from(s, "base64url"));
const [body, sig] = token.slice(3).split(".");       // drop the "hv_" prefix
const payload = JSON.parse(Buffer.from(body, "base64url").toString());
const { keys } = await (await fetch(`${BASE}/.well-known/botiny-keys`)).json();
const jwk = keys.find((k) => k.kid === payload.kid);
const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64u(sig), new TextEncoder().encode(body));
console.log({ signature_valid: ok, kid: payload.kid, request_id: payload.request_id, rank: payload.rank, listing_id: payload.listing_id, expires: new Date(payload.exp).toISOString() });
