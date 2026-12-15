import { NextResponse } from "next/server";
import { isSlug, jobLogs, latestJob, runningPid } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isSlug(slug)) return NextResponse.json({ error: "bad slug" }, { status: 400 });
  return NextResponse.json({ job: latestJob(slug) ?? null, running: runningPid(slug) !== undefined, ...jobLogs(slug) });
}
