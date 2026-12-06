// Advertiser categories: one general, industry-agnostic list used by the portal pickers, the advertiser API, the demo chat's
// intent step and the demo catalogue. A category is stored on the listing (listings.category) AND folded into the listing's
// embedding text and tags, so it feeds the existing relevance pipeline: a travel advertiser's listing matches travel queries.
// It is deliberately NOT part of the /v1/recommend response (that would change response hashes and break replay of old requests).
export const CATEGORIES = [
  { id: "travel", label: "Travel & holidays", example: "a hotel, B&B or tour company" },
  { id: "food", label: "Food & drink", example: "a restaurant, bakery or recipe site" },
  { id: "education", label: "Education & learning", example: "a language school or tutoring site" },
  { id: "tech", label: "Technology & electronics", example: "a phone repair shop or gadget store" },
  { id: "software", label: "Software & developer tools", example: "an app, a developer tool or an API" },
  { id: "shopping", label: "Shopping & retail", example: "a bike shop or an online store" },
  { id: "fitness", label: "Fitness & wellbeing", example: "a gym, yoga studio or running club" },
  { id: "home", label: "Home & garden", example: "a plumber, florist or furniture shop" },
  { id: "health", label: "Health & medical", example: "a dental practice or physiotherapy clinic" },
  { id: "finance", label: "Finance & insurance", example: "a savings app, broker or insurer" },
  { id: "entertainment", label: "Entertainment & events", example: "a theatre, festival or museum" },
  { id: "pets", label: "Pets & animals", example: "a vet, groomer or pet food shop" },
  { id: "fashion", label: "Beauty & fashion", example: "a salon, boutique or cosmetics brand" },
  { id: "automotive", label: "Automotive", example: "a garage, car dealer or tyre fitter" },
  { id: "property", label: "Real estate & property", example: "an estate agent or letting agency" },
  { id: "careers", label: "Jobs & careers", example: "a recruiter or job board" },
  { id: "local", label: "Local services", example: "a cleaner, locksmith or removals firm" },
  { id: "business", label: "Business services", example: "an accountant, printer or co-working space" },
  { id: "family", label: "Kids & family", example: "a nursery, toy shop or family attraction" },
  { id: "sports", label: "Sports & outdoors", example: "a climbing centre or outdoor gear shop" },
  { id: "gaming", label: "Gaming", example: "a game studio or board-game cafe" },
  { id: "other", label: "Other", example: "anything that fits none of the above" },
] as const;
export type CategoryId = typeof CATEGORIES[number]["id"];
export const CATEGORY_IDS = CATEGORIES.map(c => c.id) as CategoryId[];
export const isCategory = (v: unknown): v is CategoryId => typeof v === "string" && (CATEGORY_IDS as string[]).includes(v);
export const categoryLabel = (id: string | null | undefined) => CATEGORIES.find(c => c.id === id)?.label ?? null;
