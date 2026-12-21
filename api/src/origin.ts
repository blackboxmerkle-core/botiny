// Coarse "where is this agent calling from" label for a search call. Privacy: the raw IP is NEVER stored here. We keep the
// network class, a truncated prefix (IPv4 /16, IPv6 /32), an optional country header set by a trusted edge (CF-IPCountry),
// and the client software family from the user agent.
export interface CallerOrigin { kind: "botiny_cloud" | "internal" | "private" | "public" | "unknown"; label: string; net: string | null; country: string | null; software: string | null; channel: string | null }

const v4 = (ip: string) => { const m = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip); return m ? m.slice(1, 5).map(Number) : null; };
export function netClass(ip: string): { kind: CallerOrigin["kind"]; net: string | null } {
  if (!ip) return { kind: "unknown", net: null };
  if (ip === "::1" || ip === "127.0.0.1" || ip === "::ffff:127.0.0.1") return { kind: "internal", net: null };
  const a = v4(ip);
  if (a) {
    const priv = a[0] === 10 || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) || (a[0] === 192 && a[1] === 168) || a[0] === 127 || (a[0] === 100 && a[1] >= 64 && a[1] <= 127);
    return { kind: priv ? "private" : "public", net: priv ? null : a[0] + "." + a[1] + ".0.0/16" };
  }
  const low = ip.toLowerCase();
  if (/^f[cd]/.test(low) || low.startsWith("fe80")) return { kind: "private", net: null };
  const parts = low.split(":"); return { kind: "public", net: parts.slice(0, 2).join(":") + "::/32" };
}
export function softwareOf(ua: string): string | null {
  const u = (ua || "").toLowerCase();
  if (!u) return null;
  const known: [RegExp, string][] = [[/botiny-test-agent/, "Botiny test agent"], [/botiny-demo-chat/, "Botiny demo chat"], [/botiny-sim|sim-agent/, "Botiny simulator"],
    [/python-requests|aiohttp|httpx|python/, "Python"], [/node|undici|axios|got\//, "Node.js"], [/curl\//, "curl"], [/go-http-client/, "Go"], [/okhttp|java/, "Java"],
    [/claude|anthropic/, "Claude client"], [/openai|chatgpt/, "OpenAI client"], [/mozilla|chrome|safari|firefox/, "Browser"]];
  for (const [re, name] of known) if (re.test(u)) return name;
  return u.split(/[\s/;(]/)[0].slice(0, 24) || null;
}
const COUNTRY = /^[A-Z]{2}$/;
export function callerOrigin(o: { ip: string; ua: string; agent_id: string | null; channel?: string | null; country?: string | null }): CallerOrigin {
  const { kind, net } = netClass(o.ip), software = softwareOf(o.ua), channel = o.channel ? String(o.channel).slice(0, 24) : null;
  const country = o.country && COUNTRY.test(o.country) && o.country !== "XX" ? o.country : null;
  if ((kind === "internal" || kind === "private") && (o.agent_id ?? "").startsWith("test-agent:"))
    return { kind: "botiny_cloud", label: "Preview Test Agent (Botiny Cloud)", net: null, country: null, software, channel };
  if (kind === "internal" && o.agent_id === "demo-chat") return { kind: "botiny_cloud", label: "Botiny demo chat (Botiny Cloud)", net: null, country: null, software, channel };
  if (kind === "private" || kind === "internal") return { kind, label: (software === "Botiny simulator" || /agent$/.test(o.agent_id ?? "") ? "Botiny simulator (internal network)" : "Internal network") , net: null, country: null, software, channel };
  const where = country ? "country " + country : net ? "network " + net : "unknown network";
  return { kind, label: (software ? software + " · " : "") + where, net, country, software, channel };
}
