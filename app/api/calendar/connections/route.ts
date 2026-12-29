import { NextRequest, NextResponse } from "next/server";
import { deleteConnection, getConnection, ownerOf } from "@/lib/calendarStore";
import { googleReady, revokeGoogle } from "@/lib/googleCalendar";
import { encryptionReady } from "@/lib/secretBox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mask = (mail: string) => mail.replace(/^(.{1,2})[^@]*/, "$1***");

// GET: 이 브라우저에 연결해 둔 캘린더 (암호·토큰은 절대 돌려주지 않는다)
export async function GET(req: NextRequest) {
  const owner = ownerOf(req);
  try {
    const [apple, google] = await Promise.all([getConnection(owner, "apple"), getConnection(owner, "google")]);
    return NextResponse.json({
      ready: { apple: encryptionReady(), google: encryptionReady() && googleReady() },
      apple: apple ? mask(apple.user) : null,
      google: !!google,
    });
  } catch {
    return NextResponse.json({ error: "캘린더 연결 상태를 확인하지 못했어요." }, { status: 502 });
  }
}

// DELETE: 저장해 둔 연결을 지운다. Google 은 받은 권한도 돌려준다.
export async function DELETE(req: NextRequest) {
  const { provider } = await req.json().catch(() => ({ provider: "" }));
  if (provider !== "apple" && provider !== "google") return NextResponse.json({ error: "모르는 캘린더예요." }, { status: 400 });
  const owner = ownerOf(req);
  if (!owner) return NextResponse.json({ ok: true });
  try {
    const google = provider === "google" ? await getConnection(owner, "google") : null;
    await deleteConnection(owner, provider);
    if (google) await revokeGoogle(google);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "연결을 지우지 못했어요. 다시 시도해 주세요." }, { status: 502 });
  }
}
