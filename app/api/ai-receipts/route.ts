import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { DEFAULT_AI_MODEL, isReasoningModel } from "@/lib/aiModel";
import { recordAiUsage } from "@/lib/aiUsage";

export const runtime = "nodejs";
export const maxDuration = 60;

// AI 영수증 인식: 브라우저가 그린 PDF 한 페이지(또는 사진) 그림(JPEG)을 받아
// AI(이미지 입력 모델)가 페이지 종류를 판단하고 필요한 값을 읽는다.
//   receipts : 카드 매출전표·가게 영수증·세금계산서(发票)·결제앱 캡처·항공권 등 결제 1건씩
//   phone    : 휴대폰 요금 명세서 (KT, SKT, China Unicom …)
//   toll     : 하이패스·통행료 영수증 (한 페이지에 여러 장)
//   none     : 그 밖의 것 (채팅 캡처, 승인 화면 등)
// 양식이 정해져 있지 않으므로 처음 보는 영수증·외국어 영수증도 읽을 수 있다.
// 그림은 저장하지 않고 OpenAI 호출에만 쓴다.

const MAX_IMAGE_CHARS = 4_000_000; // data URL 길이 상한 (Vercel 요청 4.5MB 한도 안쪽)

const SYSTEM_PROMPT = [
  "You read ONE page image from a bundle of expense documents submitted by an employee of a Korean company.",
  "First decide the page kind:",
  '- "receipts": credit-card sales slips (매출전표), store receipts, tax invoices (发票, 세금계산서), payment-app screenshots (Alipay, WeChat Pay), flight itineraries/e-tickets with a price — documents that each prove one payment',
  '- "phone": a mobile phone bill from a telecom such as KT, SKT, LG U+, China Unicom (中国联通/联合网络通信), China Mobile, China Telecom. This INCLUDES a tax invoice (电子发票/发票) whose items are telecom service fees (通信服务费, 电信服务, 话费) — that is kind "phone", not "receipts"',
  '- "toll": highway toll receipts (하이패스, 통행료, 한국도로공사 영수증), usually many small receipts on one page',
  '- "none": anything else (chat screenshots, approvals, blank or cover pages)',
  "",
  'For kind "receipts", return receipts: one object per payment, in reading order (top-to-bottom, left-to-right):',
  '- card: true if it is a credit-card sales slip showing a card number, false otherwise',
  '- approval: the card approval number (승인번호) digits only, or ""',
  '- docNo: for non-card documents, the invoice number (发票号码), order number (订单号) or ticket number, digits only, or ""',
  "- merchant: the merchant/seller name exactly as printed (join it if wrapped onto two lines). If it is not Korean or English, translate it into short natural English without legal suffixes such as Co., Ltd. (e.g. 合肥市槿尚餐饮管理有限公司 → Hefei Jinshang Catering). For flights use the airline and route (e.g. Qatar Airways DOH-PVG)",
  '- amount and amountCurrency: if a KRW amount (원, KRW) is printed, amount is that KRW total as a positive integer and amountCurrency is "KRW" (for foreign card slips use the KRW line, never the foreign amount). If NO KRW amount is printed at all (e.g. a Chinese invoice in ¥/元), amount is the total in the printed currency with decimals and amountCurrency is its 3-letter code (CNY for ¥/元/RMB, QAR, USD, SGD …)',
  '- currency: foreign card slips print a second amount line under the KRW total (e.g. "22.00 USD", "100.00 CNY", "159,000.00 KRW"). Return the 3-letter code of that line, or ""',
  "- canceled: true only for a cancellation/refund (취소, 환불, 退款, refund) or a negative amount on a card slip. In payment apps a normal payment is shown with a minus sign — that is NOT a refund",
  '- date: payment date as "YYYY.MM.DD" (for invoices the issue date; for flight itineraries/e-tickets the departure date of the first flight), time: "HH:mm" (24h), or "" if missing',
  '- period: if the document states the billing month it is for (账期 202607, 청구월, 이용월), return it as "YYYY.MM", else ""',
  '- summary: a short English phrase (max 60 chars) saying what was paid for, usable as an expense description, without the date. e.g. "Flight Doha-Shanghai (Qatar Airways QR870)", "Dinner at Hefei Jinshang Catering", "Hotel 2 nights - Hilton Doha", "Taxi". Use "" for a plain card slip whose merchant name already says it',
  "- box: [x0, y0, x1, y1] the area covering the whole receipt as fractions 0..1 of the page width/height, origin top-left",
  "",
  'For kind "phone", return phone: {carrier (English, e.g. "KT", "China Unicom"), period: the BILLING month "YYYY.MM" — the month the bill is for (청구월, e.g. "2026년9월 요금" → 2026.09; 账期 202607 in the remarks 备注 → 2026.07), NOT the invoice issue date (开票日期), total: the total amount billed on this bill (총청구요금 / 合计) as a number, roaming: the sum of all international roaming charges (국제로밍) included in that total, 0 if none, currency: 3-letter code of the bill, date: issue or due date "YYYY.MM.DD"}',
  "",
  'For kind "toll", return toll: {items: every individual toll receipt on the page as {date "YYYY.MM.DD", time "HH:mm", amount integer KRW actually paid}, statementTotal: the overall total if the page prints a summary like "총: 25건/87320원", else 0, statementCount: the number of receipts in that summary (25 in the example), else 0}',
  "",
  "Do not invent values. Ignore card numbers and personal data other than the fields above.",
  'Respond with JSON only: {"kind": "...", "receipts": [...], "phone": {...} or null, "toll": {...} or null}.',
].join("\n");

