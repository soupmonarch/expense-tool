// '내 기록'(메모·표·PDF 등)에서 AI 가 찾아낸 일들을 결제와 짝짓는다.
// AI 는 글을 읽어 정리만 하고, 짝짓기와 금액 계산은 모두 여기 코드가 한다.
// 기록은 화면 메모리에만 두고 저장하지 않는다.

export type RecKind = "meal" | "drive" | "trip" | "other";

export interface RecItem {
  id: string;
  kind: RecKind;
  date: string; // YYYY-MM-DD
  end: string; // 여러 날이면 마지막 날, 아니면 date 와 같다
  time: string; // "19:30" 또는 ""
  who: string; // 영어: 만난 회사·사람
  place: string; // 영어: 장소
  text: string; // 영어: Description 에 쓸 문장 (날짜 없이). drive 는 목적
  amount: number | null; // 기록에 적힌 (대략의) 금액
  currency: string; // "KRW" … 모르면 ""
  from: string; // drive: 원문 출발지
  to: string; // drive: 원문 도착지
  fromEn: string;
  toEn: string;
  km: number | null;
  abroad: boolean; // 해외 출장과 관련된 것
  quote: string; // 원문의 그 줄
  unsure: boolean; // 원문에서 그 줄을 찾지 못했거나 날짜가 어림 → 자동으로 쓰지 않는다
}

export interface RecFile {
  id: string;
  key: string; // 같은 파일을 두 번 넣었는지 확인용
  name: string;
  file: File | null; // 붙여 넣은 글이면 null
  status: "reading" | "done" | "error";
  note: string; // 진행 상황이나 안내
  items: RecItem[];
  transcript?: string; // 녹음이면 받아쓴 글
  approval: boolean; // 상사 승인 메일 등 승인 증빙
  kind: "record" | "receipt" | "card"; // 영수증·카드 내역을 잘못 넣었는지
}

export interface PayInfo {
  id: number;
  date: string; // YYYY-MM-DD
  time: string;
  amount: number;
  currency: string;
  meal: boolean; // 접대비(식대) 분류
  travel: boolean; // Travel 분류
}

const DAY = 86_400_000;
const dayNo = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY;
const minutes = (t: string) => {
  const m = t.match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// 결제와 기록이 얼마나 맞는지 (작을수록 잘 맞음). 관련이 없으면 null.
export function recScore(p: PayInfo, r: RecItem): number | null {
  if (!p.date || !r.date) return null;
  if (r.kind === "meal" && p.travel) return null;
  if ((r.kind === "drive" || r.kind === "trip") && !p.travel) return null;
  // 금액: 자차 유류비는 카드 결제 금액이 아니므로 비교하지 않는다
  let money = 2;
  if (r.amount && r.kind !== "drive" && (!r.currency || r.currency === (p.currency || "KRW"))) {
    const diff = Math.abs(r.amount - p.amount) / Math.max(r.amount, p.amount);
    if (diff > 0.6) return null;
    money = diff <= 0.02 ? 0 : diff <= 0.25 ? 1 : 3;
  }
  const d = dayNo(p.date);
  const inside = d >= dayNo(r.date) && d <= dayNo(r.end || r.date);
  if (!inside) {
    // 자정을 넘긴 결제: 하루 차이는 금액이 거의 같을 때만
    const near = Math.min(Math.abs(d - dayNo(r.date)), Math.abs(d - dayNo(r.end || r.date)));
    if (near > 1 || money !== 0) return null;
    return 4;
  }
  const a = minutes(p.time);
  const b = minutes(r.time);
  const late = a !== null && b !== null && Math.abs(a - b) > 240 ? 3 : 0;
  const kind = p.meal && r.kind !== "meal" ? 2 : 0;
  return money + late + kind;
}

export function recCandidates(p: PayInfo, items: RecItem[]): { r: RecItem; score: number }[] {
  return items
    .map((r) => ({ r, score: recScore(p, r) }))
    .filter((x): x is { r: RecItem; score: number } => x.score !== null)
    .sort((x, y) => x.score - y.score)
    .slice(0, 3);
}

// 자동으로 채울 짝. 식대는 결제와 식사 기록이 서로에게 하나뿐인 최선일 때만.
export function recAutoMatches(pays: PayInfo[], items: RecItem[]): Map<number, string> {
  const meals = items.filter((r) => r.kind === "meal" && !r.unsure);
  const wants = new Map<string, { pay: number; score: number }[]>();
  for (const p of pays) {
    if (!p.meal) continue;
    const list = recCandidates(p, meals).filter((x) => x.score <= 2);
    if (list.length === 0 || (list[1] && list[1].score === list[0].score)) continue;
    const id = list[0].r.id;
    wants.set(id, [...(wants.get(id) || []), { pay: p.id, score: list[0].score }]);
  }
  const out = new Map<number, string>();
  for (const [id, list] of wants) {
    list.sort((a, b) => a.score - b.score);
    if (!list[1] || list[1].score > list[0].score) out.set(list[0].pay, id);
  }
  // 교통·주차·숙박: 그날의 이동·출장 기록이 하나뿐이면 (출장 하나에 결제 여러 건이 붙어도 된다)
  const trips = items.filter((r) => (r.kind === "drive" || r.kind === "trip") && !r.unsure);
  for (const p of pays) {
    if (!p.travel) continue;
    const list = recCandidates(p, trips);
    if (list.length === 1 && list[0].score <= 2) out.set(p.id, list[0].r.id);
  }
  return out;
}

// 이름 비교용: 글자와 숫자만
export const nameKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const sameWho = (a: string, b: string) => {
  const [x, y] = [nameKey(a), nameKey(b)];
  return x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x));
};
