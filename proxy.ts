
// Optimistic auth gate: pages without the cookie go to /unlock, API calls get 401 JSON.
// Route handlers check auth again themselves (defense in depth).
import { NextResponse, type NextRequest } from "next/server";
import { isAuthed } from "@/lib/server";

const PUBLIC = /^\/(?:unlock|api\/auth)(?:\/|$)/;

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.test(pathname) || (await isAuthed(req))) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL("/unlock", req.url);
  url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  // Skip Next internals and static files (favicon.ico, icon.svg, images, fonts, ...).
  matcher: ["/((?!_next/|__nextjs|.*\\.(?:ico|svg|png|jpe?g|gif|webp|avif|txt|xml|webmanifest|woff2?)$).*)"],
};
