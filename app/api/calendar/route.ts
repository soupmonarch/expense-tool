import { NextRequest, NextResponse } from "next/server";
import { CalError, appleServer, basicAuth, isungrowServer, readCaldav } from "@/lib/caldav";
import { getConnection, ownerOf } from "@/lib/calendarStore";
import { readGoogle } from "@/lib/googleCalendar";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST: 캘린더에서 기간 안 일정을 '읽기만' 해서 돌려준다. provider 로 나뉜다.
// - isungrow: ID·비밀번호를 이 요청에서만 쓰고 저장하지 않는다.
// - apple / google: 저장해 둔 연결(암호화)을 쓴다.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("요청 형식이 올바르지 않아요.", 400);
  const provider = body.provider ?? "isungrow";
  const from = String(body.from || "");
  const to = String(body.to || "");
  if (!DATE.test(from) || !DATE.test(to) || from > to) return fail("기간이 올바르지 않아요.", 400);
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 400) return fail("기간은 1년 안으로 정해 주세요.", 400);

  try {
    if (provider === "google") return NextResponse.json(await readGoogle(ownerOf(req), from, to));
    if (provider === "apple") {
      const saved = await getConnection(ownerOf(req), "apple");
      if (!saved) return fail("Apple 캘린더를 다시 연결해 주세요.", 401);
      return NextResponse.json(await readCaldav(appleServer(), basicAuth(saved.user, saved.password), from, to));
    }
    if (provider !== "isungrow") return fail("모르는 캘린더예요.", 400);
    const user = typeof body.user === "string" ? body.user.trim() : "";
    const password = typeof body.password === "string" ? body.password.trim() : "";
    if (!user || !password || user.length > 200 || password.length > 200)
      return fail("사용자 이름과 비밀번호를 넣어 주세요.", 400);
    return NextResponse.json(await readCaldav(isungrowServer(), basicAuth(user, password), from, to));
  } catch (e) {
    if (e instanceof CalError) return fail(e.message, e.status);
    // 원인 메시지에 계정 정보가 섞이지 않도록 일반 문구만 돌려준다.
    return fail("캘린더 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.", 502);
  }
}
