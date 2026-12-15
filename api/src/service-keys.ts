// Publisher keys for Botiny's own agents (the demo chat, the sim agents, the dashboard "try a search"). They are ordinary publisher
// keys held by a service principal 'service:<name>', so every search they make is attributed to a publisher like any other agent.
// The key is written straight into a server env file (mode 0600) and never printed or stored in plaintext in the database.
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { issueUserKey } from "./apikeys-store";

/** Issue (or rotate) the service's publisher key and set VAR=<key> in envFile (created 0600; other lines untouched). Returns the hint only. */
export async function issueServiceKey(name: string, envFile: string, varName: string) {
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(name)) throw new Error("service name: lowercase letters, digits, dashes");
  if (!/^[A-Z][A-Z0-9_]{2,40}$/.test(varName)) throw new Error("variable name must look like DEMO_PUBLISHER_KEY");
  const k = await issueUserKey("service:" + name, "publisher", null);
  const lines = existsSync(envFile) ? readFileSync(envFile, "utf8").split("\n") : [];
  const out = lines.filter(l => !l.startsWith(varName + "=")); while (out.length && out[out.length - 1] === "") out.pop();
  out.push(varName + "=" + k.api_key);
  writeFileSync(envFile, out.join("\n") + "\n", { mode: 0o600 }); chmodSync(envFile, 0o600);
  return { principal: "service:" + name, key_hint: k.key_hint, replaced: k.replaced };
}
