import { NextRequest, NextResponse } from "next/server";
import { fuelPriceOn } from "@/lib/fuelPrice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET ?date=YYYY-MM-DD → {price: 그날 전국 평균 보통휘발유 가격(원/L) 또는 null}
export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date") || "";
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date))
    return NextResponse.json({ error: "날짜 형식이 올바르지 않아요." }, { status: 400 });
  return NextResponse.json({ date, price: await fuelPriceOn(date) });
}
