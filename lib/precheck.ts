// 제출 전 점검 중 규칙으로 알 수 있는 것 (AI 를 쓰지 않는다)
import { isEnglish } from "./description";
import { recScore, type PayInfo, type RecItem } from "./records";

export interface CheckRow extends PayInfo {
  merchant: string;
  category: string;
  description: string;
  approval: string;
  classified: boolean;
  receipt: "ok" | "check" | "missing" | null; // null: 영수증을 올리지 않음
  plain: boolean; // 누구와·왜인지 없는 기본 문장
}

export interface Issue {
  key: string;
  text: string;
  ids: number[]; // 관련된 결제
}

const names = (list: CheckRow[]) =>
  `${list
    .slice(0, 3)
    .map((r) => `${r.date.slice(5).replace("-", ".")} ${r.merchant || "(이름 없음)"}`)
    .join(", ")}${list.length > 3 ? ` 외 ${list.length - 3}건` : ""}`;

export function ruleIssues(rows: CheckRow[], items: RecItem[], range: { from: string; to: string }): Issue[] {
  const out: Issue[] = [];
  const add = (key: string, list: CheckRow[], text: (n: number) => string) => {
    if (list.length === 0) return;
    const ids = list.map((r) => r.id).filter((id) => id >= 0);
    out.push({ key: `${key}:${ids.join(",")}`, text: `${text(list.length)} (${names(list)})`, ids });
  };
  const paid = rows.filter((r) => r.amount > 0);
  add("class", rows.filter((r) => !r.classified), (n) => `분류하지 못한 결제가 ${n}건 있어요.`);
  add(
    "lang",
    rows.filter((r) => !isEnglish(r.description)),
    (n) => `Description이 영어가 아닌 결제가 ${n}건 있어요.`,
  );
  add("receipt", rows.filter((r) => r.receipt === "missing"), (n) => `영수증이 없는 결제가 ${n}건 있어요.`);
  add("byname", rows.filter((r) => r.receipt === "check"), (n) => `가게 이름으로만 맞춘 영수증이 ${n}건 있어요. 맞는지 봐 주세요.`);

  // 같은 날 같은 가게에서 같은 금액
  const same = new Map<string, CheckRow[]>();
  for (const r of paid) {
    const k = `${r.date}|${r.merchant.replace(/\s/g, "")}|${r.amount}|${r.currency}`;
    same.set(k, [...(same.get(k) || []), r]);
  }
  for (const [k, list] of same)
    if (list.length > 1 && list[0].date)
      out.push({ key: `dup:${k}`, text: `같은 날 같은 금액이 ${list.length}번 있어요. 두 번 들어간 건 아닌지 봐 주세요. (${names(list.slice(0, 1))})`, ids: list.map((r) => r.id).filter((id) => id >= 0) });

  const day = (r: CheckRow) => new Date(`${r.date}T00:00:00Z`).getUTCDay();
  const hour = (r: CheckRow) => (/^\d{1,2}:/.test(r.time) ? Number(r.time.split(":")[0]) : 12);
  const odd = paid.filter((r) => r.meal && r.plain && r.date && (day(r) === 0 || day(r) === 6 || hour(r) < 5));
  add("odd", odd, (n) => `주말이나 새벽의 식대인데 누구와 먹었는지 없는 결제가 ${n}건 있어요.`);
  // 다른 식대에는 이름을 적었는데 빠진 것만 알린다 (아무 데도 안 적는 사람에게 매번 묻지 않게)
  const named = paid.some((r) => r.meal && !r.plain);
  add(
    "who",
    paid.filter((r) => named && r.meal && r.plain && !odd.includes(r)),
    (n) => `누구와 먹었는지 없는 식대가 ${n}건 있어요.`,
  );

  // 내 기록에는 있는데 결제가 없는 식사. 결제 하나는 기록 하나하고만 짝짓는다.
  const meals = items.filter(
    (r) => (r.kind === "meal" || (r.kind === "other" && r.amount)) && range.from && r.date >= range.from && r.date <= range.to,
  );
  const pairs = meals
    .flatMap((m) => paid.map((p) => ({ m, p, s: recScore(p, m) })))
    .filter((x): x is typeof x & { s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s);
  const usedM = new Set<string>();
  const usedP = new Set<CheckRow>();
  for (const { m, p } of pairs) {
    if (usedM.has(m.id) || usedP.has(p)) continue;
    usedM.add(m.id);
    usedP.add(p);
  }
  const told = new Set<string>();
  for (const m of meals) {
    const k = `${m.date}|${m.text}`;
    if (usedM.has(m.id) || told.has(k)) continue;
    told.add(k);
    out.push({
      key: `lost:${k}`,
      text: `${m.date.slice(5).replace("-", ".")} “${m.text}”${m.amount ? ` (약 ${m.amount.toLocaleString("ko-KR")} ${m.currency || "원"})` : ""}은(는) 내 기록에 있는데 맞는 결제가 없어요. 빠진 결제인지 봐 주세요.`,
      ids: [],
    });
  }
  return out;
}
