// One-off (idempotent): switch the /demo chat to real results only.
//  1. Deactivate (pause, never delete) fictional listings: the 12 demo brands, Showcase/sim listings on *.sim.example,
//     anything pointing at /demo/landing/ and the seed's example.com gateway.
//  2. Insert the real catalogue (src/demo-real-catalog.ts) under the funded demo campaign (adv:demo-showcase), rename it,
//     and give each listing the same click incentive the old Showcase listings had.
// Prints only listing ids and counts (no keys). Run inside the api container: npx tsx scripts/demo-real-migrate.ts
import { pool } from "../src/db";
import { insertListing } from "../src/listings";
import { setBid, setIncentive } from "../src/market";
import { REAL_LISTINGS, DEMO_CAMPAIGN } from "../src/demo-real-catalog";
const BY = "admin:demo-real-migrate";
(async () => {
  const cur = `SELECT l.listing_id, l.provider_id, l.name, l.address FROM listings l WHERE NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=l.listing_id)`;
  const fict = (await pool.query(`SELECT * FROM (${cur}) c WHERE c.address ~ 'sim\\.example|example\\.(com|org)|/demo/landing/' OR c.provider_id LIKE 'adv:demo-%' AND c.provider_id <> $1`, [DEMO_CAMPAIGN.id])).rows;
  let paused = 0;
  for (const l of fict) {
    const last = (await pool.query(`SELECT paused FROM listing_bid_events WHERE listing_id=$1 ORDER BY seq DESC LIMIT 1`, [l.listing_id])).rows[0];
    if (last?.paused) continue;
    await setBid(l.listing_id, { paused: true }, BY); paused++;
  }
  await pool.query(`UPDATE advertisers SET name=$2 WHERE advertiser_id=$1`, [DEMO_CAMPAIGN.id, DEMO_CAMPAIGN.name]);
  const have = new Map<string, string>((await pool.query(`SELECT address, listing_id FROM (${cur}) c WHERE c.provider_id=$1`, [DEMO_CAMPAIGN.id])).rows.map(r => [r.address, r.listing_id]));
  const ids: string[] = []; let inserted = 0;
  for (const l of REAL_LISTINGS) {
    let id = have.get(l.url);
    if (!id) {
      id = (await insertListing({ provider_id: DEMO_CAMPAIGN.id, name: l.name, description: l.description, address: l.url, kind: l.category === "software" ? "dev" : "site", category: l.category, tags: [...l.tags, l.category], source_url: l.url })).listing_id;
      await setBid(id, { bid_atomic: 800, paused: false }, BY);
      await setIncentive(id, { show_atomic: 50, click_atomic: 300, budget_atomic: 20_000 }, BY).catch(e => console.error("incentive", id, e?.message));
      inserted++;
    }
    ids.push(id);
  }
  const other = (await pool.query(`SELECT provider_id, name, address FROM (${cur}) c WHERE c.provider_id LIKE 'adv:%' AND c.provider_id <> $1 AND NOT (c.address ~ 'sim\\.example|/demo/landing/')`, [DEMO_CAMPAIGN.id])).rows;
  console.log(JSON.stringify({ fictional_found: fict.length, newly_paused: paused, real_inserted: inserted, real_total: ids.length, other_adv_listings: other, campaign_listing_ids: ids }));
  await pool.end();
})().catch(e => { console.error(e?.message ?? e); process.exit(1); });
