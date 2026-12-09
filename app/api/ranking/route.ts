import { NextResponse } from "next/server";
import {
  getAllUsage,
  getHistory,
  getLearnedGatewayMap,
  getLearnedMap,
  normalizeMerchant,
} from "@/lib/store";
import { isPaymentGateway } from "@/lib/gateways";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOP = 30;

// GET: 가맹점 랭킹 (학습 데이터 화면용).
// 공개 화면이므로 가맹점명과 횟수만 내보낸다. 누가·언제·얼마인지는 담지 않는다.
export async function GET() {
  try {
    const [usage, history, learned, gateways] = await Promise.all([
      getAllUsage(),
      getHistory(1000),
      getLearnedMap(),
      getLearnedGatewayMap(),
    ]);
    const rows = new Map<string, { merchant: string; payments: number; saves: number }>();
    const get = (merchant: string) => {
      const key = normalizeMerchant(merchant);
      if (!key) return null;
      let row = rows.get(key);
      if (!row) rows.set(key, (row = { merchant: merchant.trim(), payments: 0, saves: 0 }));
      return row;
    };

    // 결제 횟수: 같은 내역을 여러 번 다운로드해도 한 번만 센다 (결제일·가맹점·금액 기준)
    const seen = new Set<string>();
    for (const u of usage) {
      for (const it of u.items || []) {
        const id = `${it.d}|${normalizeMerchant(it.m)}|${Math.round(it.a)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const row = get(it.m);
        if (row) row.payments++;
      }
    }
    // 분류 저장 횟수: 검토 화면·학습 데이터 화면에서 분류를 저장하거나 고친 횟수
    for (const h of history) {
      if (h.source === "delete") continue;
      const row = get(h.merchant);
      if (row) row.saves++;
    }

    const all = [...rows.entries()].map(([key, r]) => ({
      ...r,
      category: learned[key] || "",
      gateway: key in gateways || isPaymentGateway(r.merchant),
    }));
    const top = (field: "payments" | "saves") =>
      all
        .filter((r) => r[field] > 0)
        .sort((a, b) => b[field] - a[field] || a.merchant.localeCompare(b.merchant, "ko"))
        .slice(0, TOP);

    return NextResponse.json({ payments: top("payments"), saves: top("saves") });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "랭킹을 불러오지 못했어요." }, { status: 500 });
  }
}
