import { NextResponse, type NextRequest } from "next/server";

/** Request header naming the page being rendered, for the view-as page audit (src/lib/server/page-session.ts). */
export const PAGE_PATH_HEADER = "x-yoma-page-path";

/**
 * Passes the page's path to server rendering (layouts and pages are not told it otherwise). Always
 * overwritten here, so a client cannot set it. The path only: never the query string.
 */
export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set(PAGE_PATH_HEADER, req.nextUrl.pathname.slice(0, 300));
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico|icon.svg|.*\\.(?:png|jpg|svg|webm|mp4|vtt|woff2?|css|js)$).*)"],
};
