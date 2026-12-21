// AI(OpenAI) 토큰 사용량 기록. 관리자 메뉴의 "전체 사용량" 탭에서만 본다.
// 월(KST)·기능·모델별로 호출 수와 입력/출력 토큰을 더해 둔다. 글 내용이나 사용자 정보는 남기지 않는다.
// Vercel KV 해시 하나에 "2026-12|receipt|gpt-5.6-luna|in" 같은 칸을 두고 숫자를 더한다.

import { kv } from "@vercel/kv";
import { kvEnabled } from "./store";

const KEY = "expense_ai_usage";

export type AiFeature = "receipt" | "translate" | "classify" | "record" | "check" | "edit" | "voice"; // voice 는 토큰 대신 초

export interface AiUsageRow {
  month: string; // YYYY-MM (KST)
  feature: AiFeature;
  model: string;
  calls: number;
  input: number;
  output: number;
}

// OpenAI 응답의 usage 를 그대로 넘긴다. 저장에 실패해도 원래 기능은 계속된다.
export async function recordAiUsage(
  feature: AiFeature,
  model: string,
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null,
): Promise<void> {
  if (!kvEnabled()) return;
  const month = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const base = `${month}|${feature}|${model.replace(/\|/g, "")}`;
  try {
    await Promise.all([
      kv.hincrby(KEY, `${base}|calls`, 1),
      kv.hincrby(KEY, `${base}|in`, Math.max(0, Math.round(usage?.prompt_tokens || 0))),
      kv.hincrby(KEY, `${base}|out`, Math.max(0, Math.round(usage?.completion_tokens || 0))),
    ]);
  } catch (e) {
    console.error("AI usage record failed:", e);
  }
}

export async function getAiUsage(): Promise<AiUsageRow[]> {
  if (!kvEnabled()) return [];
  try {
    const map = await kv.hgetall<Record<string, unknown>>(KEY);
    const rows = new Map<string, AiUsageRow>();
    for (const [field, value] of Object.entries(map || {})) {
      const [month, feature, model, kind] = field.split("|");
      const id = `${month}|${feature}|${model}`;
      const row =
        rows.get(id) || { month, feature: feature as AiFeature, model, calls: 0, input: 0, output: 0 };
      if (kind === "calls") row.calls = Number(value) || 0;
      if (kind === "in") row.input = Number(value) || 0;
      if (kind === "out") row.output = Number(value) || 0;
      rows.set(id, row);
    }
    return [...rows.values()];
  } catch (e) {
    console.error("AI usage read failed:", e);
    return [];
  }
}
