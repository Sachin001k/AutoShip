import { NextResponse } from "next/server";
import { isSlug, latestJob, runningPid, runCli, startRunner } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Every action is a runner CLI command, exactly as you would type it in the terminal. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isSlug(slug)) return NextResponse.json({ error: "bad slug" }, { status: 400 });
  const { action, comment } = (await req.json()) as { action: string; comment?: string };
  const job = latestJob(slug);
  if (!job) return NextResponse.json({ error: "No job for this project" }, { status: 404 });

  if (action === "cancel") {
    const out = await runCli(["cancel", slug], 20_000);
    return NextResponse.json({ ok: true, out });
  }
  if (runningPid(slug)) return NextResponse.json({ error: "The runner is busy with this job" }, { status: 409 });

  const waiting = job.status === "AWAIT_DESIGN_APPROVAL" || job.status === "AWAIT_DEPLOY_APPROVAL";
  switch (action) {
    case "approve":
      if (!waiting) break;
      startRunner(slug, ["approve", slug, ...(comment ? [comment] : [])]);
      return NextResponse.json({ ok: true });
    case "changes":
      if (!waiting || !comment?.trim()) break;
      startRunner(slug, ["changes", slug, comment.trim()]);
      return NextResponse.json({ ok: true });
    case "retry":
      if (job.status !== "FAILED") break;
      startRunner(slug, ["retry", slug]);
      return NextResponse.json({ ok: true });
    case "resume":
      if (["DONE", "FAILED", "CANCELLED"].includes(job.status) || waiting) break;
      startRunner(slug, ["resume", slug]);
      return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: `Can't ${action} while the job is ${job.status}` }, { status: 409 });
}
