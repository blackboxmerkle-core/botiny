-- Advertiser category on listings (src/categories.ts). Nullable: crawled developer listings keep NULL. The category is also folded
-- into the embedding text and tags of NEW listings, so it feeds relevance; this column is not a ranking input by itself and is not
-- part of the /v1/recommend response, so response hashes and replay are unaffected.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS category TEXT;
CREATE INDEX IF NOT EXISTS listings_category_idx ON listings(category) WHERE category IS NOT NULL;
-- Backfill the real demo catalogue (adv:demo-*): its first tag is the category it was built with; the developer-tool entries
-- were filed under 'tech' and are 'software' in the general list ('tech' now means technology and electronics).
UPDATE listings SET category = CASE WHEN tags[1] = 'tech' THEN 'software' ELSE tags[1] END
 WHERE category IS NULL AND provider_id LIKE 'adv:demo%'
   AND tags[1] IN ('travel','food','education','tech','shopping','fitness','home','health','finance','entertainment','pets','fashion','careers');
