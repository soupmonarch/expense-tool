// Expense Tool 로고: 짙은 칸 안의 하얀 영수증(지그재그 아래) + 파란 체크, 옆에 이름. 그라데이션 없이 단색.
import type { CSSProperties } from "react";
import { T } from "@/lib/theme";

export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect x="0" y="0" width="48" height="48" rx="11" fill={T.text} />
      {/* 영수증 */}
      <path
        d="M15 10h18a1.5 1.5 0 0 1 1.5 1.5V38l-3.4-2.2-3.4 2.2-3.2-2.2-3.2 2.2-3.4-2.2-3.4 2.2V11.5A1.5 1.5 0 0 1 15 10z"
        fill="#ffffff"
      />
      {/* 체크 */}
      <path
        d="M18.5 23.5l3.6 3.6 7.4-7.6"
        fill="none"
        stroke={T.primary}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function Logo({ mark = true }: { mark?: boolean }) {
  return (
    <div style={wrap}>
      {mark && <LogoMark />}
      <div style={word}>
        Expense<span style={wordLight}>Tool</span>
      </div>
    </div>
  );
}

const wrap: CSSProperties = { display: "flex", alignItems: "center", gap: 10 };
const word: CSSProperties = {
  fontSize: 20,
  fontWeight: 800,
  letterSpacing: -0.4,
  color: T.text,
  lineHeight: 1.1,
};
const wordLight: CSSProperties = { fontWeight: 500, marginLeft: 5, color: T.textMuted };
