// Car Allowance(자차 출장 유류비): 출장마다 구간 거리(km) × 단가를 계산한다.
//  - 거리: 구간마다 1km 미만은 버린다 (1.7km → 1km, 897m → 0km)
//  - 단가: 출발일의 전국 평균 휘발유 가격(오피넷)으로 정한다
//  - 합계는 Travel 엑셀에 'KR-Fuel charge' 한 줄, 증빙은 Car_Allowance.xlsx

export const FUEL_CATEGORY = "KR-Fuel charge";
export const COMPANY = "SUNGROW POWER KOREA";
export const OPINET_PAGE = "https://www.opinet.co.kr/user/dopospdrg/dopOsPdrgSelect.do";

// 유가 구간별 단가는 2026-07-01 출장부터. 그 전은 유가와 상관없이 330원.
export const TIER_START = "2026-07-01";
export const FLAT_RATE = 330;

export interface Place {
  name: string;
  address?: string;
  x?: number; // 경도
  y?: number; // 위도
}

// 카카오가 찾아 준 자동차 경로 하나
export interface RouteOption {
  meters: number;
  seconds: number; // 찾아본 시각의 교통 상황 기준
  toll: number; // 통행료(원)
  path: number[]; // 경로 좌표 [x, y, x, y, …]
}

export interface Leg {
  meters: number | null; // 지도에서 계산했거나 직접 적은 거리(m)
  routes?: RouteOption[]; // 추천 경로가 맨 앞
  pick?: number; // 고른 경로 (routes 의 순번)
  docMeters?: number; // 승인받은 자료에 적힌 거리(m). 있으면 지도 거리 대신 이 값을 쓴다
  at?: string; // 경로를 찾은 때 "2026-12-15 13:40"
  image?: string; // 지도 캡처 (data URL)
  fromApi?: boolean; // 카카오맵 오픈 API 지도를 캡처한 것 (출처 표기용)
}

export interface CarTrip {
  id: string;
  src?: string; // '내 기록'에서 넣은 출장이면 그 출처 (두 번 넣지 않게)
  start: string; // YYYY-MM-DD
  end: string;
  purpose: string; // 영어
  route: string; // 영어: Gwacheon->Daegu->Gwacheon
  visits: string; // 영어: 방문한 회사들
  places: Place[]; // 출발지, 방문지…, 도착지
  legs: Leg[]; // places.length - 1 개
  price: number | null; // 출발일 전국 평균 휘발유 가격 (원/L)
  priceManual?: boolean; // 직접 적은 가격
  mails: string[]; // 승인 메일 캡처
  fuelShots: string[]; // 오피넷 화면 캡처 (선택)
}

// 찾은 경로를 구간에 넣는다. 이미 적은 거리와 그림은 그대로 두고, 그 거리에 가장 가까운 경로를 고른다.
export function withRoutes(l: Leg, r: { routes: RouteOption[]; at?: string }): Leg {
  const want = l.docMeters ?? l.meters;
  let pick = 0;
  if (want !== null)
    r.routes.forEach((o, i) => {
      if (Math.abs(o.meters - want) < Math.abs(r.routes[pick].meters - want)) pick = i;
    });
  return { ...l, meters: l.meters ?? r.routes[0]?.meters ?? 0, routes: r.routes, pick, at: r.at };
}

// 자료에 적힌 거리와 지도 거리의 차이가 크면 지도 거리(m), 아니면 null
export function mapGap(l: Leg): number | null {
  const m = l.routes?.[l.pick ?? 0]?.meters;
  if (l.docMeters === undefined || m === undefined) return null;
  return Math.abs(m - l.docMeters) > Math.max(5000, l.docMeters * 0.1) ? m : null;
}

export const legKm = (leg: Leg): number => Math.floor((leg.meters || 0) / 1000);
export const tripKm = (t: CarTrip): number => t.legs.reduce((s, l) => s + legKm(l), 0);

// km 당 단가. 유가를 모르면 null.
export function rateOf(start: string, price: number | null): number | null {
  if (!start) return null;
  if (start < TIER_START) return FLAT_RATE;
  if (!price || price <= 0) return null;
  if (price < 1500) return 330;
  if (price < 1800) return 400;
  return 450;
}

export const tripAmount = (t: CarTrip): number => tripKm(t) * (rateOf(t.start, t.price) || 0);

// 엑셀에 넣기 전에 채워야 할 것들 (없으면 빈 배열)
export function missingOf(t: CarTrip): string[] {
  const out: string[] = [];
  if (!t.start || !t.end) out.push("날짜");
  else if (t.end < t.start) out.push("종료일(시작일보다 빨라요)");
  if (!t.purpose.trim()) out.push("목적");
  if (!t.route.trim()) out.push("이동 경로");
  if (!t.visits.trim()) out.push("방문한 곳");
  if (t.places.some((p) => !p.name.trim())) out.push("장소");
  if (t.legs.some((l) => l.meters === null)) out.push("거리");
  else if (tripKm(t) === 0) out.push("거리(0km)");
  if (t.start && rateOf(t.start, t.price) === null) out.push("유가");
  return out;
}

// 있으면 좋은 증빙인데 아직 없는 것 (다운로드는 막지 않는다)
export function evidenceMissing(t: CarTrip): string[] {
  const out: string[] = [];
  if (t.mails.length === 0) out.push("승인 메일");
  const n = t.legs.filter((l) => !l.image).length;
  if (n > 0) out.push(`지도 ${n}장`);
  return out;
}

export const sortTrips = (trips: CarTrip[]) => [...trips].sort((a, b) => a.start.localeCompare(b.start));

// Travel 엑셀에 넣을 한 줄. 완성된 출장이 없으면 null.
export function fuelRow(trips: CarTrip[]) {
  const ok = sortTrips(trips.filter((t) => missingOf(t).length === 0));
  const amount = ok.reduce((s, t) => s + tripAmount(t), 0);
  if (amount <= 0) return null;
  return {
    date: ok[0].start.replace(/-/g, "."),
    merchant: "Fuel charge",
    amount,
    currency: "KRW",
    category: FUEL_CATEGORY,
    group: "travel" as const, // 분류표로는 Expense 쪽이지만 Travel 엑셀에 넣는다
    approval: "",
    source: "manual",
    description: "Fuel charge",
  };
}
