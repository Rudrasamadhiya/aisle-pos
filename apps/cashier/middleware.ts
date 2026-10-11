import { NextResponse, type NextRequest } from "next/server";

/**
 * Edge gate: no staff cookie -> login page. This only checks presence; the
 * cookie's signature and the session's validity are verified server-side on
 * every request (middleware runs on the edge and cannot reach MongoDB).
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has("aisle_staff");
  if (!hasSession && !pathname.startsWith("/login")) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: { code: "unauthorized", message: "Please sign in" } }, { status: 401 });
    }
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/|favicon|api/auth/login|api/health|.*\\.(?:svg|png|ico|webp)$).*)"],
};
