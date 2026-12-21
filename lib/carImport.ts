// '내 기록'에서 찾은 자차 이동(한 구간씩)을 출장 단위로 묶어 Car Allowance 출장으로 바꾼다.
import type { RecItem } from "./records";
import { legKm, rateOf, withRoutes, type CarTrip, type Leg, type Place } from "./carAllowance";

export interface DriveGroup {
  id: string;
  legs: RecItem[];
  start: string;
  end: string;
  abroad: boolean;
  purpose: string;
  docAmount: number | null; // 자료에 적힌 금액 합계 (빠진 구간이 있으면 null)
  km: number;
}

const flat = (s: string) => s.replace(/\s/g, "");
const isReturn = (r: RecItem) => /\breturn/i.test(r.text);
const driveKey = (r: RecItem) => [r.date, flat(r.from), flat(r.to), r.km].join("|");

// 앞 구간의 도착지에서 다시 출발하면 같은 출장. 돌아왔으면(Return …, 처음 출발지) 거기서 끝난다.
export function groupDrives(items: RecItem[]): DriveGroup[] {
  // 같은 이동이 여러 자료에 있으면 한 번만 (한 자료 안에서 똑같은 줄이 두 번이면 그대로 둔다)
  const drives = items
    .filter((r) => r.kind === "drive" && r.km !== null)
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.date.localeCompare(b.r.date) || a.i - b.i)
    .map((x) => x.r);
  const groups: RecItem[][] = [];
  for (const r of drives) {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    const days = last ? (Date.parse(r.date) - Date.parse(last.date)) / 86_400_000 : 0;
    const back = last && (isReturn(last) || flat(last.to) === flat(g[0].from));
    if (last && !back && flat(last.to) === flat(r.from) && days <= 31) g.push(r);
    else groups.push([r]);
  }
  return groups.map((legs) => {
    const purposes = [...new Set(legs.filter((l) => !isReturn(l)).map((l) => l.text))];
    return {
      id: legs.map(driveKey).join("+"),
      legs,
      start: legs[0].date,
      end: legs[legs.length - 1].date,
      abroad: legs.some((l) => l.abroad),
      purpose: (purposes.length ? purposes : [legs[0].text]).join(", ").slice(0, 120),
      docAmount: legs.every((l) => l.amount !== null) ? legs.reduce((s, l) => s + (l.amount || 0), 0) : null,
      km: legs.reduce((s, l) => s + Math.floor(l.km || 0), 0),
    };
  });
}

// 여러 자료에 같은 이동이 있으면 첫 자료의 것만 쓴다
export function uniqueDrives(files: { items: RecItem[] }[]): RecItem[] {
  const seen = new Set<string>();
  return files.flatMap((f) => {
    const mine = f.items.filter((r) => r.kind === "drive" && !seen.has(driveKey(r)));
    mine.forEach((r) => seen.add(driveKey(r)));
    return mine;
  });
}

export const groupAmount = (g: DriveGroup, price: number | null) => g.km * (rateOf(g.start, price) || 0);

// 이미 넣은 출장인지: 날짜와 장소 순서가 같으면
export const alreadyAdded = (g: DriveGroup, trips: CarTrip[]) =>
  trips.some(
    (t) => t.start === g.start && t.src === g.id,
  );

export function toCarTrip(g: DriveGroup, price: number | null, mails: string[]): CarTrip {
  const en = [g.legs[0].fromEn || g.legs[0].from, ...g.legs.map((l) => l.toEn || l.to)];
  const middle = en.slice(1).filter((n, i, a) => (i < a.length - 1 || n !== en[0]) && n !== en[0]);
  // 'Return …' 으로 끝난 출장은 돌아온 곳을 방문지에서 뺀다 (구간이 하나뿐이면 둔다)
  if (g.legs.length > 1 && isReturn(g.legs[g.legs.length - 1]) && middle.length > 1 && middle[middle.length - 1] === en[en.length - 1])
    middle.pop();
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    src: g.id,
    start: g.start,
    end: g.end,
    purpose: g.purpose,
    route: en.join("->").slice(0, 200),
    visits: [...new Set(middle)].join(", ").slice(0, 300),
    places: [{ name: g.legs[0].from }, ...g.legs.map((l) => ({ name: l.to }))],
    legs: g.legs.map((l) => ({ meters: Math.round((l.km || 0) * 1000), docMeters: Math.round((l.km || 0) * 1000) })),
    price,
    mails,
    fuelShots: [],
  };
}

