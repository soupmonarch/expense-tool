"use client";

// 관리자 메뉴의 "전체 사용량" 탭: AI 토큰·예상 비용과 월별 이용량.

import type { CSSProperties } from "react";
import { T } from "@/lib/theme";
import type { AiUsageRow } from "@/lib/aiUsage";
import { AI_PRICE, KRW_PER_USD } from "@/lib/aiModel"; // 모델 가격·환율은 여기서 고친다

const FEATURE: Record<string, string> = {
  receipt: "영수증 이미지 인식",
  translate: "Description 번역",
  record: "넣은 자료 읽기",
  check: "제출 전 점검",
  edit: "AI와 대화",
  voice: "녹음 받아쓰기 (토큰 대신 초)",
  classify: "분류",
};

interface UsageDownload {
  at: string;
  rows: number;
  receipt: { pages?: number; aiPages?: number; aiTokens?: number } | null;
}
interface Props {
  users: { key: string; downloads: UsageDownload[] }[];
  ai: AiUsageRow[];
}

const fmt = (n: number) => Math.round(n || 0).toLocaleString("ko-KR");
const kstMonth = (iso: string) => {
  const t = Date.parse(iso);
  return isNaN(t) ? "" : new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 7);
};
// 가격을 모르는 모델은 null
function costOf(r: AiUsageRow): number | null {
  const p = AI_PRICE[r.model];
  return p ? ((r.input * p[0] + r.output * p[1]) / 1_000_000) * KRW_PER_USD : null;
}
const won = (v: number) => (v > 0 && v < 1 ? "1원 미만" : `${fmt(v)}원`);
const sumCost = (list: AiUsageRow[]) => list.reduce((s, r) => s + (costOf(r) || 0), 0);
const sumTokens = (list: AiUsageRow[]) => list.filter((r) => r.feature !== "voice").reduce((s, r) => s + r.input + r.output, 0);

