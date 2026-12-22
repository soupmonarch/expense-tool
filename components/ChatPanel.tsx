"use client";

// 검토 창 오른쪽 'AI에게 말하기': 무엇이든 적거나 파일을 넣으면 알아서 적용하고, 한 일을 대화로 보여 준다.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { T } from "@/lib/theme";
import type { RecFile, RecItem } from "@/lib/records";

const ICON: Record<RecItem["kind"], string> = { meal: "🍽️", drive: "🚗", trip: "🧳", other: "📌" };
const day = (d: string) => d.slice(5).replace("-", ".");

export interface ImportOffer {
  key: string;
  text: ReactNode;
  onOpen: () => void;
}
// AI 가 바꾼 결제 한 줄. 되돌릴 때 쓸 이전 값도 함께 둔다.
export interface ChatChange {
  id: number;
  title: string;
  lines: { label: string; before: string; after: string }[];
  description: string; // 날짜까지 붙인 문장 ("" 이면 그대로)
  category: string;
  remove: boolean;
  prevEdit?: string; // 전에 직접 고친 문장 (없었으면 undefined)
  prevCategory: string;
}
export interface ChatMsg {
  id: string;
  who: "me" | "ai";
  text: string;
  busy?: boolean;
  fileId?: string; // 넣은 자료 카드
  changes?: ChatChange[];
  trips?: { start: string; end: string; abroad?: { country: string; krw: number }; label: string }[]; // 넣은 출장 일비
  done?: string[]; // 그 밖에 한 일 (다시 넣기, 자차 출장, 통신비, 설정 …)
  revert?: ChatRevert; // 되돌릴 때 쓸 이전 값
  undone?: boolean;
}
export interface ChatRevert {
  restored?: number[];
  ok?: { id: number; needsReview?: boolean; aiCheck?: boolean }[];
  carIds?: string[];
  phoneKeys?: string[];
  stamp?: string;
  name?: string;
  empNo?: string;
}

