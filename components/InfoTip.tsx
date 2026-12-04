"use client";

// 동그란 i: 마우스를 올리면(휴대폰은 누르면) 설명이 뜬다.
// 설명 칸은 가장 가까운 position: relative 상자의 폭에 맞춰 열린다.
import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { T } from "@/lib/theme";

export default function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enter = () => {
    if (timer.current) clearTimeout(timer.current);
    setHover(true);
  };
  const leave = () => {
    // i 에서 설명 칸으로 옮겨 가는 동안 닫히지 않게 잠깐 기다린다.
    timer.current = setTimeout(() => setHover(false), 250);
  };
  const open = hover || pinned;
  return (
    <span style={{ display: "inline-flex" }} onMouseEnter={enter} onMouseLeave={leave}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        style={open ? dotOn : dot}
        onClick={() => setPinned((v) => !v)}
        onBlur={() => setPinned(false)}
      >
        i
      </button>
      {open && <div style={panel}>{children}</div>}
    </span>
  );
}

const dot: CSSProperties = {
  width: 18,
  height: 18,
  padding: 0,
  borderRadius: "50%",
  border: `1px solid ${T.borderStrong}`,
  background: T.surface,
  color: T.textMuted,
  fontSize: 11.5,
  fontWeight: 700,
  fontStyle: "italic",
  fontFamily: "Georgia, serif",
  lineHeight: 1,
  cursor: "pointer",
};
const dotOn: CSSProperties = { ...dot, background: T.primary, borderColor: T.primary, color: T.surface };
const panel: CSSProperties = {
  position: "absolute",
  top: 36,
  left: 8,
  right: 8,
  zIndex: 20,
  padding: "10px 14px",
  borderRadius: 10,
  border: `1px solid ${T.border}`,
  background: T.surface,
  boxShadow: "0 10px 28px rgba(0,0,0,0.14)",
  fontSize: 12.5,
  fontWeight: 400,
  lineHeight: 1.65,
  color: T.textSub,
  textAlign: "left",
};
