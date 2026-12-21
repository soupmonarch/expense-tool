// Expense Tool 로고: 빛이 비친 파란 칸 위에 떠 있는 영수증과 초록 체크. app/icon.svg 와 같은 그림이다.
import type { CSSProperties } from "react";
import { T } from "@/lib/theme";

export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ flexShrink: 0 }}>
      <defs>
      <linearGradient id="lg-bg" x1="8" y1="0" x2="40" y2="48" gradientUnits="userSpaceOnUse"><stop stopColor="#74b0ff"/><stop offset=".5" stopColor="#2d6cdf"/><stop offset="1" stopColor="#1c3cab"/></linearGradient>
      <linearGradient id="lg-gloss" x1="0" y1="0" x2="0" y2="26" gradientUnits="userSpaceOnUse"><stop stopColor="#fff" stopOpacity=".42"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
      <linearGradient id="lg-paper" x1="14" y1="8" x2="32" y2="40" gradientUnits="userSpaceOnUse"><stop stopColor="#fff"/><stop offset="1" stopColor="#d5e2fb"/></linearGradient>
      <radialGradient id="lg-coin" cx="32.5" cy="29.5" r="12" gradientUnits="userSpaceOnUse"><stop stopColor="#7df0bd"/><stop offset=".55" stopColor="#1fc17b"/><stop offset="1" stopColor="#0b8f58"/></radialGradient>
      </defs>
      <rect width="48" height="48" rx="13" fill="url(#lg-bg)"/>
      <rect width="48" height="26" rx="13" fill="url(#lg-gloss)"/>
      <g transform="rotate(-8 22 23)">
      <path d="M14 9.5h17a2 2 0 0 1 2 2V38l-3.5-2.3L26 38l-3.5-2.3L19 38l-3.5-2.3L12 38V11.5a2 2 0 0 1 2-2z" transform="translate(1.6 2.6)" fill="#0a2470" fillOpacity=".34"/>
      <path d="M14 9.5h17a2 2 0 0 1 2 2V38l-3.5-2.3L26 38l-3.5-2.3L19 38l-3.5-2.3L12 38V11.5a2 2 0 0 1 2-2z" fill="url(#lg-paper)"/>
      <rect x="16" y="14.5" width="9" height="2.8" rx="1.4" fill="#2d6cdf"/>
      <rect x="16" y="20.3" width="13" height="2.2" rx="1.1" fill="#a9c3f2"/>
      <rect x="16" y="25.2" width="9.5" height="2.2" rx="1.1" fill="#a9c3f2"/>
      </g>
      <circle cx="35" cy="35" r="9" fill="#0a2470" fillOpacity=".32"/>
      <circle cx="34.2" cy="33.2" r="9" fill="url(#lg-coin)"/>
      <circle cx="34.2" cy="33.2" r="8.5" fill="none" stroke="#fff" strokeOpacity=".45"/>
      <path d="M30.2 33.6l2.9 2.9 5.3-5.8" fill="none" stroke="#fff" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

export default function Logo({ size = 46 }: { size?: number }) {
  return (
    <div style={wrap}>
      <span style={{ display: "flex", borderRadius: size * 0.27, boxShadow: "0 6px 14px rgba(28,60,171,0.28)" }}>
        <LogoMark size={size} />
      </span>
      <div style={word}>
        Expense<span style={wordLight}>Tool</span>
      </div>
    </div>
  );
}

const wrap: CSSProperties = { display: "flex", alignItems: "center", gap: 13 };
const word: CSSProperties = {
  fontSize: 23,
  fontWeight: 800,
  letterSpacing: -0.6,
  color: T.text,
  lineHeight: 1.1,
};
const wordLight: CSSProperties = { marginLeft: 6, color: T.primary };
