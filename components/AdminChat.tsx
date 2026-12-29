"use client";

// 관리자: AI 대화 모음. 못 해 준 부탁·되돌린 말을 보고 다음에 만들 기능을 정한다.
import { useState, type CSSProperties } from "react";
import { T } from "@/lib/theme";
import type { ChatLog } from "@/lib/chatLog";

type Filter = "problem" | "unmet" | "undone" | "error" | "all";
const isMiss = (c: ChatLog) => c.outcome === "unmet" || c.outcome === "miss";
const FILTERS: { key: Filter; label: string; test: (c: ChatLog) => boolean }[] = [
  { key: "problem", label: "문제 있던 것 모두", test: (c) => isMiss(c) || !!c.undone || c.outcome === "error" },
  { key: "unmet", label: "못 한 부탁", test: isMiss },
  { key: "undone", label: "되돌린 말", test: (c) => !!c.undone },
  { key: "error", label: "오류", test: (c) => c.outcome === "error" },
  { key: "all", label: "전체", test: () => true },
];
const LABEL: Record<ChatLog["outcome"], string> = {
  done: "✅ 처리함",
  reply: "💬 답만 함",
  unmet: "🙅 못 함",
  miss: "❓ 못 알아들음",
  error: "⚠️ 오류",
};
const at = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function AdminChat({ chats }: { chats: ChatLog[] }) {
  const [f, setF] = useState<Filter>("problem");
  const [n, setN] = useState(100);
  const list = chats.filter(FILTERS.find((x) => x.key === f)!.test);
  return (
    <div>
      <p style={note}>최근 90일 대화예요. 누가 말했는지와 넣은 파일은 남기지 않아요.</p>
      <div style={row}>
        {FILTERS.map((x) => (
          <button key={x.key} type="button" aria-pressed={f === x.key} style={f === x.key ? chipOn : chip} onClick={() => { setF(x.key); setN(100); }}>
            {x.label} {chats.filter(x.test).length}
          </button>
        ))}
      </div>
      {list.length === 0 && <p style={note}>아직 없어요.</p>}
      {list.slice(0, n).map((c) => (
        <div key={c.id} style={card}>
          <div style={meta}>
            {at(c.at)} · {LABEL[c.outcome]}
            {c.undone ? " · ↩ 되돌림" : ""}
          </div>
          {c.unmet && <div style={{ fontWeight: 700, marginTop: 4 }}>{c.unmet}</div>}
          <div style={say}>{c.text}</div>
          {c.reply && <div style={{ ...say, color: T.textMuted }}>↳ {c.reply}</div>}
        </div>
      ))}
      {list.length > n && (
        <button type="button" style={chip} onClick={() => setN(n + 100)}>
          더 보기
        </button>
      )}
    </div>
  );
}

const note: CSSProperties = { fontSize: 13, color: T.textMuted, margin: "12px 0" };
const row: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 };
const chip: CSSProperties = { padding: "6px 11px", borderRadius: 999, border: `1px solid ${T.border}`, background: T.surface, color: T.textSub, fontSize: 13, cursor: "pointer" };
const chipOn: CSSProperties = { ...chip, background: T.primary, borderColor: T.primary, color: T.surface, fontWeight: 700 };
const card: CSSProperties = { border: `1px solid ${T.border}`, borderRadius: 10, padding: "10px 12px", marginBottom: 8, fontSize: 14, color: T.text };
const meta: CSSProperties = { fontSize: 12, color: T.textFaint };
const say: CSSProperties = { marginTop: 4, whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.5 };
