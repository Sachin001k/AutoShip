import { dnsProviderFor, ManualDns } from "../adapters/dns.ts";
import { VercelAdapter } from "../adapters/vercel.ts";
import { StageFailure, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/** Stage 8 (code): domain on Vercel → records at the registrar → wait for verification + SSL. */
export class DomainStage implements StageExecutor {
  readonly name = "DOMAIN" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, log, secrets } = ctx;
    const domain = job.input.domain!;
    const projectId = job.project.vercelProjectId;
    if (!projectId) throw new StageFailure("No Vercel project; SHIP must run first");

    const vercel = new VercelAdapter(secrets, log);
    const records = await vercel.addDomain(projectId, domain);

    let written = false;
    try {
      written = await dnsProviderFor(job.input.registrar, secrets, log).upsertRecords(domain, records);
    } catch (e) {
      log.error(`Registrar API failed: ${(e as Error).message}`);
      await new ManualDns(log).upsertRecords(domain, records);
    }
    if (!written) log.warn("Waiting for you to add the records above (up to 30 min).");

    const ok = await vercel.waitForDomain(projectId, domain);
    if (!ok) throw new StageFailure(`${domain} did not verify in 30 min. Check the DNS records, then: pnpm autoship retry`);
    return {
      kind: "done",
      summary: `https://${domain} verified (SSL issued by Vercel)`,
      artifacts: [{ kind: "web_url", location: `https://${domain}` }],
    };
  }
}
