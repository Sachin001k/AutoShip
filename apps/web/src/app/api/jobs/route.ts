import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { latestJob, listJobs, runningPid, safeFileName, slugify, startRunner, uploadsDir } from "@/lib/server";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(listJobs());
}

const TARGETS = new Set(["web", "android", "ios"]);
const REGISTRARS = new Set(["manual", "hostinger", "godaddy"]);
const DOC_TYPES = /\.(pdf|docx?|md|txt|rtf|odt)$/i;

/** New job: save the uploaded doc, then start `autoship run` in the background. */
export async function POST(req: Request) {
  const form = await req.formData();
  const student = String(form.get("student") ?? "").trim();
  const repo = String(form.get("repo") ?? "").trim();
  const doc = form.get("doc");
  const targets = form.getAll("targets").map(String).filter((t) => TARGETS.has(t));
  const domain = String(form.get("domain") ?? "").trim().toLowerCase();
  const registrar = String(form.get("registrar") ?? "manual");
  const prompt = String(form.get("prompt") ?? "").trim();
  const submit = form.get("submit") === "on";

  const errors: string[] = [];
  if (!student) errors.push("Student name is required");
  if (!/^[\w.-]+(\/[\w.-]+)?$|^https:\/\/github\.com\/[\w.-]+\/[\w.-]+/.test(repo)) errors.push("Repo must be owner/name or a GitHub URL");
  if (!(doc instanceof File) || doc.size === 0) errors.push("Upload the project document");
  else if (!DOC_TYPES.test(doc.name)) errors.push("Document must be PDF, Word, Markdown or text");
  if (!targets.length) errors.push("Pick at least one target");
  if (domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) errors.push("Domain looks invalid");
  if (domain && !targets.includes("web")) errors.push("A domain needs the web target");
  if (!REGISTRARS.has(registrar)) errors.push("Unknown registrar");
  const slug = slugify(student);
  if (student && !slug) errors.push("Student name needs letters or digits");
  if (slug && runningPid(slug)) errors.push(`A runner is already working on ${slug}`);
  const open = slug ? latestJob(slug) : undefined;
  if (open && !["DONE", "FAILED", "CANCELLED"].includes(open.status))
    errors.push(`${slug} already has an open job (${open.status}); finish or cancel it first`);
  if (errors.length) return NextResponse.json({ errors }, { status: 400 });

  const file = doc as File;
  const path = join(uploadsDir(), `${Date.now()}-${safeFileName(file.name)}`);
  writeFileSync(path, Buffer.from(await file.arrayBuffer()));

  const args = ["run", "--doc", path, "--student", student, "--repo", repo, "--targets", targets.join(","), "--registrar", registrar];
  if (domain) args.push("--domain", domain);
  if (prompt) args.push("--prompt", prompt);
  if (submit) args.push("--submit");
  startRunner(slug, args);
  return NextResponse.json({ slug });
}
