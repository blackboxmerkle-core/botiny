// Usage (on the server, inside the api container or with DATABASE_URL set):
//   npx tsx scripts/issue-service-key.ts <service-name> <env-file> <VAR_NAME>
//   e.g. ... demo-chat /home/botiny/botiny/.env DEMO_PUBLISHER_KEY ; ... sim-agents /home/botiny/botiny/sim.env SIM_PUBLISHER_KEY
// Writes VAR=<publisher key> into the env file (0600). The key is NOT printed. Re-running rotates the key (the old one stops working).
import { issueServiceKey } from "../src/service-keys";
import { pool } from "../src/db";
const [name, file, v] = process.argv.slice(2);
if (!name || !file || !v) { console.error("usage: issue-service-key.ts <service-name> <env-file> <VAR_NAME>"); process.exit(2); }
issueServiceKey(name, file, v).then(r => { console.log(`${v} written to ${file} for ${r.principal} (${r.key_hint})${r.replaced ? " - rotated; restart consumers" : ""}`); return pool.end(); })
  .catch(e => { console.error(String(e?.message ?? e)); process.exit(1); });
