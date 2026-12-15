// Keeps crawlers out of the demo analytics. On 2026-12-07 28 of 59 demo
// sessions were Meta's `meta-webindexer` opening every product page once from
// its data centres (Prineville, Forest City, Gallatin…), which read in the
// admin list as visitors from all over the US.

const BOT_UA =
  /bot\b|bot[\/;)]|crawl|spider|webindexer|facebookexternalhit|meta-external|headless|lighthouse|pagespeed|python-requests|curl\/|wget|axios|node-fetch|go-http-client|slurp|bingpreview|gptbot|claudebot|perplexity|bytespider|petalbot|ahrefs|semrush|dataforseo|yandex|baidu|sogou/i;

/** Hosting / crawler networks: nobody browses a demo from these. */
const DATACENTER_ORG =
  /facebook|meta platforms|google llc|google cloud|amazon|aws |aws$|microsoft|azure|digitalocean|ovh|hetzner|linode|akamai|oracle|alibaba|tencent|contabo|vultr|leaseweb|scaleway|bytedance/i;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return true; // a real browser always sends one
  return BOT_UA.test(userAgent);
}

export function isDatacenterOrg(org: string | null | undefined): boolean {
  if (!org) return false;
  return DATACENTER_ORG.test(org);
}

export function isAutomatedDemoTraffic(userAgent: string | null | undefined, org?: string | null): boolean {
  return isBotUserAgent(userAgent) || isDatacenterOrg(org);
}
