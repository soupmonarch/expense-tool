// Description 학습: 사용자가 직접 고친 문장을 가맹점별로 이 브라우저에만 기억해 두고,
// 같은 가맹점이 다시 나오면 제안한다. 고객명이 들어갈 수 있어 서버에 올리거나 다른 사람과 나누지 않는다.

import { descDate } from "./description";
import { normalizeMerchant } from "./normalize";

const STORE = "expense_tool_desc_memory";
const PER_MERCHANT = 2; // 가맹점마다 최근 문장 몇 개
const MAX_MERCHANTS = 300;

export type DescMemory = Record<string, { t: string[]; at: number }>;

// 날짜 괄호를 뗀 문장 틀: "Team lunch (2026.12.08)" -> "Team lunch"
function stripDate(text: string): string {
  return text
    .replace(/\(\s*20\d{2}[.\-/]\s*\d{1,2}[.\-/]\s*\d{1,2}\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function loadDescMemory(): DescMemory {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) || "{}");
    return v && typeof v === "object" ? (v as DescMemory) : {};
  } catch {
    return {};
  }
}

export function saveDescMemory(memory: DescMemory): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(memory));
  } catch {
    /* 저장 공간이 없으면 기억하지 않는다 */
  }
}

export function rememberDesc(memory: DescMemory, merchant: string, text: string): DescMemory {
  const key = normalizeMerchant(merchant);
  const t = stripDate(text);
  if (!key || !t) return memory;
  const list = [t, ...(memory[key]?.t || []).filter((x) => x !== t)].slice(0, PER_MERCHANT);
  const next: DescMemory = { ...memory, [key]: { t: list, at: Date.now() } };
  const keys = Object.keys(next);
  if (keys.length > MAX_MERCHANTS) {
    keys.sort((a, b) => next[a].at - next[b].at);
    for (const old of keys.slice(0, keys.length - MAX_MERCHANTS)) delete next[old];
  }
  return next;
}

export function forgetDesc(memory: DescMemory, merchant: string, text: string): DescMemory {
  const key = normalizeMerchant(merchant);
  if (!memory[key]) return memory;
  const t = memory[key].t.filter((x) => x !== text);
  const next = { ...memory };
  if (t.length) next[key] = { ...memory[key], t };
  else delete next[key];
  return next;
}

export const rememberedFor = (memory: DescMemory, merchant: string): string[] =>
  memory[normalizeMerchant(merchant)]?.t || [];

// 기억한 문장에 이번 결제 날짜를 붙인다.
export function withRowDate(text: string, date?: string): string {
  const d = descDate(date);
  return d ? `${text} (${d})` : text;
}
