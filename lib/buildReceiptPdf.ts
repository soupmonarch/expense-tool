// 엑셀 행(순번대로) ↔ 영수증 매칭 후, pdf-lib 로 영수증을 잘라
// 한 페이지에 하나씩 엑셀 순번과 동일하게 나열한 PDF를 만든다.
//
// 규칙(사용자 확정):
//  - 정상 거래        : 영수증 1장 = 1페이지 (엑셀 순번과 동일)
//  - 부분취소/수수료 : 한 페이지에 구매+취소 영수증 둘 다 (좌=구매, 우=취소)
//  - 전액상쇄(순액 0) : 엑셀·PDF 모두에서 제외 (이미 reconcile 단계에서 빠짐)
//  - 매칭 안 되는 영수증 : PDF에서 제외, 리포트로만 알림

import { PDFDocument, StandardFonts } from "pdf-lib";
import { drawTag, TAG_HEIGHT, type PageTag, type StampMode, type TagGroup } from "./pageTag";
import { normalizeMerchant } from "./normalize";
import {
  approvalKey,
  type ReceiptBox,
  type ReceiptInfo,
} from "./parseReceipts";
import { docIdOf } from "./groupDocs";

export interface RowMeta {
  approval?: string; // 결제 승인번호
  merchant: string;
  amount?: number; // 영수증에 찍혔을 원화 금액 (모르면 비움: 외화 등)
  date?: string; // 결제일
  cancel?: { amount: number }; // 부분취소 행 → 취소 영수증도 같이 첨부
  label?: string; // 날짜·금액 도장 글
}

export interface Half {
  page: number;
  side: "L" | "R";
  // 그리드형 양식(한 컬럼에 여러 장): 이 영수증의 실제 crop 영역
  box?: ReceiptBox;
}

export interface MatchPlan {
  // 각 원소 = 한 출력 페이지에 들어갈 반쪽 면 목록(1개=단일, 2개=구매+취소)
  pages: Half[][];
  tags: PageTag[]; // pages 와 같은 순서: 각 페이지가 엑셀 몇 번째 줄의 증빙인지
  matchedRows: number; // 영수증을 찾은 행 수
  missingRows: number; // 영수증을 못 찾은 행 수
  rowMatched: boolean[]; // 입력 행 순서대로 구매 영수증을 찾았는지 (화면 표시용)
  rowByName: boolean[]; // 승인번호가 아니라 가맹점명으로 맞춘 행 (사용자 확인 필요)
  rowHalves: (Half[] | null)[]; // 입력 행 순서대로 붙일 영수증 조각 (미리보기용)
}

export interface MatchSummary {
  expense: MatchPlan;
  travel: MatchPlan;
  leftover: ReceiptInfo[]; // 어느 행에도 매칭되지 않은 영수증
}

