// 출장 일비(Travel Allowance): BPM에서 승인된 출장 날짜를 등록하면
// 날짜 수 × 하루 금액을 Travel 엑셀에 한 행으로 넣는다(영수증 없음).

export const TRAVEL_ALLOWANCE_CATEGORY = "KR-Travel Costs - Travel Allowance";
export const DAILY_ALLOWANCE_KRW = 60_000; // 국내 출장 하루 금액

// 날짜는 "YYYY-MM-DD" 문자열로 다룬다(시간대 문제를 피하려고 Date 대신 숫자로 계산).
export interface Trip {
  start: string;
  end: string;
  // 해외 출장: 원화 금액은 BPM 승인 뒤 회사 시스템 환율로 정해지므로 사용자가 그대로 적는다
  abroad?: { country: string; krw: number };
}

export const isAbroad = (t: Trip) => !!t.abroad;

function toUtc(d: string): number {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
}

function fromUtc(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

const DAY = 86_400_000;

// 등록한 출장들의 날짜(겹치는 날은 한 번만), 오름차순
export function tripDays(trips: Trip[]): string[] {
  const set = new Set<string>();
  for (const t of trips) {
    const a = Math.min(toUtc(t.start), toUtc(t.end));
    const b = Math.max(toUtc(t.start), toUtc(t.end));
    for (let x = a; x <= b; x += DAY) set.add(fromUtc(x));
  }
  return [...set].sort();
}

// 연속된 날짜끼리 묶어 "12.01-12.03, 12.07, 12.11-12.14" 처럼 쓴다.
// 여러 해가 섞이면 "2026.12.30-2027.01.02" 처럼 연도도 붙인다.
export function daysLabel(days: string[]): string {
  if (days.length === 0) return "";
  const withYear = new Set(days.map((d) => d.slice(0, 4))).size > 1;
  const fmt = (d: string) => (withYear ? d.replace(/-/g, ".") : d.slice(5).replace("-", "."));
  const runs: [string, string][] = [];
  for (const d of days) {
    const last = runs[runs.length - 1];
    if (last && toUtc(d) - toUtc(last[1]) === DAY) last[1] = d;
    else runs.push([d, d]);
  }
  return runs.map(([a, b]) => (a === b ? fmt(a) : `${fmt(a)}-${fmt(b)}`)).join(", ");
}

// 엑셀에 넣을 한 행. 등록한 날이 없으면 null.
// 국내 출장만. 해외 출장은 overseasRows 가 따로 한 줄씩 만든다.
export function allowanceRow(trips: Trip[]) {
  const days = tripDays(trips.filter((t) => !t.abroad));
  if (days.length === 0) return null;
  return {
    date: days[0].replace(/-/g, "."),
    merchant: "Travel Allowance",
    amount: days.length * DAILY_ALLOWANCE_KRW,
    currency: "KRW",
    category: TRAVEL_ALLOWANCE_CATEGORY,
    approval: "",
    source: "manual",
    description: `Travel Allowance (${daysLabel(days)})`,
    days: days.length,
  };
}

// 해외 출장 한 건 = 한 줄. 나라와 원화 금액을 다 적은 것만.
export function overseasRows(trips: Trip[]) {
  return trips
    .filter((t) => t.abroad && t.abroad.country.trim() && t.abroad.krw > 0)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((t) => ({
      date: t.start.replace(/-/g, "."),
      merchant: "Overseas Travel Allowance",
      amount: t.abroad!.krw,
      currency: "KRW",
      category: TRAVEL_ALLOWANCE_CATEGORY,
      approval: "",
      source: "manual",
      description: `Overseas travel allowance - ${t.abroad!.country.trim()} (${daysLabel(tripDays([t]))})`,
    }));
}
