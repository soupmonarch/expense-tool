"use client";

// 제출 전 점검: 다운로드를 누르면 저절로 한 번 살펴보고, 볼 것이 있을 때만 알려 준다. 막지는 않는다.
import { T } from "@/lib/theme";
import { CATEGORY_KO } from "@/lib/categoryLabels";
import type { Category } from "@/lib/categories";
import type { Issue } from "@/lib/precheck";
import * as S from "./carAllowanceStyles";

export interface AiIssue {
  key: string;
  id: number;
  title: string; // "10.06 한정식집 127,000원"
  reason: string;
  category: string;
  description: string;
}

export default function CheckDialog({
  issues,
  ai,
  aiIssues,
  onSee,
  onFix,
  onDismiss,
  onDownload,
  onClose,
}: {
  issues: Issue[];
  ai: "loading" | "done" | "failed";
  aiIssues: AiIssue[];
  onSee: (id: number) => void;
  onFix: (x: AiIssue) => void;
  onDismiss: (key: string) => void;
  onDownload: () => void;
  onClose: () => void;
}) {
  const none = issues.length + aiIssues.length === 0;
  const row = { padding: "10px 2px", borderBottom: `1px solid ${T.divider}`, lineHeight: 1.55 };
  const buttons = { display: "flex", gap: 10, marginTop: 4, flexWrap: "wrap" as const };
  return (
    <div style={S.overlay}>
      <div style={{ ...S.box, maxWidth: 600 }} role="dialog" aria-label="제출 전 점검">
        <h2 style={{ fontSize: 17, margin: "0 0 6px" }}>🔎 제출 전 점검</h2>
        <div style={S.hint}>
          {none
            ? ai === "loading"
              ? "빠진 것이 없는지 살펴보고 있어요. 괜찮으면 바로 다운로드돼요."
              : "더 볼 것이 없어요."
            : "한 번만 봐 주세요. 그대로 둬도 다운로드할 수 있어요."}
        </div>

        {issues.map((x) => (
          <div key={x.key} style={row}>
            ⚠️ {x.text}
            <div style={buttons}>
              {x.ids.length > 0 && (
                <button type="button" style={S.linkBtn} onClick={() => onSee(x.ids[0])}>
                  보러 가기
                </button>
              )}
              <button type="button" style={{ ...S.linkBtn, color: T.textMuted }} onClick={() => onDismiss(x.key)}>
                괜찮아요
              </button>
            </div>
          </div>
        ))}
        {aiIssues.map((x) => (
          <div key={x.key} style={row}>
            🤖 <b>{x.title}</b>
            <div>{x.reason}</div>
            {(x.category || x.description) && (
              <div style={{ fontSize: 12.5, color: T.textMuted }}>
                제안: {[x.category && (CATEGORY_KO[x.category as Category] || x.category), x.description].filter(Boolean).join(" · ")}
              </div>
            )}
            <div style={buttons}>
              {(x.category || x.description) && (
                <button type="button" style={{ ...S.linkBtn, fontWeight: 700 }} onClick={() => onFix(x)}>
                  제안대로 고치기
                </button>
              )}
              <button type="button" style={S.linkBtn} onClick={() => onSee(x.id)}>
                보러 가기
              </button>
              <button type="button" style={{ ...S.linkBtn, color: T.textMuted }} onClick={() => onDismiss(x.key)}>
                괜찮아요
              </button>
            </div>
          </div>
        ))}

        <div role="status" style={{ ...S.hint, margin: "12px 0" }}>
          {ai === "loading" && "🤖 AI가 분류와 Description을 살펴보는 중… (보통 10초 안팎)"}
          {ai === "failed" && "AI 점검은 하지 못했어요. 나머지는 확인했어요."}
          {ai === "done" && !none && aiIssues.length === 0 && "🤖 AI가 본 분류와 Description은 괜찮아요."}
        </div>

        <div style={S.foot}>
          <span style={{ flex: 1 }} />
          <button type="button" style={S.smallBtn} onClick={onClose}>
            돌아가기
          </button>
          <button type="button" style={S.primary} onClick={onDownload}>
            {ai === "loading" ? "기다리지 않고 다운로드" : none ? "다운로드" : "이대로 다운로드"}
          </button>
        </div>
      </div>
    </div>
  );
}
