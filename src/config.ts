// Resolves the proxy provider + runtime settings from environment variables.
//
// Default provider is Aethyn. Point PROXY_HOST at anything else to bring your
// own proxy (any HTTP residential/ISP provider) with your own username format.

export type Tier = "premium" | "elite";

export interface Provider {
  name: string;
  host: string;
  /** HTTP proxy port per tier. Custom providers use the same port for both. */
  ports: Record<Tier, number>;
  username: string;
  password: string;
  /** Username grammar with {placeholders}; optional [ ... ] segments drop when empty. */
  usernameTemplate: string;
  /** Aethyn gates city/state targeting to the Elite tier; custom providers don't. */
  gateGeoToElite: boolean;
}

export interface Settings {
  provider: Provider;
  headlessDefault: boolean;
  maxSessions: number;
  idleTimeoutMs: number;
  ipinfoUrl: string;
  defaultTier: Tier;
}

// Aethyn's built-in username grammar. The sticky-lifetime token is "lifetime"
// (minutes) — never "ttl". Optional [ ... ] segments are omitted when their
// {placeholders} have no value, so city/state only appear when supplied.
const AETHYN_TEMPLATE =
  "{username}-country-{country}[-city-{city}][-state-{state}]-session-{session}-lifetime-{lifetime}";

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : undefined;
}

export function loadSettings(): Settings {
  const customHost = env("PROXY_HOST");
  let provider: Provider;

  if (customHost) {
    // Bring-your-own proxy. Targeting (if any) is injected via PROXY_USERNAME_TEMPLATE.
    const port = Number(env("PROXY_PORT") ?? env("PROXY_HTTP_PORT") ?? "0");
    provider = {
      name: "custom",
      host: customHost,
      ports: { premium: port, elite: port },
      username: env("PROXY_USERNAME") ?? "",
      password: env("PROXY_PASSWORD") ?? "",
      usernameTemplate: env("PROXY_USERNAME_TEMPLATE") ?? "{username}",
      gateGeoToElite: false,
    };
  } else {
    provider = {
      name: "aethyn",
      host: env("AETHYN_HOST") ?? "proxy.aethyn.io",
      ports: {
        premium: Number(env("AETHYN_HTTP_PORT_PREMIUM") ?? "2099"),
        elite: Number(env("AETHYN_HTTP_PORT_ELITE") ?? "5499"),
      },
      username: env("AETHYN_USERNAME") ?? "",
      password: env("AETHYN_PASSWORD") ?? "",
      usernameTemplate: env("AETHYN_USERNAME_TEMPLATE") ?? AETHYN_TEMPLATE,
      gateGeoToElite: true,
    };
  }

  const defaultTier: Tier = env("AETHYN_DEFAULT_TIER") === "elite" ? "elite" : "premium";

  return {
    provider,
    headlessDefault: (env("AETHYN_HEADLESS") ?? "true") !== "false",
    maxSessions: Math.max(1, Number(env("AETHYN_MAX_SESSIONS") ?? "8")),
    idleTimeoutMs: Math.max(1, Number(env("AETHYN_IDLE_TIMEOUT_MIN") ?? "10")) * 60_000,
    ipinfoUrl: env("AETHYN_IPINFO_URL") ?? "https://ipinfo.io/json",
    defaultTier,
  };
}

/** Returns a function that redacts proxy credentials anywhere they appear. */
export function redactor(secrets: string | string[]): (s: string) => string {
  const secretList = Array.isArray(secrets) ? secrets : [secrets];
  const valid = secretList.filter(s => s && s.trim() !== "");
  
  // Sort secrets by length descending to ensure longest match first
  const sortedSecrets = [...valid].sort((a, b) => b.length - a.length);
  
  return (s: string): string => {
    let result = s;
    
    // (1) Replace every secret followed by any run of [^\s:@'"/]* with '***'
    // This masks the secret with its country/session/lifetime parts if applicable
    for (const secret of sortedSecrets) {
      const escapedSecret = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escapedSecret + "[^\\s:@'\"/]*", 'g');
      result = result.replace(pattern, '***');
    }
    
    // (2) Replace any remaining exact secrets with '***', longest first
    for (const secret of sortedSecrets) {
      const escapedSecret = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escapedSecret, 'g');
      result = result.replace(pattern, '***');
    }
    
    // (3) Replace any user[:pass]@ part of a URL with '$1***@'
    const urlCredentialPattern = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\/\s@]+@/gi;
    result = result.replace(urlCredentialPattern, '$1***@');
    
    return result;
  };
}
