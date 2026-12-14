// 통신비·하이패스 서류(AI 가 읽은 ExtraDoc)를 엑셀 행으로 바꾸는 규칙.
//
// 통신비 (KR-TELEPHONE EXPENSES)
//   - 원화 명세서(KT 등): (청구 총액 - 국제로밍) 을 최대 80,000원까지 1행,
//     국제로밍 요금은 금액 그대로 따로 1행.
//   - 외화 명세서(China Unicom 등): 8만원 한도와 별개로 청구 총액 그대로 1행 (그 통화로).
// 하이패스 (KR-Domestic Business Travel - Parking and Toll Charges)
//   - 올린 하이패스 영수증을 모두 더해 1행. 파일 끝에 "총: N건/M원" 합계가 찍혀 있으면
//     그 파일은 합계를 쓰고(빠짐없이 정확), 합계가 없는 파일만 건별로 더한다.
//     같은 통행(날짜·시각·금액)이 두 파일에 있으면 한 번만 센다.

import type { ExtraDoc } from "./parseReceipts";

export const PHONE_CATEGORY = "KR-TELEPHONE EXPENSES";
export const TOLL_CATEGORY = "KR-Domestic Business Travel - Parking and Toll Charges";
export const PHONE_CAP_KRW = 80_000;

export interface ExtraRowDraft {
  kind: "phone" | "roaming" | "toll";
  pages: number[]; // 이 행에 붙일 영수증 페이지 (합친 PDF 기준, 0부터)
  date: string; // YYYY.MM.DD
  merchant: string;
  amount: number;
  currency: string;
  category: string;
  description: string; // 엑셀 Description (영어)
  note?: string; // 화면 안내 (예: "청구 129,310원 · 로밍 8,577원 → 8만원 한도")
}

const won = (n: number) => Math.round(n).toLocaleString("ko-KR");

// "2026.07" → 그 달 마지막 날 "2026.07.31"
function monthEnd(period: string): string {
  const m = period.match(/^(20\d{2})\.(\d{2})$/);
  if (!m) return "";
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  return `${m[1]}.${m[2]}.${String(last).padStart(2, "0")}`;
}

function fileOf(page: number, starts: number[]): number {
  let f = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= page) f = i;
  return f;
}

export function extraRows(extras: ExtraDoc[] | undefined, starts: number[] = [0]): ExtraRowDraft[] {
  const out: ExtraRowDraft[] = [];
  const list = extras || [];

  for (const d of list.filter((x) => x.kind === "phone")) {
    const label = [d.merchant || "Phone", d.period].filter(Boolean).join(" ");
    // 날짜는 발행일이 아니라 청구월(账期 등)의 마지막 날. 청구월을 못 읽으면 발행일.
    const date = (d.period && monthEnd(d.period)) || d.date || "";
    const carrier = d.merchant || "Phone";
    const month = d.period ? ` (${d.period})` : "";
    if (d.currency === "KRW") {
      const roaming = Math.max(0, Math.round(d.roaming || 0));
      const base = Math.max(0, Math.round(d.total) - roaming);
      const capped = Math.min(base, PHONE_CAP_KRW);
      if (capped > 0)
        out.push({
          kind: "phone",
          pages: [d.page],
          date,
          merchant: label,
          amount: capped,
          currency: "KRW",
          category: PHONE_CATEGORY,
          description: `Telephone bill - ${carrier}${month}`,
          note:
            `청구 ${won(d.total)}원` +
            (roaming ? ` - 로밍 ${won(roaming)}원` : "") +
            (base > PHONE_CAP_KRW ? ` → 한도 ${won(PHONE_CAP_KRW)}원` : ""),
        });
      if (roaming > 0)
        out.push({
          kind: "roaming",
          pages: [],
          date,
          merchant: `${d.merchant || "Phone"} roaming${d.period ? ` ${d.period}` : ""}`,
          amount: roaming,
          currency: "KRW",
          category: PHONE_CATEGORY,
          description: `International roaming - ${carrier}${month}`,
          note: "로밍 요금 (8만원 한도와 별도)",
        });
    } else if (d.total > 0) {
      out.push({
        kind: "phone",
        pages: [d.page],
        date,
        merchant: label,
        amount: Math.round(d.total * 100) / 100,
        currency: d.currency,
        category: PHONE_CATEGORY,
        description: `Telephone bill - ${carrier}${month}`,
        note: "해외 통신비 (8만원 한도와 별도)",
      });
    }
  }

  const tolls = list.filter((x) => x.kind === "toll");
  if (tolls.length > 0) {
    const byFile = new Map<number, ExtraDoc[]>();
    for (const t of tolls) {
      const f = fileOf(t.page, starts);
      byFile.set(f, [...(byFile.get(f) || []), t]);
    }
    const key = (x: { date: string; time: string; amount: number }) =>
      `${x.date.replace(/\D/g, "")}|${x.time.replace(/\D/g, "")}|${x.amount}`;
    let total = 0;
    let count = 0;
    const covered = new Set<string>();
    const loose: { date: string; time: string; amount: number }[] = [];
    for (const docs of byFile.values()) {
      const stmt = Math.max(0, ...docs.map((d) => d.statementTotal || 0));
      const items = docs.flatMap((d) => d.items || []);
      if (stmt > 0) {
        total += stmt;
        const n = Math.max(0, ...docs.map((d) => d.statementCount || 0));
        count += n || items.length;
        for (const it of items) covered.add(key(it));
      } else loose.push(...items);
    }
    const seen = new Set<string>();
    for (const it of loose) {
      const k = key(it);
      if (covered.has(k) || seen.has(k)) continue;
      seen.add(k);
      total += it.amount;
      count++;
    }
    const dates = tolls.map((t) => t.date || "").filter(Boolean).sort();
    const last = dates[dates.length - 1] || "";
    if (total > 0)
      out.push({
        kind: "toll",
        pages: tolls.map((t) => t.page).sort((a, b) => a - b),
        date: last,
        merchant: `Hi-pass${last ? ` ${last.slice(0, 7)}` : ""}`,
        amount: total,
        currency: "KRW",
        category: TOLL_CATEGORY,
        description: `Hi-pass toll ${count} ${count === 1 ? "time" : "times"}${last ? ` (${last.slice(0, 7)})` : ""}`,
        note: `하이패스 ${count}건 합계 (영수증 ${tolls.length}페이지)`,
      });
  }
  return out;
}
