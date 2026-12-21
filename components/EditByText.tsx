"use client";

// 글로 고치기: "12일 택시는 다 부산 출장으로 해줘" → 바뀔 내용을 먼저 보여 주고, 확인하면 바꾼다.
import { useState } from "react";
import { T } from "@/lib/theme";
import * as S from "./carAllowanceStyles";

export interface TextChange {
  id: number;
  title: string;
  lines: { label: string; before: string; after: string }[];
  description: string; // 날짜까지 붙인 문장 ("" 이면 그대로)
  category: string;
  remove: boolean;
}

export default function EditByText({
  ask,
  onApply,
  onUndo,
}: {
  ask: (request: string) => Promise<{ changes: TextChange[]; message: string }>;
  onApply: (list: TextChange[]) => void;
  onUndo: (() => void) | null; // 방금 바꾼 것 되돌리기
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<string | null>(null);
  const [list, setList] = useState<TextChange[] | null>(null);
  const [off, setOff] = useState<number[]>([]);
  const chosen = (list || []).filter((x) => !off.includes(x.id));

  async function send() {
    if (!text.trim() || busy) return;
    setBusy(true);
    setSay(null);
    try {
      const r = await ask(text.trim());
      setSay(r.message || (r.changes.length === 0 ? "바꿀 결제를 찾지 못했어요. 날짜나 가게 이름을 함께 적어 주세요." : null));
      setOff([]);
      setList(r.changes.length > 0 ? r.changes : null);
    } catch (e) {
      setSay((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ margin: "8px 0 14px" }}>
      <form
        style={{ display: "flex", gap: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          style={{ ...S.input, flex: 1 }}
          aria-label="글로 고치기"
          placeholder="✏️ 글로 고치기 — 예: 12일 택시는 다 부산 출장으로 해줘"
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" style={S.smallBtn} disabled={busy || !text.trim()}>
          {busy ? "찾는 중…" : "고치기"}
        </button>
      </form>
      {(say || onUndo) && (
        <div role="status" style={S.hint}>
          {say}{" "}
          {onUndo && (
            <button
              type="button"
              style={S.linkBtn}
              onClick={() => {
                onUndo();
                setSay("되돌렸어요.");
              }}
            >
              ↩ 방금 고친 것 되돌리기
            </button>
          )}
        </div>
      )}

      {list && (
        <div style={S.overlay}>
          <div style={{ ...S.box, maxWidth: 600 }} role="dialog" aria-label="바뀔 내용 확인">
            <h2 style={{ fontSize: 17, margin: "0 0 6px" }}>이렇게 바꿀까요?</h2>
            <div style={S.hint}>“{text.trim()}”</div>
            {say && <div style={{ ...S.notice, marginTop: 8 }}>{say}</div>}
            {list.map((x) => (
              <label
                key={x.id}
                style={{ display: "flex", gap: 10, padding: "10px 2px", borderBottom: `1px solid ${T.divider}`, cursor: "pointer" }}
              >
                <input
                  type="checkbox"
                  checked={!off.includes(x.id)}
                  onChange={(e) => setOff((p) => (e.target.checked ? p.filter((i) => i !== x.id) : [...p, x.id]))}
                />
                <span style={{ flex: 1, minWidth: 0, lineHeight: 1.55, overflowWrap: "anywhere" }}>
                  <b>{x.title}</b>
                  {x.remove && <div style={{ color: T.danger }}>엑셀에서 빼기</div>}
                  {x.lines.map((l) => (
                    <div key={l.label} style={{ fontSize: 12.5 }}>
                      <span style={{ color: T.textMuted }}>
                        {l.label}: <s>{l.before}</s>
                      </span>{" "}
                      → <b>{l.after}</b>
                    </div>
                  ))}
                </span>
              </label>
            ))}
            <div style={S.foot}>
              <span style={{ flex: 1, fontSize: 13.5 }}>{chosen.length}건</span>
              <button type="button" style={S.smallBtn} onClick={() => setList(null)}>
                취소
              </button>
              <button
                type="button"
                style={{ ...S.primary, ...(chosen.length === 0 ? { background: T.borderStrong } : null) }}
                disabled={chosen.length === 0}
                onClick={() => {
                  onApply(chosen);
                  setList(null);
                  setText("");
                  setSay(`${chosen.length}건을 고쳤어요.`);
                }}
              >
                바꾸기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
