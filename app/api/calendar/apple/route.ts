import { NextRequest, NextResponse } from "next/server";
import { CalError, appleServer, basicAuth, findHome } from "@/lib/caldav";
import { newOwner, ownerOf, saveConnection, setOwnerCookie } from "@/lib/calendarStore";
import { encryptionReady } from "@/lib/secretBox";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST: Apple 계정 이메일과 앱 암호로 실제 iCloud 에 로그인해 보고, 맞을 때만 암호화해서 저장한다.
export async function POST(req: NextRequest) {
  const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
  if (!encryptionReady()) return fail("관리자가 아직 Apple 캘린더 설정을 마치지 않았어요.", 503);
  const body = await req.json().catch(() => ({}));
  const user = typeof body.user === "string" ? body.user.trim() : "";
  const letters = typeof body.password === "string" ? body.password.replace(/[\s-]/g, "").toLowerCase() : "";
  if (!/^[^\s@:]+@[^\s@:]+$/.test(user) || user.length > 200) return fail("Apple 계정 이메일을 넣어 주세요.", 400);
  if (!/^[a-z]{16}$/.test(letters))
    return fail("앱 암호는 영어 16글자예요 (예: abcd-efgh-ijkl-mnop). Apple 계정 비밀번호는 넣지 마세요.", 400);
  const password = letters.match(/.{4}/g)!.join("-");
  try {
    await findHome(appleServer(), basicAuth(user, password));
  } catch (e) {
    if (e instanceof CalError) return fail(e.message, e.status);
    return fail("Apple 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.", 502);
  }
  try {
    const owner = ownerOf(req) || newOwner();
    await saveConnection(owner, "apple", { user, password });
    const res = NextResponse.json({ ok: true });
    setOwnerCookie(res, owner);
    return res;
  } catch {
    console.error("[calendar] saving apple connection failed");
    return fail("로그인은 됐지만 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.", 500);
  }
}
