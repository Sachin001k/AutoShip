import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Job, JobStatus } from "@autoship/core";
import { AUTOSHIP_HOME, projectPaths } from "./config.ts";

/**
 * Phase 1 job store: one JSON file per job under <project>/.autoship/jobs/.
 * Phase 2 replaces this with the Supabase `jobs` / `stages` / `job_events` tables.
 */
export class JobStore {
  save(job: Job): void {
    const dir = projectPaths(job.project.slug).jobs;
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${job.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(job, null, 2));
    renameSync(`${file}.tmp`, file);
  }

  load(slug: string, jobId: string): Job {
    return JSON.parse(readFileSync(join(projectPaths(slug).jobs, `${jobId}.json`), "utf8")) as Job;
  }

  /** The newest job for a student project. */
  latest(slug: string): Job | undefined {
    const dir = projectPaths(slug).jobs;
    if (!existsSync(dir)) return undefined;
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    const first = files[0];
    return first ? (JSON.parse(readFileSync(join(dir, first.f), "utf8")) as Job) : undefined;
  }

  /** Latest job of every project. */
  all(): Job[] {
    if (!existsSync(AUTOSHIP_HOME)) return [];
    return readdirSync(AUTOSHIP_HOME)
      .map((slug) => this.latest(slug))
      .filter((j): j is Job => Boolean(j));
  }

  transition(job: Job, to: JobStatus, reason: string): void {
    job.events.push({ from: job.status, to, reason, at: new Date().toISOString() });
    job.status = to;
    if (to === "DONE" || to === "CANCELLED") job.finishedAt = new Date().toISOString();
    this.save(job);
  }
}
