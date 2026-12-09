"use client";

// 학습 데이터 화면의 "가맹점 랭킹": 펼칠 때 불러온다.

import { useState, type CSSProperties } from "react";
import { T } from "@/lib/theme";
import { categoryLabel } from "@/lib/categoryLabels";

interface Row {
  merchant: string;
  payments: number;
  saves: number;
  category: string;
  gateway: boolean;
}
type By = "payments" | "saves";

const BY: Record<By, string> = { payments: "많이 결제한 곳", saves: "많이 검토한 곳" };

export default function MerchantRanking() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Record<By, Row[]> | null>(null);
  const [error, setError] = useState("");
  const [by, setBy] = useState<By>("payments");
  const [all, setAll] = useState(false);

  async function load() {
    setError("");
    try {
      const res = await fetch("/api/ranking", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body);
    } catch {
      setError("랭킹을 불러오지 못했어요.");
    }
  }

  function toggle() {
    if (!open) load();
    setOpen(!open);
  }

  const list = data?.[by] || [];
  const shown = all ? list : list.slice(0, 10);

  return (
    <div style={box}>
      <button type="button" style={head} onClick={toggle} aria-expanded={open}>
        <span>🏆 가맹점 랭킹</span>
        <span style={{ color: T.textFaint }}>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div style={body}>
          <div style={tabs}>
            {(Object.keys(BY) as By[]).map((k) => (
              <button key={k} type="button" style={by === k ? tabOn : tab} aria-pressed={by === k} onClick={() => setBy(k)}>
                {BY[k]}
              </button>
            ))}
          </div>
          <p style={hint}>
            {by === "payments"
              ? "다운로드한 내역에 나온 결제 횟수예요. 같은 결제는 한 번만 세요."
              : "검토 화면이나 이 화면에서 분류를 저장·수정한 횟수예요."}
          </p>
          {error ? (
            <p style={hint}>{error}</p>
          ) : !data ? (
            <p style={hint}>불러오는 중…</p>
          ) : list.length === 0 ? (
            <p style={hint}>아직 기록이 없어요.</p>
          ) : (
            <table style={table}>
              <thead>
                <tr>
                  <th style={th}>순위</th>
                  <th style={th}>가맹점</th>
                  <th style={th}>학습된 분류</th>
                  <th style={thR}>횟수</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={r.merchant}>
                    {/* 횟수가 같으면 같은 순위 */}
                    <td style={td}>{list.findIndex((x) => x[by] === r[by]) + 1 || i + 1}</td>
                    <td style={td}>{r.merchant}</td>
                    <td style={td}>
                      {r.gateway ? (
                        <span style={faint}>결제대행사</span>
                      ) : r.category ? (
                        categoryLabel(r.category)
                      ) : (
                        <span style={faint}>미학습</span>
                      )}
                    </td>
                    <td style={tdR}>{r[by].toLocaleString("ko-KR")}회</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {list.length > 10 && (
            <button type="button" style={more} onClick={() => setAll(!all)}>
              {all ? "10위까지만 보기" : `${list.length}위까지 보기`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const box: CSSProperties = { border: `1px solid ${T.divider}`, borderRadius: T.radius, marginBottom: 16 };
const head: CSSProperties = {
  width: "100%",
  display: "flex",
  justifyContent: "space-between",
  padding: "12px 14px",
  border: "none",
  background: "none",
  fontSize: 14,
  fontWeight: 700,
  color: T.text,
  cursor: "pointer",
};
const body: CSSProperties = { padding: "0 14px 12px" };
const tabs: CSSProperties = { display: "flex", gap: 6 };
const tab: CSSProperties = {
  padding: "6px 12px",
  borderRadius: 999,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textMuted,
  fontSize: 12.5,
  cursor: "pointer",
};
const tabOn: CSSProperties = { ...tab, border: `1px solid ${T.primary}`, background: T.primaryBg, color: T.primary, fontWeight: 700 };
const hint: CSSProperties = { fontSize: 12, color: T.textFaint, margin: "8px 0" };
const faint: CSSProperties = { color: T.textFaint };
const table: CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const th: CSSProperties = { textAlign: "left", padding: "6px 8px", borderBottom: `2px solid ${T.divider}`, color: T.textMuted, fontWeight: 600 };
const thR: CSSProperties = { ...th, textAlign: "right" };
const td: CSSProperties = { padding: "5px 8px", borderBottom: `1px solid ${T.divider}`, color: T.textSub };
const tdR: CSSProperties = { ...td, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
const more: CSSProperties = { border: "none", background: "none", color: T.primary, fontSize: 12.5, cursor: "pointer", padding: "8px 0 0" };