// 공유 영수증 풀에서 expense → travel 순서로 소비하며 매칭
export function matchReceipts(
  expenseRows: RowMeta[],
  travelRows: RowMeta[],
  receipts: ReceiptInfo[],
): MatchSummary {
  const used = new Set<number>(); // receipts 배열 인덱스

  // 같은 결제의 다른 서류에 함께 붙는 서류(partOf)는 행과 직접 짝짓지 않는다
  receipts.forEach((r, i) => {
    if (r.partOf) used.add(i);
  });
  const byApproval = new Map<string, number>();
  receipts.forEach((r, i) => {
    if (r.partOf) return;
    const k = approvalKey(r.approval);
    if (k && !byApproval.has(k)) byApproval.set(k, i);
  });

  function takeCancel(meta: RowMeta): number {
    if (!meta.cancel) return -1;
    const target = normalizeMerchant(meta.merchant);
    const want = meta.cancel.amount;
    // 취소 영수증은 보통 승인번호가 비어있다. 가맹점명 + 금액으로 찾는다.
    let best = -1;
    for (let i = 0; i < receipts.length; i++) {
      if (used.has(i)) continue;
      if (normalizeMerchant(receipts[i].merchant) !== target) continue;
      const blank = !receipts[i].approval;
      const amtClose = want > 0 && Math.abs(receipts[i].amount - want) <= 1;
      if (blank && amtClose) return i;
      if (blank && best < 0) best = i;
      if (amtClose && best < 0) best = i;
    }
    return best;
  }

  // 구매 영수증 짝짓기.
  // 1) 모든 행의 승인번호를 먼저 맞춘다 (이름으로 맞추는 행이 다른 행의 영수증을 가져가지 않게).
  // 2) 남은 행만 가맹점명 + 금액으로 맞추고 '확인 필요'로 표시한다.
  const all = [...expenseRows, ...travelRows];
  const purchase: number[] = all.map(() => -1);
  const byName: boolean[] = all.map(() => false);
  all.forEach((meta, row) => {
    const k = approvalKey(meta.approval || "");
    const idx = k ? byApproval.get(k) : undefined;
    if (idx !== undefined && !used.has(idx)) {
      purchase[row] = idx;
      used.add(idx);
    }
  });

  const day = (d?: string) => String(d || "").replace(/[^0-9]/g, "").slice(0, 8);
  const sameAmount = (meta: RowMeta, r: ReceiptInfo) =>
    meta.amount !== undefined && r.amount > 0 && Math.abs(r.amount - meta.amount) <= 1;
  // 확실한 조건부터: 금액+날짜 → 금액 → 금액을 비교할 수 없는 경우(영수증 금액을 못 읽음, 외화)
  const rules: ((meta: RowMeta, r: ReceiptInfo) => boolean)[] = [
    (meta, r) => sameAmount(meta, r) && !!day(meta.date) && day(meta.date) === day(r.date),
    sameAmount,
    (meta, r) => meta.amount === undefined || r.amount <= 0,
  ];
  // 영수증과 카드내역은 띄어쓰기가 자주 다르다("바다향 횟집" / "바다향횟집"). 금액을 함께 보므로 공백은 무시한다.
  const nameKey = (name: string) => normalizeMerchant(name).replace(/\s/g, "");
  for (const rule of rules) {
    all.forEach((meta, row) => {
      if (purchase[row] >= 0) return;
      const target = nameKey(meta.merchant);
      const idx = receipts.findIndex(
        (r, i) => !used.has(i) && !!r.approval && !r.canceled && nameKey(r.merchant) === target && rule(meta, r),
      );
      if (idx >= 0) {
        purchase[row] = idx;
        byName[row] = true;
        used.add(idx);
      }
    });
  }

  function planFor(rows: RowMeta[], offset: number, group: TagGroup): MatchPlan {
    const pages: Half[][] = [];
    const tags: PageTag[] = [];
    const rowMatched: boolean[] = [];
    const rowByName: boolean[] = [];
    const rowHalves: (Half[] | null)[] = [];
    let matched = 0;
    let missing = 0;
    rows.forEach((meta, i) => {
      const halves: Half[] = [];
      const before = pages.length;
      const pIdx = purchase[offset + i];
      rowMatched.push(pIdx >= 0);
      rowByName.push(byName[offset + i]);
      if (pIdx >= 0) {
        halves.push({
          page: receipts[pIdx].page,
          side: receipts[pIdx].side,
          box: receipts[pIdx].box,
        });
        matched++;
      } else {
        missing++;
      }
      const cIdx = takeCancel(meta);
      if (cIdx >= 0) {
        used.add(cIdx);
        halves.push({
          page: receipts[cIdx].page,
          side: receipts[cIdx].side,
          box: receipts[cIdx].box,
        });
      }
      if (halves.length > 0) pages.push(halves);
      // 같은 결제의 다른 서류(세금계산서 등)는 대표 영수증 뒤에 한 장씩 붙인다
      const extra: Half[] = [];
      if (pIdx >= 0) {
        const id = docIdOf(receipts[pIdx]);
        receipts.forEach((r) => {
          if (r.partOf === id) extra.push({ page: r.page, side: r.side, box: r.box });
        });
      }
      for (const h of extra) pages.push([h]);
      const total = pages.length - before;
      for (let part = 1; part <= total; part++) tags.push({ group, nos: [i + 1], part, total, label: meta.label });
      const all = [...halves, ...extra];
      rowHalves.push(all.length > 0 ? all : null);
    });
    return { pages, tags, matchedRows: matched, missingRows: missing, rowMatched, rowByName, rowHalves };
  }

  const expense = planFor(expenseRows, 0, "Other");
  const travel = planFor(travelRows, expenseRows.length, "Travel");
  // 묶인 서류는 대표 서류가 행과 짝지어졌으면 붙었고, 아니면 대표와 함께 남는다
  const placed = new Set<string>();
  all.forEach((_, row) => {
    if (purchase[row] >= 0) placed.add(docIdOf(receipts[purchase[row]]));
  });
  const leftover = receipts.filter(
    (r, i) => (r.partOf ? !placed.has(r.partOf) : !used.has(i)),
  );
  return { expense, travel, leftover };
}

