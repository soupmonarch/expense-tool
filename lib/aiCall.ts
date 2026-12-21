// 서버 전용: '똑똑한 AI'(RECORD_AI_MODEL)에게 묻고 JSON 으로 받는다. 내 기록·점검·글로 고치기가 함께 쓴다.
import OpenAI from "openai";
import { DEFAULT_AI_MODEL, RECORD_AI_MODEL, isReasoningModel } from "./aiModel";
import { recordAiUsage, type AiFeature } from "./aiUsage";

export const NO_KEY = "지금은 AI를 쓸 수 없어요 (서버에 AI 키가 없어요).";

export async function askSmartJson(
  feature: AiFeature,
  system: string,
  user: OpenAI.Chat.Completions.ChatCompletionUserMessageParam["content"],
): Promise<any> {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 55_000, maxRetries: 0 });
  let model = process.env.OPENAI_RECORD_MODEL || RECORD_AI_MODEL;
  const ask = () =>
    client.chat.completions.create({
      model,
      ...(isReasoningModel(model) ? { reasoning_effort: "low" } : { temperature: 0 }),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    } as any);
  let resp: Awaited<ReturnType<typeof ask>>;
  try {
    resp = await ask();
  } catch (e) {
    // 이 OpenAI 계정에서 그 모델을 못 쓰면 기본 모델로 한 번 더
    const status = (e as { status?: number }).status;
    if ((status !== 403 && status !== 404) || model === DEFAULT_AI_MODEL) throw e;
    console.error(`${feature}: model ${model} unavailable (${status}), using ${DEFAULT_AI_MODEL}`);
    model = DEFAULT_AI_MODEL;
    resp = await ask();
  }
  await recordAiUsage(feature, model, resp.usage);
  return JSON.parse(resp.choices[0]?.message?.content || "{}");
}

// 결제 목록을 AI 에 보낼 짧은 모양으로 (번호 i 로만 가리킨다)
export interface AiRow {
  i: number;
  date: string;
  time: string;
  merchant: string;
  amount: number;
  currency: string;
  category: string;
  description: string;
}
const s = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
export function cleanRows(list: unknown): AiRow[] {
  return (Array.isArray(list) ? list : []).slice(0, 300).map((r, i) => ({
    i,
    date: s(r?.date, 10),
    time: s(r?.time, 5),
    merchant: s(r?.merchant, 60),
    amount: Number(r?.amount) || 0,
    currency: s(r?.currency, 3),
    category: s(r?.category, 80),
    description: s(r?.description, 200),
  }));
}
export const cleanText = s;

// AI 가 쓴 Description: 영어만, 뒤에 붙은 날짜는 뗀다 (날짜는 화면 코드가 결제일로 붙인다)
export const cleanDesc = (v: unknown) => {
  const t = s(v, 120).replace(/\s*\(20\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}\)\s*$/, "");
  return /[A-Za-z]/.test(t) && !/[^\x20-\x7EÀ-ɏ]/.test(t) ? t : "";
};
