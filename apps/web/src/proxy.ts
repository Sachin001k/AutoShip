import { NextResponse, type NextRequest } from "next/server";

/**
 * The panel can start deploys and spend your Claude plan, so it only answers on this
 * machine. For `pnpm dev:lan` (phone on the same Wi-Fi) set PANEL_PASSWORD in .env:
 * other devices then sign in with any username and that password.
 */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export function proxy(req: NextRequest) {
  const host = req.headers.get("host") ?? "";

  // Other websites open in your browser must not be able to start jobs or approve gates.
  if (req.method !== "GET" && req.method !== "HEAD") {
    let originHost = "";
    try {
      originHost = new URL(req.headers.get("origin") ?? "").host;
    } catch {
      /* missing or "null" origin */
    }
    if (originHost !== host) {
      return new NextResponse("Cross-site request refused", { status: 403 });
    }
  }

  if (LOCAL.test(host)) return NextResponse.next();

  const password = process.env.PANEL_PASSWORD;
  if (!password) {
    return new NextResponse("AutoShip panel: set PANEL_PASSWORD in .env to open it from another device.", { status: 403 });
  }
  const auth = req.headers.get("authorization") ?? "";
  const given = auth.startsWith("Basic ") ? atob(auth.slice(6)).split(":").slice(1).join(":") : "";
  if (given === password) return NextResponse.next();
  return new NextResponse("Sign in required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="AutoShip"' },
  });
}

export const config = { matcher: "/((?!_next/static|favicon.ico).*)" };
