import { NextResponse } from "next/server";
import { readProjectFile } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Artifact viewer: text files inside the projects folder only. */
export function GET(req: Request) {
  const path = new URL(req.url).searchParams.get("path") ?? "";
  try {
    return new NextResponse(readProjectFile(path), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
