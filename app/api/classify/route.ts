import { NextRequest, NextResponse } from "next/server";
import { parseStatement, type ColumnMapping } from "@/lib/parseStatement";
import { classifyAll } from "@/lib/classify";
import { reconcileCancellations } from "@/lib/reconcile";
import {
  parseReceiptPdf,
  receiptsToTransactions,
  type ReceiptInfo,
} from "@/lib/parseReceipts";
import { dedupeTransactions } from "@/lib/dedupe";
import { kvEnabled } from "@/lib/store";
import type { Transaction } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

type Mode = "excel" | "pdf" | "both";

// Step 1: parse + reconcile cancellations + classify. Returns JSON so the UI
// can show a review popup before generating the final files.
//
// 입력 모드(mode):
//   - excel : 카드 내역 엑셀에서 거래를 읽는다(영수증은 다운로드 단계에서 첨부).
//   - both  : 엑셀과 영수증(브라우저가 읽은 결과)을 모두 읽어, 건수가 더 많은 쪽으로
//             행을 만든다. 다른 쪽에만 있는 건은 행으로 넣지 않고 안내(otherOnly)만 한다.
//             (카드가 두 장이라 엑셀은 A카드, 영수증은 B카드인 경우 등)
//             카드 전표가 아닌 영수증(세금계산서 등)은 비교에서 빼고 항상 넣는다.
//   - pdf   : 엑셀 없이 영수증 PDF에서 직접 거래(시각/가맹점/금액/승인번호)를 읽는다.
// 엑셀/영수증 모두 여러 파일을 받을 수 있고, 승인번호 기준으로 중복을 제거한다.
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const mode = (String(form.get("mode") || "excel") as Mode) || "excel";

    // 열 매핑 override (엑셀 전용)
    const override: ColumnMapping = {};
    const keys: (keyof ColumnMapping)[] = [
      "merchant",
      "amount",
      "currency",
      "date",
    ];
    for (const k of keys) {
      const v = form.get(`col_${k}`);
      if (v !== null && v !== "") override[k] = Number(v);
    }
    const useOverride = Object.keys(override).length ? override : undefined;

    const excelFiles = form
      .getAll("file")
      .filter((f): f is File => f instanceof File && f.size > 0);
    const pdfFiles = form
      .getAll("receipts")
      .filter((f): f is File => f instanceof File && f.size > 0);

    let transactions: Transaction[] = [];
    let detectedMapping: ColumnMapping = {};
    const receiptInfo = { pageCount: 0, receipts: 0, errors: [] as string[] };
    // both 모드에서 실제로 행을 만든 쪽과, 다른 쪽에만 있는 건(안내용)
    let source: "excel" | "pdf" = mode === "pdf" ? "pdf" : "excel";
    let otherOnly: { date: string; merchant: string; amount: number }[] = [];
    let counts: { excel: number; pdf: number } | undefined;

    const receiptDataRaw = form.get("receiptData");
    if (mode === "both" && typeof receiptDataRaw === "string" && receiptDataRaw.length > 0) {
      if (excelFiles.length === 0)
        return NextResponse.json(
          { error: "카드 내역(엑셀) 파일을 첨부해 주세요." },
          { status: 400 },
        );
      const excelTx: Transaction[] = [];
      for (const f of excelFiles) {
        const res = parseStatement(Buffer.from(await f.arrayBuffer()), useOverride);
        if (Object.keys(detectedMapping).length === 0)
          detectedMapping = res.detectedMapping;
        excelTx.push(...res.transactions);
      }
      const pre = JSON.parse(receiptDataRaw) as {
        receipts?: ReceiptInfo[];
        pageCount?: number;
        errors?: string[];
      };
      const list = Array.isArray(pre.receipts) ? pre.receipts : [];
      receiptInfo.pageCount += pre.pageCount || 0;
      receiptInfo.receipts += list.length;
      if (Array.isArray(pre.errors)) receiptInfo.errors.push(...pre.errors);
      // 카드 매출전표가 아닌 영수증(세금계산서·결제앱 캡처 등)은 카드 내역 엑셀에 없으므로
      // 건수 비교에서 빼고, 어느 쪽을 쓰든 항상 행으로 넣는다.
      const pdfTx = receiptsToTransactions(list.filter((r) => !r.nonCard));
      // 같은 결제의 다른 서류에 붙는 서류(partOf)는 행으로 만들지 않는다
      const nonCardTx = receiptsToTransactions(list.filter((r) => r.nonCard && !r.partOf));

      const uniq = (arr: Transaction[]) =>
        dedupeTransactions(arr.map((t, i) => ({ ...t, rowIndex: i }))).unique;
      const ex = uniq(excelTx);
      const pd = uniq(pdfTx);
      counts = { excel: ex.length, pdf: pd.length };
      // 건수가 많은 쪽을 쓴다(같으면 엑셀).
      source = pd.length > ex.length ? "pdf" : "excel";
      const chosen = source === "pdf" ? pd : ex;
      const other = source === "pdf" ? ex : pd;
      transactions = [...(source === "pdf" ? pdfTx : excelTx), ...nonCardTx];
      otherOnly = onlyIn(other, chosen).map((t) => ({
        date: t.date ?? "",
        merchant: t.merchant,
        amount: typeof t.rawAmount === "number" ? t.rawAmount : t.amount,
      }));
    } else if (mode === "pdf") {
      // 브라우저가 /api/parse-receipts 로 조각 파싱한 결과(JSON)를 우선 받는다.
      // (Vercel 요청 본문 4.5MB 한도 때문에 큰 PDF는 통째로 못 올린다)
      if (typeof receiptDataRaw === "string" && receiptDataRaw.length > 0) {
        const pre = JSON.parse(receiptDataRaw) as {
          receipts?: ReceiptInfo[];
          pageCount?: number;
          errors?: string[];
        };
        const list = Array.isArray(pre.receipts) ? pre.receipts : [];
        receiptInfo.pageCount += pre.pageCount || 0;
        receiptInfo.receipts += list.length;
        if (Array.isArray(pre.errors)) receiptInfo.errors.push(...pre.errors);
        // 같은 결제의 다른 서류에 붙는 서류(partOf)는 행으로 만들지 않는다
        transactions.push(...receiptsToTransactions(list.filter((r) => !r.partOf)));
      } else if (pdfFiles.length === 0) {
        return NextResponse.json(
          { error: "영수증 PDF 파일을 첨부해 주세요." },
          { status: 400 },
        );
      } else {
        for (const f of pdfFiles) {
          const bytes = new Uint8Array(await f.arrayBuffer());
          const parsed = await parseReceiptPdf(bytes);
          if (parsed.error)
            receiptInfo.errors.push(`${f.name}: ${parsed.error}`);
          receiptInfo.pageCount += parsed.pageCount;
          receiptInfo.receipts += parsed.receipts.length;
          transactions.push(...receiptsToTransactions(parsed.receipts));
        }
      }
    } else {
      if (excelFiles.length === 0)
        return NextResponse.json(
          { error: "카드 내역(엑셀) 파일을 첨부해 주세요." },
          { status: 400 },
        );
      for (const f of excelFiles) {
        const buffer = Buffer.from(await f.arrayBuffer());
        const res = parseStatement(buffer, useOverride);
        if (Object.keys(detectedMapping).length === 0)
          detectedMapping = res.detectedMapping;
        transactions.push(...res.transactions);
      }
    }

    // 여러 파일을 합쳤으므로 rowIndex 를 전역 고유로 재부여한 뒤 중복 제거한다.
    transactions = transactions.map((t, i) => ({ ...t, rowIndex: i }));
    const rawCount = transactions.length;
    const { unique, removed } = dedupeTransactions(transactions);
    unique.forEach((t, i) => {
      t.rowIndex = i;
    });
    transactions = unique;

    if (transactions.length === 0) {
      return NextResponse.json(
        {
          error:
            source === "pdf"
              ? "영수증에서 거래를 인식하지 못했습니다. 카드사에서 발행한 영수증(매출전표) PDF인지 확인해 주세요."
              : "거래 내역을 찾지 못했습니다. 가맹점명/금액 열이 있는 카드 내역 파일인지 확인해 주세요.",
          detectedMapping,
          receiptInfo: source === "pdf" ? receiptInfo : undefined,
        },
        { status: 422 },
      );
    }

    // 취소/환불을 원결제와 정산(차감)한 뒤 분류한다.
    const { payments, questions, autoVoided, voidedAmount } =
      reconcileCancellations(transactions);

    const { results: classified, ai: aiDiagnostic } =
      await classifyAll(payments);

    const rows = classified.map((t) => {
      // PDF만 모드에서 금액/가맹점을 못 읽은 영수증 → 수동 입력 대상으로 표시.
      const needsManual =
        source === "pdf" && (!(t.amount > 0) || !t.merchant.trim());
      return {
        id: t.id,
        date: t.date ?? "",
        time: t.time ?? "",
        merchant: t.merchant,
        amount: t.amount,
        currency: t.currency || "KRW",
        approval: t.approval ?? "",
        merchantCategory: t.merchantCategory ?? "",
        isForeign: !!t.isForeign,
        group: t.group,
        category: t.category,
        source: t.source,
        confidence: t.confidence ?? null,
        cancelAmount: t.cancelAmount ?? null,
        needsReview: !!t.needsReview || needsManual,
        needsManual,
        noLearn: !!t.noLearn,
        suspectGateway: !!t.suspectGateway,
        summary: t.summary ?? "",
      };
    });

    const stats = {
      total: rows.length,
      expense: classified.filter((t) => t.group === "expense").length,
      travel: classified.filter((t) => t.group === "travel").length,
      needsReview: rows.filter((r) => r.needsReview).length,
      autoVoided,
      voidedAmount,
      cancelQuestions: questions.length,
      duplicatesRemoved: removed,
      filesProcessed: source === "pdf" ? pdfFiles.length : excelFiles.length,
      rawCount,
      mode,
    };

    return NextResponse.json({
      rows,
      stats,
      cancelQuestions: questions,
      detectedMapping,
      persistent: kvEnabled(),
      aiDiagnostic,
      receiptInfo: source === "pdf" ? receiptInfo : undefined,
      source,
      counts,
      otherOnly,
    });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json(
      { error: err?.message || "Classification failed" },
      { status: 500 },
    );
  }
}

// other 중에서 chosen 에 없는 건. 승인번호가 같거나, 날짜+금액(부호 포함)이 같으면 같은 건으로 본다.
function onlyIn(other: Transaction[], chosen: Transaction[]): Transaction[] {
  const appr = (t: Transaction) => String(t.approval ?? "").replace(/[^0-9]/g, "").replace(/^0+/, "");
  const amt = (t: Transaction) => Math.round(typeof t.rawAmount === "number" ? t.rawAmount : t.amount);
  const day = (t: Transaction) => String(t.date ?? "").replace(/[^0-9]/g, "").slice(0, 8);
  const byAppr = new Set(chosen.map(appr).filter(Boolean));
  const byKey = new Map<string, number>();
  for (const t of chosen) byKey.set(`${day(t)}|${amt(t)}`, (byKey.get(`${day(t)}|${amt(t)}`) || 0) + 1);
  const out: Transaction[] = [];
  for (const t of other) {
    const a = appr(t);
    if (a && byAppr.has(a)) continue;
    const k = `${day(t)}|${amt(t)}`;
    const n = byKey.get(k) || 0;
    if (n > 0) {
      byKey.set(k, n - 1);
      continue;
    }
    out.push(t);
  }
  return out;
}