export default function AdminUsage({ users, ai }: Props) {
  const thisMonth = kstMonth(new Date().toISOString());
  const current = ai.filter((r) => r.month === thisMonth);
  const aiRows = [...ai].sort((a, b) => b.month.localeCompare(a.month) || a.feature.localeCompare(b.feature));

  const months = new Map<
    string,
    { downloads: number; users: Set<string>; rows: number; pages: number; aiPages: number; aiTokens: number }
  >();
  for (const u of users) {
    for (const d of u.downloads) {
      const key = kstMonth(d.at);
      if (!key) continue;
      const m =
        months.get(key) || { downloads: 0, users: new Set<string>(), rows: 0, pages: 0, aiPages: 0, aiTokens: 0 };
      m.downloads++;
      m.users.add(u.key);
      m.rows += d.rows || 0;
      m.pages += d.receipt?.pages || 0;
      m.aiPages += d.receipt?.aiPages || 0;
      m.aiTokens += d.receipt?.aiTokens || 0;
      months.set(key, m);
    }
  }
  const monthRows = [...months.entries()].sort((a, b) => b[0].localeCompare(a[0]));

  return (
    <>
      <div style={tiles}>
        <div style={tile}>
          <div style={tileN}>{won(sumCost(current))}</div>
          <div style={tileL}>이번 달 AI 예상 비용</div>
        </div>
        <div style={tile}>
          <div style={tileN}>{fmt(sumTokens(current))}</div>
          <div style={tileL}>이번 달 AI 토큰</div>
        </div>
        <div style={tile}>
          <div style={tileN}>{won(sumCost(ai))}</div>
          <div style={tileL}>누적 AI 예상 비용 ({fmt(sumTokens(ai))} 토큰)</div>
        </div>
      </div>

      <h3 style={h3}>AI 사용량 (월·기능별)</h3>
      {aiRows.length === 0 ? (
        <div style={sub}>아직 기록이 없어요. 이 기능을 올린 뒤의 AI 호출부터 쌓여요.</div>
      ) : (
        <div style={scroll}>
          <table style={table}>
            <thead>
              <tr>
                <th style={th}>월</th>
                <th style={th}>기능</th>
                <th style={thR}>호출</th>
                <th style={thR}>입력 토큰</th>
                <th style={thR}>출력 토큰</th>
                <th style={thR}>예상 비용</th>
              </tr>
            </thead>
            <tbody>
              {aiRows.map((r) => {
                const cost = costOf(r);
                return (
                  <tr key={`${r.month}|${r.feature}|${r.model}`}>
                    <td style={td}>{r.month}</td>
                    <td style={td} title={r.model}>{FEATURE[r.feature] || r.feature}</td>
                    <td style={tdR}>{fmt(r.calls)}</td>
                    <td style={tdR}>{fmt(r.input)}</td>
                    <td style={tdR}>{fmt(r.output)}</td>
                    <td style={tdR}>{cost === null ? "가격 모름" : won(cost)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p style={note}>
        비용은 모델 가격(100만 토큰당{" "}
        {Object.entries(AI_PRICE)
          .filter(([model]) => model !== "gpt-transcribe")
          .map(([model, [input, output]]) => `${model} 입력 $${input} · 출력 $${output}`)
          .join(", ")}
        ), 녹음은 1분에 $0.0045, 환율 {fmt(KRW_PER_USD)}원으로 계산한 추정치예요. 실제 청구액은 OpenAI 사이트의 Usage 화면에서 확인해 주세요.
      </p>

      <h3 style={h3}>월별 이용량 (다운로드 기준)</h3>
      {monthRows.length === 0 ? (
        <div style={sub}>다운로드 기록이 없어요.</div>
      ) : (
        <div style={scroll}>
          <table style={table}>
            <thead>
              <tr>
                <th style={th}>월</th>
                <th style={thR}>사용자</th>
                <th style={thR}>다운로드</th>
                <th style={thR}>결제 건수</th>
                <th style={thR}>영수증 쪽</th>
                <th style={thR}>AI로 읽은 쪽</th>
                <th style={thR}>영수증 AI 토큰</th>
              </tr>
            </thead>
            <tbody>
              {monthRows.map(([month, m]) => (
                <tr key={month}>
                  <td style={td}>{month}</td>
                  <td style={tdR}>{fmt(m.users.size)}</td>
                  <td style={tdR}>{fmt(m.downloads)}</td>
                  <td style={tdR}>{fmt(m.rows)}</td>
                  <td style={tdR}>{fmt(m.pages)}</td>
                  <td style={tdR}>{fmt(m.aiPages)}</td>
                  <td style={tdR}>{fmt(m.aiTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p style={note}>
        이 표는 다운로드까지 한 작업만 세요. 위의 AI 사용량은 다운로드하지 않은 호출도 포함해요.
      </p>
    </>
  );
}

const tiles: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 };
const tile: CSSProperties = { padding: "14px 12px", borderRadius: T.radius, background: T.surfaceAlt };
const tileN: CSSProperties = { fontSize: 22, fontWeight: 700, color: T.text, fontVariantNumeric: "tabular-nums" };
const tileL: CSSProperties = { fontSize: 12, color: T.textMuted, marginTop: 2 };
const h3: CSSProperties = { fontSize: 14, margin: "22px 0 8px", color: T.text };
const sub: CSSProperties = { fontSize: 13, color: T.textMuted };
const note: CSSProperties = { fontSize: 12, color: T.textFaint, lineHeight: 1.6, margin: "8px 0 0" };
const scroll: CSSProperties = { overflowX: "auto" };
const table: CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 12.5, whiteSpace: "nowrap" };
const th: CSSProperties = { textAlign: "left", padding: "6px 8px", borderBottom: `2px solid ${T.divider}`, color: T.textMuted, fontWeight: 600 };
const thR: CSSProperties = { ...th, textAlign: "right" };
const td: CSSProperties = { padding: "5px 8px", borderBottom: `1px solid ${T.divider}`, color: T.textSub };
const tdR: CSSProperties = { ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" };
