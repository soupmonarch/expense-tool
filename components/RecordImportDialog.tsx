"use client";

// 내 기록에서 찾은 자차 이동·출장 날짜를 넣기 전에 묻는 창: 어느 달 것을, 어떤 것을 넣을지.
import { useState } from "react";
import { T } from "@/lib/theme";
import * as S from "./carAllowanceStyles";

export interface ImportRow {
  id: string;
  month: string; // "2026-07"
  title: string;
  sub: string;
  warn?: string;
  off?: string; // 고를 수 없는 이유 (이미 넣음 등)
  checked: boolean; // 처음에 체크할지
  won?: number;
}

export default function RecordImportDialog({
  title,
  intro,
  rows,
  defaultMonths,
  onConfirm,
  onClose,
}: {
  title: string;
  intro: string;
  rows: ImportRow[];
  defaultMonths: string[];
  onConfirm: (ids: string[]) => void;
  onClose: () => void;
}) {
  const months = [...new Set(rows.map((r) => r.month))].sort();
  const [on, setOn] = useState<string[]>(months.length === 1 ? months : months.filter((m) => defaultMonths.includes(m)));
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const checked = (r: ImportRow) => !r.off && (pick[r.id] ?? r.checked);
  const visible = rows.filter((r) => on.includes(r.month));
  const chosen = visible.filter(checked);
  const total = chosen.reduce((s, r) => s + (r.won || 0), 0);
  const label = (m: string) =>
    new Set(months.map((x) => x.slice(0, 4))).size > 1 ? `${m.slice(0, 4)}년 ${Number(m.slice(5))}월` : `${Number(m.slice(5))}월`;

  return (
    <div style={S.overlay}>
      <div style={{ ...S.box, maxWidth: 620 }} role="dialog" aria-label={title}>
        <h2 style={{ fontSize: 17, margin: "0 0 10px" }}>{title}</h2>
        <div style={S.notice}>{intro}</div>

        <div style={{ margin: "14px 0 6px", fontSize: 13.5, fontWeight: 700 }}>어느 달 것을 넣을까요?</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {months.map((m) => {
            const sel = on.includes(m);
            return (
              <button
                key={m}
                type="button"
                aria-pressed={sel}
                style={{
                  ...S.smallBtn,
                  ...(sel ? { background: T.primary, color: T.surface, border: `1px solid ${T.primary}` } : null),
                }}
                onClick={() => setOn((p) => (sel ? p.filter((x) => x !== m) : [...p, m]))}
              >
                {sel ? "✓ " : ""}
                {label(m)} {rows.filter((r) => r.month === m).length}건
              </button>
            );
          })}
        </div>
        <div style={S.hint}>전에 이미 청구한 달은 빼 주세요. 이 사이트는 지난번에 무엇을 청구했는지 몰라요.</div>

        {visible.map((r) => (
          <label
            key={r.id}
            style={{
              display: "flex",
              gap: 10,
              padding: "9px 2px",
              borderBottom: `1px solid ${T.divider}`,
              cursor: r.off ? "default" : "pointer",
              opacity: r.off ? 0.6 : 1,
            }}
          >
            <input
              type="checkbox"
              checked={checked(r)}
              disabled={!!r.off}
              onChange={(e) => setPick((p) => ({ ...p, [r.id]: e.target.checked }))}
            />
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{r.title}</b>
              <div style={{ fontSize: 12.5, color: T.textMuted }}>{r.sub}</div>
              {(r.off || r.warn) && <div style={{ fontSize: 12.5, color: T.warningText }}>⚠️ {r.off || r.warn}</div>}
            </span>
          </label>
        ))}

        <div style={S.foot}>
          <span style={{ flex: 1, fontSize: 13.5 }}>
            {chosen.length}건 고름{total > 0 && <b> · {total.toLocaleString("ko-KR")}원</b>}
          </span>
          <button type="button" style={S.smallBtn} onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            style={{ ...S.primary, ...(chosen.length === 0 ? { background: T.borderStrong, cursor: "not-allowed" } : null) }}
            disabled={chosen.length === 0}
            onClick={() => onConfirm(chosen.map((r) => r.id))}
          >
            넣기
          </button>
        </div>
      </div>
    </div>
  );
}
