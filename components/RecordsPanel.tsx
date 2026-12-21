"use client";

// 검토 창 오른쪽 '내 기록' 탭: 아무 기록이나 넣기 + iSungrow 연동 + 넣은 자료 목록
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

export default function RecordsPanel({
  files,
  focus,
  notice,
  offers,
  calendar,
  calendarOn,
  calendarFocus,
  onFiles,
  onText,
  onRemove,
  onAsReceipt,
}: {
  files: RecFile[];
  focus: string | null; // 출처를 눌러 보러 온 기록 id
  notice: string | null;
  offers: ImportOffer[];
  calendar: ReactNode; // iSungrow 연결 칸
  calendarOn: boolean;
  calendarFocus: string | null; // 출처를 눌러 보러 온 일정
  onFiles: (list: File[]) => void;
  onText: (text: string) => void;
  onRemove: (id: string) => void;
  onAsReceipt: (f: RecFile) => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState("");
  const [calOpen, setCalOpen] = useState(calendarOn);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const focusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focus) focusRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus]);
  useEffect(() => {
    if (calendarFocus) setCalOpen(true);
  }, [calendarFocus]);

  return (
    <div style={{ width: "100%" }}>
      <div style={drop}>
        <div style={{ fontWeight: 700, color: T.text }}>📥 아무 기록이나 넣기</div>
        <div style={{ ...hint, margin: "3px 0 8px" }}>메모, 표, PDF, 엑셀, 워드, 사진, 🎙️ 녹음(30분까지) — 어떤 언어든 괜찮아요</div>
        <textarea
          style={area}
          rows={text ? 5 : 2}
          placeholder="여기에 글을 붙여 넣거나, 파일을 검토 창 아무 데나 끌어다 놓으세요"
          aria-label="기록 붙여 넣기"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const f = Array.from(e.clipboardData.files);
            if (f.length === 0) return;
            e.preventDefault();
            onFiles(f);
          }}
        />
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <button type="button" style={btn} onClick={() => input.current?.click()}>
            파일 고르기
          </button>
          {text.trim() && (
            <button
              type="button"
              style={btnMain}
              onClick={() => {
                onText(text.trim());
                setText("");
              }}
            >
              이 글 넣기
            </button>
          )}
        </div>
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
        <div style={{ ...hint, marginTop: 8 }}>
          🔒 내용은 AI(OpenAI)로 보내 읽기만 하고, 이 사이트에는 저장하지 않아요. 창을 새로 고치면 사라져요.
          다른 사람 목소리가 담긴 녹음은 동의를 받고 넣어 주세요.
        </div>
      </div>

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

      {notice && (
        <div role="status" style={good}>
          {notice}
        </div>
      )}
      {offers.map((o) => (
        <div key={o.key} style={offer}>
          <div style={{ flex: 1 }}>{o.text}</div>
          <button type="button" style={btnMain} onClick={o.onOpen}>
            확인하고 넣기
          </button>
        </div>
      ))}

      {files.map((f) => {
        const shown = open[f.id] ?? f.items.some((r) => r.id === focus);
        const expanded = shown || f.items.some((r) => r.id === focus);
        return (
          <div key={f.id} style={fileBox}>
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
                  onClick={() => setOpen((p) => ({ ...p, [f.id]: !expanded }))}
                >
                  {f.items.length > 0 ? `찾은 기록 ${f.items.length}건 ${expanded ? "접기" : "보기"}` : "찾은 기록이 없어요"}
                </button>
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
      })}
    </div>
  );
}

const hint: CSSProperties = { fontSize: 12, color: T.textMuted, lineHeight: 1.5 };
const drop: CSSProperties = {
  border: `1.5px dashed ${T.primaryBorder}`,
  borderRadius: 10,
  background: T.surface,
  padding: 12,
  fontSize: 13.5,
};
const area: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  resize: "vertical",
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
const calBox: CSSProperties = { position: "relative", border: `1px solid ${T.border}`, borderRadius: 10, background: T.surface, marginTop: 10 };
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
const good: CSSProperties = {
  marginTop: 10,
  padding: "8px 10px",
  borderRadius: 8,
  fontSize: 12.5,
  color: T.success,
  background: T.successBg,
  border: `1px solid ${T.successBorder}`,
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
const fileBox: CSSProperties = {
  marginTop: 10,
  padding: "9px 10px",
  border: `1px solid ${T.border}`,
  borderRadius: 8,
  background: T.surface,
};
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
