import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { allowVisitorMint, visitorIdFromRequest } from "./lib/rate-limit";
import { isPageLoad, mintSignedVisitorCookie, VISITOR_COOKIE } from "./lib/visitor-cookie";

export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  if (!isPageLoad(request.method, request.nextUrl.pathname)) {
    return response;
  }
  if (visitorIdFromRequest(request)) {
    return response;
  }
  if (!(await allowVisitorMint())) {
    return response;
  }
  const value = mintSignedVisitorCookie();
  if (!value) {
    return response;
  }
  response.cookies.set({
    name: VISITOR_COOKIE,
    value,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: request.nextUrl.protocol === "https:",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
