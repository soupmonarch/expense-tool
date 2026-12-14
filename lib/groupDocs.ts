// 한 결제에 서류가 여러 장인 경우 (보고용으로 결제 화면 + 세금계산서 여러 장 등)를 찾아
// 한 줄로 묶는다. 묶인 서류(partOf)는 엑셀 행이 되지 않고, 대표 서류의 행에 영수증으로 함께 붙는다.
//
//   ① 같은 서류: 카드 영수증이 아닌 서류끼리 금액·통화가 같고, 서류 번호가 같거나
//      날짜가 같거나 가게 이름이 비슷하면 같은 결제로 본다.
//   ② 나눠 발행: 한 서류의 금액이 다른 서류 2~6장의 합과 정확히 같으면(통화 같고 60일 안)
//      큰 쪽이 결제, 작은 쪽들이 그 결제의 세금계산서로 본다.
//      예) 알리페이 결제 26,800 CNY = 发票 9,300 + 9,000 + 8,500
// 카드 매출전표는 그 자체가 카드 결제 1건이므로 묶지 않는다.

import type { ReceiptInfo } from "./parseReceipts";

export const docIdOf = (r: ReceiptInfo): string => `${r.page}:${r.side}:${r.approval || ""}`;

const cur = (r: ReceiptInfo) => r.amountCurrency || "KRW";
const cents = (n: number) => Math.round(n * 100);
const nameKey = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣一-鿿]/g, "").slice(0, 6);
function days(d?: string): number | null {
  const m = String(d || "").match(/(20\d{2})\D(\d{2})\D(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000 : null;
}
function near(a: ReceiptInfo, b: ReceiptInfo, limit: number): boolean {
  const x = days(a.date);
  const y = days(b.date);
  return x === null || y === null || Math.abs(x - y) <= limit;
}

// 합이 target 인 2~6개 조합 (후보는 큰 금액부터, 최대 14개만 본다)
function subsetSum(items: { i: number; c: number }[], target: number): number[] | null {
  const list = [...items].sort((a, b) => b.c - a.c).slice(0, 14);
  const pick: number[] = [];
  function dfs(start: number, left: number): boolean {
    if (left === 0) return pick.length >= 2;
    if (pick.length >= 6) return false;
    for (let k = start; k < list.length; k++) {
      if (list[k].c > left) continue;
      pick.push(list[k].i);
      if (dfs(k + 1, left - list[k].c)) return true;
      pick.pop();
    }
    return false;
  }
  return dfs(0, target) ? [...pick] : null;
}

export function groupSupportingDocs(receipts: ReceiptInfo[]): ReceiptInfo[] {
  const docs = receipts
    .map((r, i) => ({ r, i }))
    .filter((x) => x.r.nonCard && x.r.amount > 0 && !x.r.canceled)
    // 같은 결제의 서류 중 날짜가 이른 것(실제 결제일)을 대표로 삼는다
    .sort((a, b) => (days(a.r.date) ?? 1e9) - (days(b.r.date) ?? 1e9) || a.i - b.i);
  if (docs.length < 2) return receipts;
  const parent = new Map<number, number>(); // 묶인 서류 → 대표 서류

  // ① 같은 서류
  for (let a = 0; a < docs.length; a++) {
    if (parent.has(docs[a].i)) continue;
    for (let b = a + 1; b < docs.length; b++) {
      const x = docs[a].r;
      const y = docs[b].r;
      if (parent.has(docs[b].i) || cur(x) !== cur(y) || cents(x.amount) !== cents(y.amount)) continue;
      const sameNo = !!x.approval && x.approval === y.approval;
      const sameDay = !!x.date && x.date === y.date;
      const similar = nameKey(x.merchant).length >= 4 && nameKey(x.merchant) === nameKey(y.merchant);
      if (sameNo || ((sameDay || similar) && near(x, y, 60))) parent.set(docs[b].i, docs[a].i);
    }
  }

  // ② 나눠 발행 (결제 1건 = 세금계산서 여러 장)
  const roots = docs.filter((x) => !parent.has(x.i));
  const payments = new Set<number>(); // 다른 서류들을 묶은 결제 (다시 다른 결제에 묶이지 않게)
  for (const p of [...roots].sort((a, b) => b.r.amount - a.r.amount)) {
    if (parent.has(p.i)) continue;
    const cands = roots
      .filter(
        (x) =>
          x.i !== p.i &&
          !parent.has(x.i) &&
          !payments.has(x.i) &&
          cur(x.r) === cur(p.r) &&
          x.r.amount < p.r.amount &&
          near(x.r, p.r, 60),
      )
      .map((x) => ({ i: x.i, c: cents(x.r.amount) }));
    if (cands.length < 2 || parent.has(p.i)) continue;
    const found = subsetSum(cands, cents(p.r.amount));
    if (found) {
      for (const i of found) parent.set(i, p.i);
      payments.add(p.i);
    }
  }

  if (parent.size === 0) return receipts;
  const root = (i: number): number => (parent.has(i) ? root(parent.get(i)!) : i);
  return receipts.map((r, i) =>
    parent.has(i) ? { ...r, partOf: docIdOf(receipts[root(i)]) } : r,
  );
}