// 행에서 영수증과 비교할 금액: 원화만, 부분취소는 취소 전 금액.
export function receiptAmount(row: {
  amount?: number;
  currency?: string;
  cancel?: { amount: number };
}): number | undefined {
  if (row.currency && row.currency !== "KRW") return undefined;
  const v = Math.abs(Number(row.amount) || 0) + (row.cancel?.amount || 0);
  return v > 0 ? v : undefined;
}

// plan 대로 원본 PDF를 잘라 새 PDF를 구성한다.
export async function renderReceiptPdf(
  srcBytes: Uint8Array,
  plan: MatchPlan,
  stamp: StampMode = "row", // 맨 위에 찍을 것
): Promise<Uint8Array> {
  const src = await PDFDocument.load(srcBytes);
  const out = await PDFDocument.create();

  // 모든 출력 페이지는 A4 세로 고정. 영수증 이미지는 비율을 유지한 채
  // 페이지에 최대한 크게 맞춰 중앙 배치한다.
  const A4_W = 595.28;
  const A4_H = 841.89;
  const MARGIN = 24;
  const GAP = 16;

  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const font = await out.embedFont(StandardFonts.Helvetica);

  for (const [pageIdx, group] of plan.pages.entries()) {
    const embeds = [];
    for (const half of group) {
      const srcPage = src.getPage(half.page);
      const size = srcPage.getSize();
      const mid = size.width / 2;
      const box =
        half.box ??
        (half.side === "L"
          ? { left: 0, bottom: 0, right: mid, top: size.height }
          : { left: mid, bottom: 0, right: size.width, top: size.height });
      const emb = await out.embedPage(srcPage, box);
      embeds.push(emb);
    }

    const np = out.addPage([A4_W, A4_H]);
    const availW = A4_W - MARGIN * 2;
    // 맨 위 번호 칸(TAG_HEIGHT)을 비우고 그 아래에 영수증을 놓는다
    const availH = stamp !== "none" ? A4_H - MARGIN - TAG_HEIGHT - 6 : A4_H - MARGIN * 2;
    if (stamp !== "none") drawTag(np, bold, font, plan.tags[pageIdx], stamp);

    if (embeds.length === 1) {
      // 단일 영수증: A4 한 페이지에 비율 유지로 최대한 크게 중앙 배치.
      const e = embeds[0];
      const scale = Math.min(availW / e.width, availH / e.height);
      const w = e.width * scale;
      const h = e.height * scale;
      np.drawPage(e, {
        x: (A4_W - w) / 2,
        y: MARGIN + (availH - h) / 2,
        width: w,
        height: h,
      });
    } else {
      // 구매(좌) + 취소(우): A4 한 페이지에 좌우로 나란히, 각각 최대한 크게.
      const cellW = (availW - GAP) / 2;
      const placed = embeds.map((e) => {
        const scale = Math.min(cellW / e.width, availH / e.height);
        return { e, w: e.width * scale, h: e.height * scale };
      });
      const totalW =
        placed.reduce((a, p) => a + p.w, 0) + GAP * (placed.length - 1);
      let x = (A4_W - totalW) / 2;
      for (const p of placed) {
        const y = MARGIN + (availH - p.h) / 2;
        np.drawPage(p.e, { x, y, width: p.w, height: p.h });
        x += p.w + GAP;
      }
    }
  }

  // 빈 그룹(매칭 영수증 없음) 대비 — 페이지가 하나도 없으면 안내 페이지 1장
  if (out.getPageCount() === 0) {
    out.addPage([A4_W, A4_H]);
  }
  return await out.save();
}
