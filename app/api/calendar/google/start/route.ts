import { createHash, randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { GOOGLE_SCOPE, googleReady, redirectUri } from "@/lib/googleCalendar";
import { encryptionReady } from "@/lib/secretBox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET (새 창): Google 로그인 화면으로 보낸다. state·PKCE 로 다른 사람이 끼어들지 못하게 한다.
export async function GET(req: NextRequest) {
  if (!googleReady() || !encryptionReady())
    return new NextResponse("Google 캘린더 설정이 아직 끝나지 않았어요. 이 창을 닫아 주세요.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID as string,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: GOOGLE_SCOPE,
    access_type: "offline", // refresh_token 을 받는다
    prompt: "consent select_account", // 다시 연결할 때도 refresh_token 을 받도록
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  const res = NextResponse.redirect(url);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set("expense_google_state", `${state}.${verifier}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/calendar/google",
    maxAge: 600,
  });
  return res;
}
