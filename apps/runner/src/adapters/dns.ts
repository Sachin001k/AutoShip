import type { Registrar } from "@autoship/core";
import type { LogStreamer } from "../log.ts";
import type { SecretStore } from "../secrets.ts";

export interface DnsRecord {
  type: "A" | "CNAME";
  /** "@" for the apex. */
  name: string;
  value: string;
  ttl: number;
}

/** Design doc § Class diagram: adding Cloudflare or Namecheap later is one new class. */
export interface DnsProvider {
  readonly name: string;
  /** Returns true if the records were written, false if the operator must add them by hand. */
  upsertRecords(domain: string, records: DnsRecord[]): Promise<boolean>;
}

/** Fallback: print the exact records for you to add at the registrar. */
export class ManualDns implements DnsProvider {
  readonly name = "manual";
  constructor(private readonly log: LogStreamer) {}
  async upsertRecords(domain: string, records: DnsRecord[]): Promise<boolean> {
    this.log.warn(`Add these DNS records for ${domain} at your registrar:`);
    for (const r of records) this.log.warn(`  ${r.type.padEnd(5)} ${r.name.padEnd(5)} → ${r.value}  (TTL ${r.ttl})`);
    return false;
  }
}

/**
 * GoDaddy DNS API. Access rules for the API changed in 2024 (account eligibility),
 * so `autoship doctor` tests the key before a job depends on it.
 */
export class GoDaddyDns implements DnsProvider {
  readonly name = "godaddy";
  constructor(
    private readonly secrets: SecretStore,
    private readonly log: LogStreamer,
  ) {}

  private headers() {
    const key = this.secrets.require("GODADDY_API_KEY", "writes DNS at GoDaddy");
    const secret = this.secrets.require("GODADDY_API_SECRET", "writes DNS at GoDaddy");
    return { Authorization: `sso-key ${key}:${secret}`, "Content-Type": "application/json" };
  }

  async upsertRecords(domain: string, records: DnsRecord[]): Promise<boolean> {
    for (const r of records) {
      // PUT replaces all records of this type+name: exactly the record Vercel needs.
      const res = await fetch(`https://api.godaddy.com/v1/domains/${domain}/records/${r.type}/${r.name}`, {
        method: "PUT",
        headers: this.headers(),
        body: JSON.stringify([{ data: r.value, ttl: Math.max(600, r.ttl) }]),
      });
      if (!res.ok) throw new Error(`GoDaddy ${r.type} ${r.name}.${domain}: ${res.status} ${await res.text()}`);
      this.log.info(`GoDaddy: ${r.type} ${r.name} → ${r.value}`);
    }
    return true;
  }

  async test(): Promise<string> {
    const res = await fetch("https://api.godaddy.com/v1/domains?limit=1", { headers: this.headers() });
    return res.ok ? "ok" : `${res.status} ${(await res.text()).slice(0, 200)}`;
  }
}

/** Hostinger public API (DNS zone endpoints, as used by Hostinger's official API MCP server). */
export class HostingerDns implements DnsProvider {
  readonly name = "hostinger";
  constructor(
    private readonly secrets: SecretStore,
    private readonly log: LogStreamer,
  ) {}

  private headers() {
    const token = this.secrets.require("HOSTINGER_API_TOKEN", "writes DNS at Hostinger");
    return { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" };
  }

  async upsertRecords(domain: string, records: DnsRecord[]): Promise<boolean> {
    const zone = records.map((r) => ({ name: r.name, type: r.type, ttl: r.ttl, records: [{ content: r.value }] }));
    // overwrite:true replaces only records with the same name+type; the rest of the zone stays.
    const res = await fetch(`https://developers.hostinger.com/api/dns/v1/zones/${domain}`, {
      method: "PUT",
      headers: this.headers(),
      body: JSON.stringify({ overwrite: true, zone }),
    });
    if (!res.ok) throw new Error(`Hostinger DNS ${domain}: ${res.status} ${await res.text()}`);
    for (const r of records) this.log.info(`Hostinger: ${r.type} ${r.name} → ${r.value}`);
    return true;
  }

  async test(): Promise<string> {
    const res = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio", { headers: this.headers() });
    return res.ok ? "ok" : `${res.status} ${(await res.text()).slice(0, 200)}`;
  }
}

export function dnsProviderFor(registrar: Registrar, secrets: SecretStore, log: LogStreamer): DnsProvider {
  switch (registrar) {
    case "godaddy":
      return new GoDaddyDns(secrets, log);
    case "hostinger":
      return new HostingerDns(secrets, log);
    default:
      return new ManualDns(log);
  }
}
