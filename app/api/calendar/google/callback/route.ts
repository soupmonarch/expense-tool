import { NextRequest, NextResponse } from "next/server";
import { CalError } from "@/lib/caldav";
import { newOwner, ownerOf, saveConnection, setOwnerCookie } from "@/lib/calendarStore";
import { exchangeCode, redirectUri } from "@/lib/googleCalendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET (새 창): Google 이 로그인 뒤 돌려보내는 곳. 결과를 원래 화면에 알리고 창을 닫는다.
// text 에는 우리가 정한 문장만 넣는다 (주소에 온 글자를 화면에 쓰지 않는다).
function page(ok: boolean, text: string) {
  const res = new NextResponse(
    `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Google 캘린더</title>
<body style="font-family:sans-serif;text-align:center;padding:60px 20px;color:#333"><p style="font-size:18px">${ok ? "✅" : "⚠️"} ${text}</p><p>이 창은 닫아도 돼요.</p>
<script>try{new BroadcastChannel("expense-calendar").postMessage({ok:${ok}})}catch(e){}${ok ? "setTimeout(function(){window.close()},800)" : ""}</script></body></html>`,
    { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );
  res.cookies.set("expense_google_state", "", { path: "/api/calendar/google", maxAge: 0 });
  return res;
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const [state, verifier] = (req.cookies.get("expense_google_state")?.value || "").split(".");
  if (!state || !verifier || q.get("state") !== state) return page(false, "연결 시간이 지났어요. 다시 눌러 주세요.");
  if (q.get("error")) return page(false, "Google 연결을 취소했어요.");
  const code = q.get("code");
  if (!code) return page(false, "Google 연결에 실패했어요. 다시 시도해 주세요.");
  try {
    const secret = await exchangeCode(code, verifier, redirectUri(req));
    const owner = ownerOf(req) || newOwner();
    await saveConnection(owner, "google", secret);
    const res = page(true, "Google 캘린더를 연결했어요.");
    setOwnerCookie(res, owner);
    return res;
  } catch (e) {
    if (!(e instanceof CalError)) console.error("[google calendar] connect failed");
    return page(false, e instanceof CalError ? e.message : "Google 연결에 실패했어요. 다시 시도해 주세요.");
  }
}
