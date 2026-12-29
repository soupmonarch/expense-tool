// 서버 전용: AI 대화 수집 (기능 개선용, 화면에 수집한다고 알린다).
// - 남기는 것: 사용자가 적은 말, AI 답, 결과. 이름·IP·기기와 결제 목록·넣은 파일은 남기지 않는다.
// - 90일이 지나면 지운다. '되돌리기'는 같은 목록에 따로 한 줄 남기고 읽을 때 합친다.
import { randomBytes } from "crypto";
import { kvEnabled, kvStore } from "./store";

const KEY = "expense_chat_log";
const KEEP = 90 * 86400000;
const MAX = 3000;

export type ChatOutcome = "done" | "reply" | "unmet" | "miss" | "error";
export interface ChatLog {
  id: string;
  at: string;
  text: string;
  reply: string;
  outcome: ChatOutcome;
  unmet?: string; // AI 가 못 해 준 일 한 줄 요약
  undone?: boolean;
}
type Line = ChatLog | { undo: string };

const g = globalThis as unknown as { __chatLog?: { score: number; line: Line }[] };
const memory = (g.__chatLog ||= []);

async function add(line: Line): Promise<void> {
  const score = Date.now();
  if (kvEnabled()) {
    try {
      await Promise.all([
        kvStore.zadd(KEY, { score, member: JSON.stringify(line) }),
        kvStore.zremrangebyscore(KEY, 0, score - KEEP),
      ]);
      return;
    } catch {
      console.error("chat log write failed");
      if (process.env.NODE_ENV === "production") return;
    }
  }
  memory.push({ score, line });
}

export const newChatLogId = () => randomBytes(9).toString("hex");
export const isChatLogId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{18}$/.test(v);
export const saveChatLog = (log: ChatLog) => add(log);
export const markChatUndone = (id: string) => add({ undo: id });

export async function getChatLogs(): Promise<ChatLog[]> {
  const since = Date.now() - KEEP;
  let lines: Line[] = memory.filter((m) => m.score >= since).map((m) => m.line);
  if (kvEnabled()) {
    try {
      const raw = await kvStore.zrange<unknown[]>(KEY, "+inf", since, { byScore: true, rev: true, offset: 0, count: MAX });
      lines = [...lines, ...raw.map((x) => (typeof x === "string" ? JSON.parse(x) : x) as Line)];
    } catch {
      console.error("chat log read failed");
    }
  }
  const undone = new Set(lines.flatMap((l) => ("undo" in l ? [l.undo] : [])));
  return lines
    .filter((l): l is ChatLog => !("undo" in l))
    .map((l) => (undone.has(l.id) ? { ...l, undone: true } : l))
    .sort((a, b) => b.at.localeCompare(a.at));
}
