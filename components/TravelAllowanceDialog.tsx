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

// 나라 이름은 영어로 Description 에 들어간다. 자주 가는 곳은 고르기만 하면 되게.
const COUNTRIES: [string, string][] = [
  ["China", "중국"], ["Hong Kong", "홍콩"], ["Japan", "일본"], ["Vietnam", "베트남"], ["Taiwan", "대만"],
  ["Singapore", "싱가포르"], ["Thailand", "태국"], ["Malaysia", "말레이시아"], ["Philippines", "필리핀"],
  ["Indonesia", "인도네시아"], ["India", "인도"], ["Australia", "호주"], ["United States", "미국"],
  ["Germany", "독일"], ["Netherlands", "네덜란드"], ["Spain", "스페인"], ["Italy", "이탈리아"],
  ["United Kingdom", "영국"], ["United Arab Emirates", "아랍에미리트"], ["Saudi Arabia", "사우디아라비아"],
];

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
  const [abroad, setAbroad] = useState(false); // 지금 고르는 출장이 해외인지

  const [y, m] = month.split("-").map(Number);
  const firstDow = new Date(y, m - 1, 1).getDay();
  const lastDay = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [
    ...Array<null>(firstDow).fill(null),
    ...Array.from({ length: lastDay }, (_, i) => ymd(y, m, i + 1)),
  ];

  const days = useMemo(() => tripDays(trips.filter((t) => !t.abroad)), [trips]);
  const allDays = useMemo(() => new Set(tripDays(trips)), [trips]);
  const abroadDays = useMemo(() => new Set(tripDays(trips.filter((t) => t.abroad))), [trips]);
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
    setTrips((prev) => [...prev, abroad ? { start, end, abroad: { country: "", krw: 0 } } : { start, end }]);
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
  const overseas = sorted.filter((t) => t.abroad);
  const overseasTotal = overseas.reduce((s, t) => s + (t.abroad!.country.trim() ? t.abroad!.krw : 0), 0);
  const unfinished = overseas.filter((t) => !t.abroad!.country.trim() || !(t.abroad!.krw > 0)).length;
  const setAbroadField = (t: Trip, patch: Partial<NonNullable<Trip["abroad"]>>) =>
    setTrips((prev) => prev.map((x) => (x === t ? { ...x, abroad: { ...x.abroad!, ...patch } } : x)));

  return (
    <div style={overlay}>
      <div style={box} role="dialog" aria-label="출장 일비 등록">
        <h2 style={title}>✈️ 출장 일비 등록</h2>
        <div role="tablist" aria-label="출장 종류" style={tabs}>
          {([false, true] as const).map((a) => (
            <button
              key={String(a)}
              type="button"
              role="tab"
              aria-selected={abroad === a}
              style={abroad === a ? tabOn : tab}
              onClick={() => {
                setAbroad(a);
                setPending(null);
              }}
            >
              {a ? "🌏 해외 출장" : "🇰🇷 국내 출장"}
            </button>
          ))}
        </div>
        <div style={notice}>
          <b>BPM에서 승인된 출장만</b> 등록해 주세요.{" "}
          {abroad
            ? "날짜를 고른 뒤 나라와, 회사 시스템 환율로 바꾼 원화 금액을 적어 주세요. 출장마다 Travel 엑셀에 한 줄로 들어가요."
            : `하루 ${won(DAILY_ALLOWANCE_KRW)}원으로 계산해 Travel 엑셀에 한 줄로 들어가요(영수증 없음).`}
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
                  ...(abroadDays.has(d) ? dayAbroad : null),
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
                <div key={`${t.start}|${t.end}|${t.abroad ? "a" : ""}`} style={t.abroad ? tripRowAbroad : tripRow}>
                  <span style={{ flex: 1, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <span>
                      {t.abroad ? "🌏 " : ""}
                      {daysLabel(tripDays([t]))} <span style={{ color: T.textMuted }}>· {n}일</span>
                    </span>
                    {t.abroad && (
                      <>
                        <input
                          style={{ ...field, width: 120 }}
                          list="travel-countries"
                          aria-label="나라 (영어)"
                          placeholder="나라 (영어)"
                          value={t.abroad.country}
                          onChange={(e) => setAbroadField(t, { country: e.target.value })}
                        />
                        <input
                          style={{ ...field, width: 110, textAlign: "right" }}
                          inputMode="numeric"
                          aria-label="원화 금액"
                          placeholder="원화 금액"
                          value={t.abroad.krw ? won(t.abroad.krw) : ""}
                          onChange={(e) => setAbroadField(t, { krw: Number(e.target.value.replace(/[^0-9]/g, "")) || 0 })}
                        />
                        원
                      </>
                    )}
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
          {days.length > 0 && (
            <div>
              국내 <b>{days.length}일</b> × {won(DAILY_ALLOWANCE_KRW)}원 = <b>{won(total)}원</b>
              {days.length < sorted.filter((t) => !t.abroad).reduce((s, t) => s + tripDays([t]).length, 0) && (
                <span style={{ color: T.warningText }}> (겹치는 날은 한 번만 셌어요)</span>
              )}
            </div>
          )}
          {overseas.length > 0 && (
            <div>
              해외 <b>{overseas.length}건</b> = <b>{won(overseasTotal)}원</b>
              {unfinished > 0 && (
                <span style={{ color: T.warningText }}> (나라나 금액을 안 적은 {unfinished}건은 엑셀에서 빠져요)</span>
              )}
            </div>
          )}
          {allDays.size === 0 && "등록한 날이 없으면 엑셀에 넣지 않아요."}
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
      <datalist id="travel-countries">
        {COUNTRIES.map(([en, ko]) => (
          <option key={en} value={en} label={ko} />
        ))}
      </datalist>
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
  maxWidth: 440,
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
const tripRowAbroad: CSSProperties = { ...tripRow, border: `1px solid ${T.border}`, background: T.surfaceAlt };
const dayAbroad: CSSProperties = { background: T.text, color: T.surface, fontWeight: 700 };
const field: CSSProperties = {
  padding: "4px 7px",
  borderRadius: 6,
  border: `1px solid ${T.borderStrong}`,
  fontSize: 12.5,
  fontFamily: "inherit",
  boxSizing: "border-box",
};
const tabs: CSSProperties = { display: "flex", gap: 2, padding: 3, borderRadius: 10, background: T.surfaceAlt, marginBottom: 10 };
const tab: CSSProperties = {
  flex: 1,
  padding: "7px 0",
  border: "none",
  borderRadius: 8,
  background: "transparent",
  color: T.textMuted,
  fontSize: 13,
  cursor: "pointer",
};
const tabOn: CSSProperties = { ...tab, background: T.surface, color: T.text, fontWeight: 700, boxShadow: "0 1px 3px rgba(0,0,0,0.12)" };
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
