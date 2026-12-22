"use client";

// 동그란 i: 마우스를 올리면(휴대폰은 누르면) 바로 옆에 설명이 뜬다.
// 설명 칸은 화면 맨 위층(body)에 띄워서, 스크롤 상자에 잘리지 않고 i 아래(자리가 없으면 위)에 붙는다.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { T } from "@/lib/theme";

const GAP = 6;
const EDGE = 8;

export default function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dotRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const enter = () => {
    if (timer.current) clearTimeout(timer.current);
    setHover(true);
  };
  const leave = () => {
    // i 에서 설명 칸으로 옮겨 가는 동안 닫히지 않게 잠깐 기다린다.
    timer.current = setTimeout(() => setHover(false), 250);
  };
  const open = hover || pinned;

  // 열릴 때마다 i 의 자리에 맞춰 놓는다. 화면 밖으로 나가면 안쪽으로 당긴다.
  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const place = () => {
      const d = dotRef.current?.getBoundingClientRect();
      const p = panelRef.current;
      if (!d || !p) return;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      const left = Math.min(Math.max(EDGE, d.left - 12), window.innerWidth - w - EDGE);
      const below = d.bottom + GAP;
      const top = below + h > window.innerHeight - EDGE && d.top - GAP - h > EDGE ? d.top - GAP - h : below;
      setPos({ left, top });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  return (
    <span style={{ display: "inline-flex" }} onMouseEnter={enter} onMouseLeave={leave}>
      <button
        ref={dotRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        style={open ? dotOn : dot}
        onClick={() => setPinned((v) => !v)}
        onBlur={() => setPinned(false)}
      >
        i
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="tooltip"
            style={{ ...panel, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? "visible" : "hidden" }}
            onMouseEnter={enter}
            onMouseLeave={leave}
          >
            {children}
          </div>,
          document.body,
        )}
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
  position: "fixed",
  zIndex: 1000,
  width: 340,
  maxWidth: `calc(100vw - ${EDGE * 2}px)`,
  boxSizing: "border-box",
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
