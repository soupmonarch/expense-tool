"use client";

// 출장 일비 등록 창. 검토 창 위에 열리고, 검토 내용은 그대로 남아 있다.
// 미니 달력에서 시작일 → 종료일을 누르면 출장 한 건이 추가된다(하루짜리는 같은 날을 두 번).
import { useMemo, useState, type CSSProperties } from "react";
import { T } from "@/lib/theme";
import {
  DAILY_ALLOWANCE_KRW,
  daysLabel,
  tripDays,
  type Trip,
} from "@/lib/travelAllowance";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const won = (n: number) => n.toLocaleString("ko-KR");

export default function TravelAllowanceDialog({
  trips: initial,
  month: initialMonth,
  onSave,
  onClose,
}: {
  trips: Trip[];
  month: string; // 처음 보여 줄 달 "2026-12"
  onSave: (trips: Trip[]) => void;
  onClose: () => void;
}) {
  const [trips, setTrips] = useState<Trip[]>(initial);
  const [month, setMonth] = useState(initialMonth);
  const [pending, setPending] = useState<string | null>(null); // 시작일만 고른 상태
  const [hover, setHover] = useState<string | null>(null);

  const [y, m] = month.split("-").map(Number);
  const firstDow = new Date(y, m - 1, 1).getDay();
  const lastDay = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [
    ...Array<null>(firstDow).fill(null),
    ...Array.from({ length: lastDay }, (_, i) => ymd(y, m, i + 1)),
  ];

  const days = useMemo(() => tripDays(trips), [trips]);
  const daySet = useMemo(() => new Set(days), [days]);
  const sorted = useMemo(
    () => [...trips].sort((a, b) => a.start.localeCompare(b.start)),
    [trips],
  );

  function shift(delta: number) {
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  }

  function pick(d: string) {
    if (!pending) return setPending(d);
    const [start, end] = pending <= d ? [pending, d] : [d, pending];
    setTrips((prev) => [...prev, { start, end }]);
    setPending(null);
    setHover(null);
  }

  // 시작일을 고른 뒤 마우스를 올린 곳까지 미리 보여 준다
  const preview = (d: string) => {
    if (!pending || !hover) return false;
    const [a, b] = pending <= hover ? [pending, hover] : [hover, pending];
    return d >= a && d <= b;
  };

  const total = days.length * DAILY_ALLOWANCE_KRW;

  return (
    <div style={overlay}>
      <div style={box} role="dialog" aria-label="출장 일비 등록">
        <h2 style={title}>✈️ 출장 일비 등록</h2>
        <div style={notice}>
          <b>BPM에서 승인된 출장만</b> 등록해 주세요. 하루 {won(DAILY_ALLOWANCE_KRW)}원으로 계산해
          Travel 엑셀에 한 줄로 들어가요(영수증 없음).
        </div>

        <div style={calHead}>
          <button type="button" style={navBtn} onClick={() => shift(-1)} aria-label="이전 달">
            ‹
          </button>
          <b>
            {y}년 {m}월
          </b>
          <button type="button" style={navBtn} onClick={() => shift(1)} aria-label="다음 달">
            ›
          </button>
        </div>
        <div style={grid} onMouseLeave={() => setHover(null)}>
          {WEEK.map((w, i) => (
            <div key={w} style={{ ...dow, color: i === 0 ? T.danger : i === 6 ? T.primary : T.textMuted }}>
              {w}
            </div>
          ))}
          {cells.map((d, i) =>
            d ? (
              <button
                key={d}
                type="button"
                style={{
                  ...dayBtn,
                  ...(daySet.has(d) ? dayOn : null),
                  ...(preview(d) ? dayPreview : null),
                  ...(pending === d ? dayPending : null),
                }}
                onClick={() => pick(d)}
                onMouseEnter={() => setHover(d)}
              >
                {Number(d.slice(8))}
              </button>
            ) : (
              <div key={`e${i}`} />
            ),
          )}
        </div>
        <div style={hint}>
          {pending
            ? `시작일 ${pending.slice(5).replace("-", ".")} — 종료일을 눌러 주세요 (하루면 같은 날을 한 번 더)`
            : "시작일과 종료일을 차례로 눌러 출장을 추가해요."}
        </div>

        <div style={list}>
          {sorted.length === 0 ? (
            <div style={empty}>아직 등록한 출장이 없어요.</div>
          ) : (
            sorted.map((t) => {
              const n = tripDays([t]).length;
              return (
                <div key={`${t.start}|${t.end}`} style={tripRow}>
                  <span style={{ flex: 1 }}>
                    {daysLabel(tripDays([t]))} <span style={{ color: T.textMuted }}>· {n}일</span>
                  </span>
                  <button
                    type="button"
                    style={removeBtn}
                    aria-label="삭제"
                    onClick={() => setTrips((prev) => prev.filter((x) => x !== t))}
                  >
                    ✕
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div style={sum}>
          {days.length > 0 ? (
            <>
              총 <b>{days.length}일</b> × {won(DAILY_ALLOWANCE_KRW)}원 = <b>{won(total)}원</b>
              {days.length < sorted.reduce((s, t) => s + tripDays([t]).length, 0) && (
                <span style={{ color: T.warningText }}> (겹치는 날은 한 번만 셌어요)</span>
              )}
            </>
          ) : (
            "등록한 날이 없으면 엑셀에 넣지 않아요."
          )}
        </div>

        <div style={actions}>
          <button type="button" style={ghost} onClick={onClose}>
            취소
          </button>
          <button type="button" style={primary} onClick={() => onSave(trips)}>
            저장
          </button>
        </div>
      </div>
    </div>
  );
}

const overlay: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.35)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  zIndex: 60,
};
const box: CSSProperties = {
  width: "100%",
  maxWidth: 400,
  maxHeight: "90vh",
  overflowY: "auto",
  background: T.surface,
  borderRadius: 14,
  padding: 22,
  boxShadow: T.shadowModal,
};
const title: CSSProperties = { fontSize: 17, margin: "0 0 10px" };
const notice: CSSProperties = {
  fontSize: 12.5,
  lineHeight: 1.5,
  color: T.warningText,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  borderRadius: T.radiusSm,
  padding: "8px 10px",
  marginBottom: 14,
};
const calHead: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  fontSize: 14,
  marginBottom: 6,
};
const navBtn: CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: 8,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textSub,
  fontSize: 16,
  cursor: "pointer",
};
const grid: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(7, 1fr)",
  gap: 3,
};
const dow: CSSProperties = { textAlign: "center", fontSize: 11.5, fontWeight: 600, padding: "2px 0" };
const dayBtn: CSSProperties = {
  height: 36,
  borderRadius: 8,
  // 미리보기 색을 켰다 끌 때 테두리가 남지 않도록 border 를 나눠서 쓴다.
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "transparent",
  background: T.surfaceAlt,
  color: T.text,
  fontSize: 13,
  cursor: "pointer",
};
const dayOn: CSSProperties = { background: T.travel, color: T.surface, fontWeight: 700 };
const dayPreview: CSSProperties = { background: T.travelBg, borderColor: T.travelBorder, color: T.travel };
const dayPending: CSSProperties = { borderColor: T.travel, background: T.travelBg, color: T.travel, fontWeight: 700 };
const hint: CSSProperties = { fontSize: 12, color: T.textMuted, margin: "8px 0 12px", minHeight: 16 };
const list: CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
const empty: CSSProperties = { fontSize: 12.5, color: T.textFaint, textAlign: "center", padding: 6 };
const tripRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 13.5,
  padding: "7px 10px",
  borderRadius: 8,
  border: `1px solid ${T.travelBorder}`,
  background: T.travelBg,
};
const removeBtn: CSSProperties = {
  border: "none",
  background: "transparent",
  color: T.textFaint,
  cursor: "pointer",
  fontSize: 14,
};
const sum: CSSProperties = {
  marginTop: 12,
  paddingTop: 10,
  borderTop: `1px solid ${T.divider}`,
  fontSize: 13.5,
  color: T.text,
};
const actions: CSSProperties = { display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 };
const ghost: CSSProperties = {
  padding: "9px 16px",
  borderRadius: 10,
  border: `1px solid ${T.borderStrong}`,
  background: T.surface,
  color: T.textMuted,
  fontSize: 14,
  cursor: "pointer",
};
const primary: CSSProperties = {
  padding: "9px 16px",
  borderRadius: 10,
  border: "none",
  background: T.primary,
  color: T.surface,
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
};
