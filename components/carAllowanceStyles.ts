// Car Allowance 창의 모양
import type { CSSProperties } from "react";
import { T } from "@/lib/theme";

export const overlay: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.35)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  zIndex: 60,
};
export const box: CSSProperties = {
  width: "100%",
  maxWidth: 720,
  maxHeight: "94vh",
  overflowY: "auto",
  boxSizing: "border-box",
  background: T.surface,
  borderRadius: 14,
  padding: "20px 22px 0",
  boxShadow: T.shadowModal,
  color: T.text,
  fontSize: 13.5,
};
export const notice: CSSProperties = {
  fontSize: 12.5,
  lineHeight: 1.5,
  color: T.warningText,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  borderRadius: T.radiusSm,
  padding: "8px 10px",
};
export const error: CSSProperties = {
  ...notice,
  color: T.danger,
  background: T.dangerBg,
  border: `1px solid ${T.dangerBorder}`,
  marginTop: 12,
};
export const card: CSSProperties = { border: `1px solid ${T.border}`, borderRadius: 10, marginTop: 14 };
export const cardHead: CSSProperties = { display: "flex", alignItems: "center", padding: "4px 8px 4px 0" };
export const cardBtn: CSSProperties = {
  flex: 1,
  textAlign: "left",
  border: "none",
  background: "transparent",
  padding: "8px 14px",
  fontSize: 13.5,
  color: T.text,
  cursor: "pointer",
};
export const input: CSSProperties = {
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  padding: "8px 10px",
  borderRadius: 8,
  border: `1px solid ${T.border}`,
  fontSize: 13.5,
  background: T.surface,
  color: T.text,
};
export const hint: CSSProperties = { fontSize: 12, color: T.textMuted, marginTop: 6, lineHeight: 1.5 };
export const tag: CSSProperties = {
  flex: "0 0 50px",
  textAlign: "center",
  fontSize: 11.5,
  fontWeight: 700,
  color: T.travel,
  background: T.travelBg,
  borderRadius: 6,
  padding: "8px 0",
  marginTop: 1,
};
export const picked: CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "7px 10px",
  borderRadius: 8,
  border: `1px solid ${T.border}`,
  background: T.surfaceAlt,
};
export const legBox: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "6px 0 6px 20px",
  fontSize: 13,
  flexWrap: "wrap",
};
export const results: CSSProperties = {
  border: `1px solid ${T.border}`,
  borderRadius: 8,
  marginTop: 6,
  overflow: "hidden",
};
export const resultBtn: CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "8px 10px",
  border: "none",
  borderBottom: `1px solid ${T.divider}`,
  background: T.surface,
  fontSize: 13,
  color: T.text,
  cursor: "pointer",
};
export const smallBtn: CSSProperties = {
  flex: "0 0 auto",
  padding: "7px 12px",
  borderRadius: 8,
  border: `1px solid ${T.borderStrong}`,
  background: T.surface,
  color: T.textSub,
  fontSize: 13,
  cursor: "pointer",
};
export const linkBtn: CSSProperties = {
  border: "none",
  background: "transparent",
  color: T.primary,
  fontSize: 12.5,
  cursor: "pointer",
  padding: 2,
  whiteSpace: "nowrap",
};
export const iconBtn: CSSProperties = {
  border: "none",
  background: "transparent",
  color: T.textMuted,
  fontSize: 15,
  cursor: "pointer",
  padding: 6,
};
export const paste: CSSProperties = {
  border: `1.5px dashed ${T.borderStrong}`,
  borderRadius: 8,
  padding: "14px 12px",
  fontSize: 12.5,
  color: T.textMuted,
  textAlign: "center",
  cursor: "text",
};
export const thumbX: CSSProperties = {
  position: "absolute",
  top: -6,
  right: -6,
  width: 18,
  height: 18,
  lineHeight: "16px",
  borderRadius: 9,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textMuted,
  fontSize: 10,
  padding: 0,
  cursor: "pointer",
};
export const addBtn: CSSProperties = {
  width: "100%",
  marginTop: 12,
  padding: "10px 0",
  borderRadius: 10,
  border: `1.5px dashed ${T.primaryBorder}`,
  background: T.primaryBg,
  color: T.primary,
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
};
export const foot: CSSProperties = {
  position: "sticky",
  bottom: 0,
  zIndex: 5, // 카카오 지도보다 위
  display: "flex",
  alignItems: "center",
  gap: 10,
  background: T.surface,
  borderTop: `1px solid ${T.divider}`,
  margin: "16px -22px 0",
  padding: "12px 22px",
};
export const primary: CSSProperties = {
  padding: "9px 16px",
  borderRadius: 10,
  border: "none",
  background: T.primary,
  color: T.surface,
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
};