const num = (v: unknown): number =>
  Number(String(v ?? "").replace(/[^0-9.\-]/g, "")) || 0;
const code3 = (v: unknown): string =>
  /^[A-Z]{3}$/.test(String(v ?? "").trim()) ? String(v).trim() : "";
const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "서버에 OPENAI_API_KEY가 설정되지 않아 AI 인식을 쓸 수 없습니다." },
        { status: 503 },
      );
    }
    const body = (await req.json().catch(() => ({}))) as { image?: string };
    const image = typeof body.image === "string" ? body.image : "";
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) {
      return NextResponse.json({ error: "영수증 그림이 없습니다." }, { status: 400 });
    }
    if (image.length > MAX_IMAGE_CHARS) {
      return NextResponse.json({ error: "영수증 그림이 너무 큽니다." }, { status: 413 });
    }

    const model =
      process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || DEFAULT_AI_MODEL;
    const client = new OpenAI({ apiKey });
    const resp = await client.chat.completions.create({
      model,
      ...(isReasoningModel(model) ? { reasoning_effort: "low" } : { temperature: 0 }),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "이 페이지의 종류를 판단하고 값을 읽어 주세요." },
            { type: "image_url", image_url: { url: image, detail: "high" } },
          ],
        },
      ],
    } as any);
    await recordAiUsage("receipt", model, resp.usage);

    const parsed = JSON.parse(resp.choices[0]?.message?.content || "{}") as {
      kind?: string;
      receipts?: unknown[];
      phone?: Record<string, unknown> | null;
      toll?: Record<string, unknown> | null;
    };
    const kind = ["receipts", "phone", "toll", "none"].includes(String(parsed.kind))
      ? String(parsed.kind)
      : "receipts";
    const receipts = (kind === "receipts" && Array.isArray(parsed.receipts) ? parsed.receipts : [])
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
      .map((r) => {
        const amountCurrency = code3(r.amountCurrency) || "KRW";
        const raw = Math.abs(num(r.amount));
        return {
          card: r.card !== false,
          approval: String(r.approval ?? "").replace(/[^0-9]/g, ""),
          docNo: String(r.docNo ?? "").replace(/[^0-9]/g, "").slice(0, 40),
          merchant: str(r.merchant, 120),
          // 원화는 정수, 현지 통화는 소수점 둘째 자리까지
          amount: amountCurrency === "KRW" ? Math.round(raw) : Math.round(raw * 100) / 100,
          amountCurrency,
          canceled: r.canceled === true,
          currency: code3(r.currency),
          date: str(r.date, 10),
          time: str(r.time, 5),
          summary: str(r.summary, 80),
          period: /^20\d{2}\.\d{2}$/.test(str(r.period, 7)) ? str(r.period, 7) : "",
          box:
            Array.isArray(r.box) && r.box.length === 4 && r.box.every((v) => typeof v === "number")
              ? (r.box as number[])
              : null,
        };
      });
    const ph = kind === "phone" && parsed.phone && typeof parsed.phone === "object" ? parsed.phone : null;
    const phone = ph
      ? {
          carrier: str(ph.carrier, 60),
          period: str(ph.period, 7),
          total: Math.abs(num(ph.total)),
          roaming: Math.abs(num(ph.roaming)),
          currency: code3(ph.currency) || "KRW",
          date: str(ph.date, 10),
        }
      : null;
    const tl = kind === "toll" && parsed.toll && typeof parsed.toll === "object" ? parsed.toll : null;
    const toll = tl
      ? {
          items: (Array.isArray(tl.items) ? tl.items : [])
            .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
            .map((x) => ({ date: str(x.date, 10), time: str(x.time, 5), amount: Math.round(Math.abs(num(x.amount))) }))
            .filter((x) => x.amount > 0),
          statementTotal: Math.round(Math.abs(num(tl.statementTotal))),
          statementCount: Math.round(Math.abs(num(tl.statementCount))),
        }
      : null;

    return NextResponse.json({
      kind,
      receipts,
      phone,
      toll,
      model,
      usage: {
        input: resp.usage?.prompt_tokens ?? 0,
        output: resp.usage?.completion_tokens ?? 0,
      },
    });
  } catch (err: any) {
    console.error("AI receipt read failed:", err);
    return NextResponse.json(
      { error: err?.message || "AI 영수증 인식에 실패했습니다." },
      { status: 500 },
    );
  }
}