export default function ChatPanel({
  messages,
  files,
  results,
  focus,
  offers,
  calendar,
  calendarOn,
  calendarFocus,
  visible,
  onUndo,
  onSee,
  onRemove,
  onAsReceipt,
}: {
  messages: ChatMsg[];
  files: RecFile[];
  results: Record<string, { filled: number; maybe: number }>;
  focus: string | null; // 출처를 눌러 보러 온 기록 id
  offers: ImportOffer[];
  calendar: ReactNode; // iSungrow 연결 칸
  calendarOn: boolean;
  calendarFocus: string | null; // 출처를 눌러 보러 온 일정
  visible: boolean;
  onUndo: (msgId: string) => void;
  onSee: (id: number) => void;
  onRemove: (id: string) => void;
  onAsReceipt: (f: RecFile) => void;
}) {
  const [calOpen, setCalOpen] = useState(false);
  const end = useRef<HTMLDivElement | null>(null);
  const last = messages[messages.length - 1];
  const reading = files.filter((f) => f.status === "reading").length;

  useEffect(() => {
    if (visible && last) end.current?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, last?.busy, reading, offers.length, visible]);
  useEffect(() => {
    if (calendarFocus) setCalOpen(true);
  }, [calendarFocus]);

  return (
    <div style={{ width: "100%" }}>
      <div style={calBox}>
        <button type="button" style={calToggle} aria-expanded={calOpen} onClick={() => setCalOpen(!calOpen)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/isungrow.png" alt="" width={18} height={18} style={{ borderRadius: 4 }} />
          <span style={{ flex: 1 }}>iSungrow 캘린더 연동하기{calendarOn ? " ✅" : ""}</span>
          <span style={{ color: T.textFaint }}>{calOpen ? "▾" : "▸"}</span>
        </button>
        {calOpen && <div style={{ padding: "0 12px 12px" }}>{calendar}</div>}
        {calendarFocus && <div style={{ ...quote, ...hot, margin: "0 12px 12px" }}>📅 {calendarFocus}</div>}
      </div>

      <div style={bubbleAi}>
        편하게 말해 주세요. 알아서 넣고, 바꾼 건 언제든 되돌릴 수 있어요.
        <div style={{ ...hint, marginTop: 4 }}>
          · 8일 저녁은 삼성물산 김 부장님이랑 먹었어
          <br />· 12일 택시는 다 부산 출장으로 해줘
          <br />· 10월 12~15일 베트남 출장 412,350원으로 넣어줘
          <br />· 3일 과천에서 대구 차로 다녀왔어, 고객 미팅
          <br />· 아까 뺀 파스타집 다시 넣고 다운로드해줘
          <br />· 메모, 표, PDF, 엑셀, 사진, 녹음은 끌어다 놓기
        </div>
        <div style={{ ...hint, marginTop: 6 }}>
          🔒 적은 글, 넣은 자료, 결제 목록은 AI(OpenAI)로 보내 읽기만 하고 이 사이트에는 저장하지 않아요. 다른 사람 목소리가
          담긴 녹음은 동의를 받고 넣어 주세요.
        </div>
      </div>

      {messages.map((m) => {
        const f = m.fileId ? files.find((x) => x.id === m.fileId) : undefined;
        if (!m.text && !m.busy && !m.changes?.length && !m.trips?.length && !m.done?.length && !f) return null;
        if (m.who === "me")
          return (
            <div key={m.id} style={bubbleMe}>
              {m.text}
            </div>
          );
        return (
          <div key={m.id} style={bubbleAi} role="status">
            {m.busy && <span style={{ color: T.textMuted }}>생각하는 중…</span>}
            {m.changes && m.changes.length > 0 && (
              <Changes list={m.changes} undone={!!m.undone} onUndo={() => onUndo(m.id)} onSee={onSee} />
            )}
            {!!(m.trips?.length || m.done?.length) && (
              <div style={{ marginBottom: 4, ...(m.undone ? { opacity: 0.55 } : null) }}>
                <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                  <b style={{ flex: 1 }}>
                    {m.done?.length
                      ? m.undone
                        ? "↩ 되돌렸어요"
                        : `✅ ${(m.trips?.length || 0) + m.done.length}건을 처리했어요`
                      : m.undone
                        ? `↩ 출장 일비 ${m.trips!.length}건을 뺐어요`
                        : `✅ 출장 일비 ${m.trips!.length}건을 넣었어요`}
                  </b>
                  {!m.undone && !m.changes?.length && (
                    <button type="button" style={link} onClick={() => onUndo(m.id)}>
                      되돌리기
                    </button>
                  )}
                </div>
                {[...(m.trips || []).map((t) => t.label), ...(m.done || [])].map((t, i) => (
                  <div key={i} style={itemBox}>
                    {t}
                  </div>
                ))}
              </div>
            )}
            {m.text && <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>}
            {f && (
              <FileCard
                f={f}
                focus={focus}
                filled={results[f.id]?.filled || 0}
                maybe={results[f.id]?.maybe || 0}
                onRemove={onRemove}
                onAsReceipt={onAsReceipt}
              />
            )}
          </div>
        );
      })}
      {offers.map((o) => (
        <div key={o.key} style={offer}>
          <div style={{ flex: 1 }}>{o.text}</div>
          <button type="button" style={btnMain} onClick={o.onOpen}>
            확인하고 넣기
          </button>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

function Changes({
  list,
  undone,
  onUndo,
  onSee,
}: {
  list: ChatChange[];
  undone: boolean;
  onUndo: () => void;
  onSee: (id: number) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 4);
  return (
    <div style={{ marginBottom: 4, ...(undone ? { opacity: 0.55 } : null) }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <b style={{ flex: 1 }}>{undone ? `↩ ${list.length}건을 되돌렸어요` : `✅ ${list.length}건을 고쳤어요`}</b>
        {!undone && (
          <button type="button" style={link} onClick={onUndo}>
            되돌리기
          </button>
        )}
      </div>
      {shown.map((x) => (
        <div key={x.id} style={itemBox}>
          {x.remove ? (
            <b>{x.title}</b>
          ) : (
            <button type="button" style={{ ...link, fontWeight: 600, textAlign: "left" }} onClick={() => onSee(x.id)}>
              {x.title}
            </button>
          )}
          {x.remove && <div style={{ color: T.danger }}>엑셀에서 뺐어요</div>}
          {x.lines.map((l) => (
            <div key={l.label} title={`전: ${l.before}`} style={{ overflowWrap: "anywhere" }}>
              {l.after}
            </div>
          ))}
        </div>
      ))}
      {list.length > 4 && (
        <button type="button" style={{ ...link, marginTop: 6 }} onClick={() => setAll(!all)}>
          {all ? "접기" : `${list.length - 4}건 더 보기`}
        </button>
      )}
    </div>
  );
}

function FileCard({
  f,
  focus,
  filled,
  maybe,
  onRemove,
  onAsReceipt,
}: {
  f: RecFile;
  focus: string | null;
  filled: number;
  maybe: number;
  onRemove: (id: string) => void;
  onAsReceipt: (f: RecFile) => void;
}) {
  const [open, setOpen] = useState(false);
  const focusRef = useRef<HTMLDivElement | null>(null);
  const mine = f.items.some((r) => r.id === focus);
  const expanded = open || mine;
  useEffect(() => {
    if (mine) focusRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus, mine]);
  return (
    <div style={fileBox}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={fileName} title={f.name}>
          📄 {f.name}
        </span>
        <button
          type="button"
          style={xBtn}
          aria-label={`${f.name} 빼기`}
          title="빼기 (이미 고른 문장은 남아요)"
          onClick={() => onRemove(f.id)}
        >
          ✕
        </button>
      </div>
      {f.status === "reading" && <div style={hint}>🤖 {f.note}</div>}
      {f.status === "error" && <div style={{ ...hint, color: T.danger }}>{f.note}</div>}
      {f.status === "done" && f.kind === "receipt" && (
        <div style={{ ...hint, color: T.warningText }}>
          영수증 같아요. 영수증으로 넣을까요?{" "}
          {f.file && (
            <button type="button" style={link} onClick={() => onAsReceipt(f)}>
              영수증으로 넣기
            </button>
          )}
        </div>
      )}
      {f.status === "done" && f.kind === "card" && (
        <div style={{ ...hint, color: T.warningText }}>카드 내역 같아요. 이 창을 닫고 첫 화면에 넣어 주세요.</div>
      )}
      {f.status === "done" && f.kind === "record" && (
        <>
          <button
            type="button"
            style={link}
            aria-expanded={expanded}
            onClick={() => setOpen(!expanded)}
          >
            {f.items.length > 0 ? `찾은 기록 ${f.items.length}건 ${expanded ? "접기" : "보기"}` : "찾은 기록이 없어요"}
          </button>
          {f.items.length > 0 && (
            <div style={{ marginTop: 3 }}>
              {filled > 0 && `✅ 결제 ${filled}건에 채웠어요. `}
              {maybe > 0 && `결제 ${maybe}건에는 후보를 보여 드려요. 결제 목록에서 골라 주세요.`}
              {filled + maybe === 0 && "맞는 결제는 아직 없어요. 기억해 둘게요."}
            </div>
          )}
          {f.transcript && (
            <details style={{ ...hint, marginTop: 4 }}>
              <summary style={{ cursor: "pointer" }}>🎙️ 받아쓴 글 보기</summary>
              <div style={{ ...quote, whiteSpace: "pre-wrap", maxHeight: 220, overflowY: "auto" }}>{f.transcript}</div>
            </details>
          )}
          {f.note && <div style={{ ...hint, color: T.warningText }}>{f.note}</div>}
          {expanded &&
            f.items.map((r) => (
              <div
                key={r.id}
                ref={r.id === focus ? focusRef : undefined}
                style={{ ...itemBox, ...(r.id === focus ? hot : null) }}
              >
                <div>
                  <span style={{ color: T.textMuted }}>
                    {ICON[r.kind]} {day(r.date)}
                    {r.end !== r.date ? `~${day(r.end)}` : ""}
                  </span>{" "}
                  {r.text}
                  {r.kind === "drive" && ` · ${r.fromEn || r.from} → ${r.toEn || r.to}`}
                  {r.km !== null && ` · ${r.km}km`}
                  {r.amount !== null && ` · ${r.amount.toLocaleString("ko-KR")} ${r.currency}`}
                </div>
                {r.quote && <div style={quote}>원문: {r.quote}</div>}
                {r.unsure && (
                  <div style={{ ...hint, color: T.warningText }}>⚠️ 확실하지 않아요. 날짜와 내용을 확인해 주세요.</div>
                )}
              </div>
            ))}
        </>
      )}
    </div>
  );
}

// 아래에 늘 보이는 입력 칸. 어느 탭을 보고 있어도 말할 수 있다.
export function ChatInput({
  busy,
  onSend,
  onFiles,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onFiles: (list: File[]) => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState("");
  const send = () => {
    if (!text.trim() || busy) return;
    onSend(text.trim());
    setText("");
  };
  return (
    <div style={bar}>
      <button type="button" style={clip} title="파일 넣기" aria-label="파일 넣기" onClick={() => input.current?.click()}>
        📎
      </button>
      <textarea
        style={area}
        rows={Math.min(5, Math.max(1, text.split("\n").length, Math.ceil(text.length / 34)))}
        aria-label="AI에게 말하기"
        placeholder="AI에게 말하거나 자료를 넣어 주세요"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // 한글을 조합하는 중의 Enter 는 글자를 끝내는 것이라 보내지 않는다
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
        onPaste={(e) => {
          const f = Array.from(e.clipboardData.files);
          if (f.length === 0) return;
          e.preventDefault();
          onFiles(f);
        }}
      />
      <button
        type="button"
        style={{ ...btnMain, ...(busy || !text.trim() ? { background: T.borderStrong, cursor: "default" } : null) }}
        disabled={busy || !text.trim()}
        onClick={send}
      >
        {busy ? "…" : "보내기"}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
    </div>
  );
}

const bubbleAi: CSSProperties = {
  marginTop: 10,
  marginRight: 18,
  padding: "9px 12px",
  borderRadius: "4px 12px 12px 12px",
  background: T.surface,
  border: `1px solid ${T.border}`,
  fontSize: 13,
  lineHeight: 1.55,
  color: T.text,
};
const bubbleMe: CSSProperties = {
  margin: "10px 0 0 auto",
  width: "fit-content",
  maxWidth: "85%",
  padding: "8px 12px",
  borderRadius: "12px 4px 12px 12px",
  background: T.primary,
  color: T.surface,
  fontSize: 13,
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};
const bar: CSSProperties = {
  display: "flex",
  alignItems: "flex-end",
  gap: 6,
  padding: 8,
  borderTop: `1px solid ${T.divider}`,
  background: T.surface,
  flexShrink: 0,
};
const clip: CSSProperties = { border: "none", background: "none", fontSize: 17, cursor: "pointer", padding: "6px 4px" };
const hint: CSSProperties = { fontSize: 12, color: T.textMuted, lineHeight: 1.5 };
const area: CSSProperties = {
  flex: 1,
  minWidth: 0,
  boxSizing: "border-box",
  resize: "none",
  overflowY: "auto",
  scrollbarWidth: "none",
  padding: "8px 10px",
  borderRadius: 8,
  border: `1px solid ${T.border}`,
  fontSize: 13,
  fontFamily: "inherit",
  color: T.text,
};
const btn: CSSProperties = {
  padding: "7px 12px",
  borderRadius: 8,
  border: `1px solid ${T.borderStrong}`,
  background: T.surface,
  color: T.textSub,
  fontSize: 13,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
const btnMain: CSSProperties = { ...btn, border: "none", background: T.primary, color: T.surface, fontWeight: 600 };
const calBox: CSSProperties = { position: "relative", border: `1px solid ${T.border}`, borderRadius: 10, background: T.surface };
const calToggle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  padding: "10px 12px",
  border: "none",
  background: "transparent",
  textAlign: "left",
  fontSize: 13.5,
  fontWeight: 700,
  color: T.text,
  cursor: "pointer",
};
const offer: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  marginTop: 10,
  padding: "9px 10px",
  borderRadius: 8,
  fontSize: 13,
  color: T.text,
  background: T.travelBg,
  border: `1px solid ${T.travelBorder}`,
};
const fileBox: CSSProperties = { minWidth: 0 };
const fileName: CSSProperties = {
  flex: 1,
  minWidth: 0,
  fontSize: 13,
  fontWeight: 600,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const xBtn: CSSProperties = { border: "none", background: "none", color: T.textFaint, cursor: "pointer", fontSize: 13, padding: 4 };
const link: CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  color: T.primary,
  fontSize: 12.5,
  cursor: "pointer",
  textDecoration: "underline",
};
const itemBox: CSSProperties = {
  marginTop: 6,
  padding: "6px 8px",
  borderRadius: 6,
  border: `1px solid ${T.divider}`,
  fontSize: 12.5,
  lineHeight: 1.5,
};
const quote: CSSProperties = {
  marginTop: 3,
  padding: "3px 8px",
  borderLeft: `3px solid ${T.borderStrong}`,
  color: T.textMuted,
  fontSize: 12,
  overflowWrap: "anywhere",
};
const hot: CSSProperties = { background: T.warningBg, borderColor: T.warning };
