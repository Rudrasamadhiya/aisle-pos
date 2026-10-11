import { NextResponse, type NextRequest } from "next/server";

/** Edge gate on cookie presence only; the session itself is verified server-side. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!req.cookies.has("aisle_admin") && !pathname.startsWith("/login")) {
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
