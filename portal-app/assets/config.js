// Botiny portal front-end config. Override at runtime with ?api=<base>&mode=live|sample (persisted in localStorage).
// apiBase "" = same origin (recommended: serve via serve.py or the API host). The testnet API sends no CORS headers,
// so a cross-origin apiBase only works if Engineering enables CORS with credentials for the portal origin.
window.BOTINY_CONFIG = Object.assign({
  apiBase: "",
  mode: "live",            // "live" | "sample" (sample = the static mockup content, no network)
  clientHeader: "portal",  // X-Botiny-Client value for cookie-authenticated writes (CSRF)
  defaultChainId: 84532
}, window.BOTINY_CONFIG || {});
