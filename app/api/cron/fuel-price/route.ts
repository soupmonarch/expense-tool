import { NextResponse } from "next/server";
import { fetchAndStoreToday } from "@/lib/fuelPrice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 매일 밤 Vercel Cron(vercel.json)이 불러 그날 휘발유 가격을 저장한다.
// 입력을 받지 않고 오피넷의 공개 가격만 저장하므로 누가 불러도 결과가 같다.
export async function GET() {
  try {
    return NextResponse.json({ ok: true, ...(await fetchAndStoreToday()) });
  } catch (e) {
    console.error("fuel cron failed:", (e as Error).message);
    return NextResponse.json({ ok: false, error: "유가를 저장하지 못했어요." }, { status: 502 });
  }
}
