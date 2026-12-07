import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { DEFAULT_AI_MODEL, isReasoningModel } from "@/lib/aiModel";
import { recordAiUsage } from "@/lib/aiUsage";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST {texts: string[], kind?}: 한글·중국어 글을 Description 에 쓸 영어로 바꾼다 (글이 OpenAI로 전송됨).
//   kind "calendar"(기본): 일정 제목 → 상대(회사·사람) 이름, 장소 → 장소 이름
//   kind "merchant": 가맹점명 → 영어 상호
//   kind "sentence": 사용자가 직접 쓴 설명 → 영어 설명
// 결과: {names: {원문: 영어}}
const RULES: Record<string, { lines: string[]; max: number }> = {
  calendar: {
    max: 40,
    lines: [
      "You turn Korean/Chinese calendar event titles and places into short English for an expense report.",
      "For an event title, return ONLY the counterpart: the company, client or person met (e.g. '삼성전자 미팅' -> 'Samsung Electronics',",
      "'김철수 대표 점심' -> 'CEO Kim Cheol-su', '和阿里巴巴开会' -> 'Alibaba'). If there is no counterpart, return a 2-4 word English topic.",
      "For a place, return the place name in English (romanize proper nouns, e.g. '강남역' -> 'Gangnam Station').",
      "Use common official English names for well-known companies. No dates, no quotes, max 40 characters.",
    ],
  },
  merchant: {
    max: 40,
    lines: [
      "You turn Korean/Chinese merchant names into short English names for an expense report.",
      "Use the official English brand name if well known, otherwise romanize the proper noun and translate the business type",
      "(e.g. '한강정한식당' -> 'Hangangjeong Korean Restaurant'). No quotes, max 40 characters.",
    ],
  },
  sentence: {
    max: 200,
    lines: [
      "You translate an expense report description written in Korean/Chinese (possibly mixed with English) into short, natural English.",
      "Keep company names, person names, places, amounts and any date such as (2026.12.08) unchanged in meaning. Do not add facts.",
    ],
  },
};

export async function POST(req: NextRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "지금은 AI를 쓸 수 없어요 (서버에 AI 키가 없어요)." }, { status: 503 });

  let texts: string[] = [];
  let rule = RULES.calendar;
  try {
    const body = await req.json();
    texts = Array.isArray(body.texts) ? body.texts : [];
    if (body.kind === "merchant" || body.kind === "sentence") rule = RULES[body.kind];
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않아요." }, { status: 400 });
  }
  texts = [...new Set(texts.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim().slice(0, 200)))].slice(0, 80);
  if (texts.length === 0) return NextResponse.json({ names: {} });

  const model = process.env.OPENAI_MODEL || DEFAULT_AI_MODEL;
  const system = [
    ...rule.lines,
    'Reply as JSON: {"results":[{"i":0,"en":"..."}]} with one result per input index.',
  ].join(" ");
  const user = JSON.stringify(texts.map((t, i) => ({ i, text: t })));

  try {
    const client = new OpenAI({ apiKey });
    const resp = await client.chat.completions.create({
      model,
      ...(isReasoningModel(model) ? { reasoning_effort: "low" } : { temperature: 0 }),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    } as any);
    await recordAiUsage("translate", model, resp.usage);
    const parsed = JSON.parse(resp.choices[0]?.message?.content || "{}") as {
      results?: { i: number; en: string }[];
    };
    const names: Record<string, string> = {};
    for (const r of parsed.results || []) {
      const src = texts[r.i];
      const en = String(r.en || "")
        .replace(/[^\x20-\x7EÀ-ɏ]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, rule.max);
      if (src && en) names[src] = en;
    }
    return NextResponse.json({ names });
  } catch {
    return NextResponse.json({ error: "AI로 영어로 바꾸지 못했어요. 직접 고쳐 주세요." }, { status: 502 });
  }
}