async function getJson(url: string) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `실패 (${res.status})`);
  return data;
}

// 회사 표기를 빼고, 안 나오면 앞이나 뒤 낱말을 하나씩 빼고 찾는다
export function searchNames(name: string): string[] {
  const base = name.replace(/㈜|\(주\)|주식회사/g, " ").replace(/\s+/g, " ").trim();
  const w = base.split(" ");
  return [...new Set([base, ...(w.length > 1 ? [w.slice(1).join(" "), w.slice(0, -1).join(" ")] : [])])].filter(
    (q) => q.length >= 2,
  );
}

// 장소 이름 → 좌표 → 구간별 경로. 거리는 자료에 적힌 값을 그대로 두고 지도와 비교할 때만 쓴다.
export async function resolveTrips(
  added: CarTrip[],
  update: (id: string, f: (t: CarTrip) => CarTrip) => void,
  onProgress: (s: string | null) => void,
): Promise<{ notFound: string[]; error: string }> {
  const names = [...new Set(added.flatMap((t) => t.places.map((p) => p.name)))];
  const found = new Map<string, Place>();
  let error = "";
  let n = 0;
  const pool = async <A,>(list: A[], f: (a: A) => Promise<void>) => {
    const rest = [...list];
    await Promise.all(
      [0, 1, 2].map(async () => {
        for (let a = rest.shift(); a !== undefined; a = rest.shift()) {
          try {
            await f(a);
          } catch (e) {
            error = (e as Error).message;
          }
        }
      }),
    );
  };
  await pool(names, async (name) => {
    onProgress(`장소를 지도에서 찾는 중… ${++n}/${names.length}`);
    for (const q of searchNames(name)) {
      const hit = (await getJson(`/api/route-map?q=${encodeURIComponent(q)}`)).places?.[0];
      if (hit) {
        found.set(name, { name, address: hit.address, x: hit.x, y: hit.y });
        return;
      }
    }
  });
  const fill = (p: Place) => (p.x === undefined ? found.get(p.name) || p : p);
  for (const t of added) update(t.id, (x) => ({ ...x, places: x.places.map(fill) }));

  // 같은 두 곳 사이는 한 번만 묻는다
  const pairs = new Map<string, { a: Place; b: Place }>();
  for (const t of added)
    t.legs.forEach((_, i) => {
      const [a, b] = [fill(t.places[i]), fill(t.places[i + 1])];
      if (a.x !== undefined && b.x !== undefined) pairs.set(`${a.name}|${b.name}`, { a, b });
    });
  n = 0;
  await pool([...pairs.entries()], async ([key, { a, b }]) => {
    onProgress(`구간 경로를 찾는 중… ${++n}/${pairs.size}`);
    const r = await getJson(`/api/route-map?from=${a.x},${a.y}&to=${b.x},${b.y}`);
    for (const t of added)
      update(t.id, (x) => ({
        ...x,
        legs: x.legs.map((l: Leg, i) =>
          !l.routes &&
          `${x.places[i].name}|${x.places[i + 1].name}` === key &&
          x.places[i].x === a.x &&
          x.places[i + 1].x === b.x
            ? withRoutes(l, r)
            : l,
        ),
      }));
  });
  onProgress(null);
  return { notFound: names.filter((x) => !found.has(x)), error };
}

export { legKm };
