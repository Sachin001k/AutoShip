import { NextResponse } from "next/server";
import { runCli } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ out: await runCli(["doctor"]) });
}
