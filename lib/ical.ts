// CalDAV 로 받은 iCalendar(VEVENT) 글을 일정 목록으로 바꾼다.
// - 시간대(TZID / Z / 날짜만)를 한국 시각으로 맞춘다.
// - 반복 일정(RRULE)을 날짜별로 펼치고, 뺀 날(EXDATE)·바뀐 회차(RECURRENCE-ID)를 반영한다.
// - 요청한 기간 안의 일정만 돌려준다(서버가 기간 밖 일정도 섞어 보내기 때문).

export interface CalEvent {
  start: string; // 한국 시각 "2026-12-08 16:00" (종일 일정은 "2026-12-08")
  end: string;
  allDay: boolean;
  title: string;
  location: string;
}

interface Prop {
  params: Record<string, string>;
  value: string;
}
type Props = Record<string, Prop[]>;

const KST = "Asia/Seoul";
const DAY = 86400000;

function unescapeText(s: string): string {
  return s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

function parseProps(block: string): Props {
  const props: Props = {};
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z-]+)((?:;[^:]*)?):(.*)$/);
    if (!m) continue;
    const params: Record<string, string> = {};
    for (const p of m[2].split(";").slice(1)) {
      const i = p.indexOf("=");
      if (i > 0) params[p.slice(0, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, "");
    }
    (props[m[1].toUpperCase()] ||= []).push({ params, value: m[3] });
  }
  return props;
}

// 여러 이름으로 오는 시간대를 IANA 이름으로
function zoneOf(tzid?: string): string {
  if (!tzid) return KST;
  const z = tzid.replace(/^\/+/, "");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return z;
  } catch {
    if (/china|shanghai|beijing|taipei|hong ?kong|singapore/i.test(z)) return "Asia/Shanghai";
    if (/utc|gmt/i.test(z)) return "UTC";
    return KST;
  }
}

// 어떤 시간대의 '벽시계 시각'을 실제 시각(ms)으로
function zonedToMs(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (ms: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
        .formatToParts(new Date(ms))
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
  };
  let ms = guess - offset(guess);
  ms = guess - offset(ms);
  return ms;
}

interface When {
  ms: number; // 실제 시각
  allDay: boolean;
  zone: string;
  // 벽시계 (반복 일정 계산용)
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function parseWhen(p?: Prop): When | null {
  if (!p) return null;
  const m = p.value.trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const allDay = !m[4] || p.params.VALUE === "DATE";
  const [h, mi, s] = allDay ? [0, 0, 0] : [+m[4], +m[5], +(m[6] || 0)];
  const zone = m[7] ? "UTC" : zoneOf(p.params.TZID);
  const ms = allDay ? Date.UTC(y, mo - 1, d) : zonedToMs(y, mo, d, h, mi, s, zone);
  return { ms, allDay, zone, y, mo, d, h, mi, s };
}

function parseDuration(v?: string): number {
  const m = String(v || "").match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const ms = ((+(m[2] || 0) * 7 + +(m[3] || 0)) * 24 * 3600 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

// 실제 시각 → 한국 시각 글자
function kstText(ms: number, allDay: boolean): string {
  if (allDay) return new Date(ms).toISOString().slice(0, 10);
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");
}

const WD = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

// 반복 규칙으로 회차 시작 날짜(벽시계 기준 UTC 자정 ms)를 펼친다.
function expandDates(rule: string, first: When, untilMs: number, limitDayMs: number): number[] {
  const r: Record<string, string> = {};
  for (const part of rule.split(";")) {
    const [k, v] = part.split("=");
    if (k && v) r[k.toUpperCase()] = v.toUpperCase();
  }
  const freq = r.FREQ;
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  const startDay = Date.UTC(first.y, first.mo - 1, first.d);
  const byDay = (r.BYDAY || "")
    .split(",")
    .filter(Boolean)
    .map((x) => {
      const m = x.match(/^([+-]?\d+)?([A-Z]{2})$/);
      return m ? { n: m[1] ? Number(m[1]) : 0, wd: WD.indexOf(m[2]) } : null;
    })
    .filter((x): x is { n: number; wd: number } => !!x && x.wd >= 0);
  const byMonthDay = (r.BYMONTHDAY || "").split(",").filter(Boolean).map(Number);
  const byMonth = (r.BYMONTH || "").split(",").filter(Boolean).map(Number);
  // 주 시작(WKST, 기본 월요일) 기준 몇 번째 주인지
  const wkst = Math.max(0, WD.indexOf(r.WKST || "MO"));
  const weekIndex = (dayMs: number) => Math.floor((dayMs / DAY + 4 - wkst + 7 * 1e5) / 7);

  const out: number[] = [];
  let n = 0;
  const end = Math.min(untilMs, limitDayMs);
  for (let day = startDay; day <= end && n < count; day += DAY) {
    const dt = new Date(day);
    const [y, mo, d, wd] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), dt.getUTCDay()];
    const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const monthDayOk = (md: number) => (md > 0 ? md === d : daysInMonth + md + 1 === d);
    const nthOk = (b: { n: number; wd: number }) => {
      if (b.wd !== wd) return false;
      if (!b.n) return true;
      return b.n > 0 ? Math.ceil(d / 7) === b.n : Math.ceil((daysInMonth - d + 1) / 7) === -b.n;
    };
    let ok = false;
    if (freq === "DAILY") {
      ok = ((day - startDay) / DAY) % interval === 0 && (!byDay.length || byDay.some(nthOk));
    } else if (freq === "WEEKLY") {
      const days = byDay.length ? byDay.map((b) => b.wd) : [new Date(startDay).getUTCDay()];
      ok = days.includes(wd) && (weekIndex(day) - weekIndex(startDay)) % interval === 0;
    } else if (freq === "MONTHLY") {
      const months = (y - first.y) * 12 + (mo - first.mo);
      const dayOk = byDay.length ? byDay.some(nthOk) : byMonthDay.length ? byMonthDay.some(monthDayOk) : d === first.d;
      ok = months % interval === 0 && dayOk;
    } else if (freq === "YEARLY") {
      const monthOk = byMonth.length ? byMonth.includes(mo) : mo === first.mo;
      const dayOk = byDay.length ? byDay.some(nthOk) : byMonthDay.length ? byMonthDay.some(monthDayOk) : d === first.d;
      ok = (y - first.y) % interval === 0 && monthOk && dayOk;
    } else {
      return [startDay];
    }
    if (!ok) continue;
    n++;
    out.push(day);
  }
  return out;
}

// calendar-data 글 여러 개 → 기간(한국 날짜 "2026-12-01" ~ "2026-12-15", 끝 날짜 포함) 안 일정
export function eventsFromIcs(icsList: string[], from: string, to: string): CalEvent[] {
  const fromMs = Date.parse(from + "T00:00:00+09:00");
  const toMs = Date.parse(to + "T00:00:00+09:00") + DAY;

  // 반복 일정 원본(UID별)과 바뀐 회차(UID + RECURRENCE-ID 시각)를 모은다.
  const blocks: Props[] = [];
  for (const ics of icsList) {
    // 서버마다 줄바꿈이 \r\n, \n, \r\r\n 등으로 달라서 하나로 맞춘 뒤, 접힌 줄을 편다.
    const text = ics.replace(/\r+\n?/g, "\n").replace(/\n[ \t]/g, "");
    for (const m of text.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)) {
      blocks.push(parseProps(m[1].replace(/BEGIN:VALARM[\s\S]*?END:VALARM\r?\n?/g, "")));
    }
  }
  const overrides = new Map<string, Props>();
  for (const p of blocks) {
    const rid = parseWhen(p["RECURRENCE-ID"]?.[0]);
    if (rid) overrides.set(`${p.UID?.[0]?.value}|${rid.ms}`, p);
  }

  const out: CalEvent[] = [];
  const seen = new Set<string>();
  const push = (p: Props, startMs: number, endMs: number, allDay: boolean) => {
    if (/CANCELLED/i.test(p.STATUS?.[0]?.value || "")) return;
    // 기간과 겹치는 일정만 (종일 일정은 날짜 기준)
    const s = allDay ? Date.parse(kstText(startMs, true) + "T00:00:00+09:00") : startMs;
    const e = allDay ? Date.parse(kstText(endMs, true) + "T00:00:00+09:00") : endMs;
    if (!(s < toMs && Math.max(e, s + 1) > fromMs)) return;
    const ev: CalEvent = {
      start: kstText(startMs, allDay),
      end: kstText(allDay ? endMs - DAY : endMs, allDay),
      allDay,
      title: unescapeText(p.SUMMARY?.[0]?.value || "").slice(0, 200),
      location: unescapeText(p.LOCATION?.[0]?.value || "").slice(0, 200),
    };
    const key = `${ev.start}|${ev.title}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(ev);
  };

  for (const p of blocks) {
    if (p["RECURRENCE-ID"]) continue; // 바뀐 회차는 원본을 펼칠 때 끼워 넣는다
    const start = parseWhen(p.DTSTART?.[0]);
    if (!start) continue;
    const endWhen = parseWhen(p.DTEND?.[0]);
    const length = endWhen
      ? Math.max(0, endWhen.ms - start.ms)
      : p.DURATION
        ? parseDuration(p.DURATION[0].value)
        : start.allDay
          ? DAY
          : 0;
    const rule = p.RRULE?.[0]?.value;
    if (!rule) {
      push(p, start.ms, start.ms + length, start.allDay);
      continue;
    }

    const untilRaw = rule.match(/UNTIL=([0-9TZ]+)/i)?.[1];
    const until = untilRaw ? parseWhen({ params: {}, value: untilRaw }) : null;
    const untilDay = until ? Date.UTC(until.y, until.mo - 1, until.d) + (until.allDay ? 0 : DAY) : Infinity;
    const excluded = new Set<number>();
    for (const ex of p.EXDATE || []) {
      for (const v of ex.value.split(",")) {
        const w = parseWhen({ params: ex.params, value: v });
        if (w) excluded.add(w.allDay ? Date.UTC(w.y, w.mo - 1, w.d) : w.ms);
      }
    }
    const uid = p.UID?.[0]?.value;
    for (const day of expandDates(rule, start, untilDay, toMs + DAY)) {
      const dt = new Date(day);
      const [y, mo, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
      const occ = start.allDay ? day : zonedToMs(y, mo, d, start.h, start.mi, start.s, start.zone);
      if (until && !start.allDay && occ > until.ms) break;
      if (excluded.has(occ) || excluded.has(day)) continue;
      const ov = overrides.get(`${uid}|${occ}`);
      if (ov) {
        const os = parseWhen(ov.DTSTART?.[0]);
        const oe = parseWhen(ov.DTEND?.[0]);
        if (os) push({ ...p, ...ov }, os.ms, oe ? oe.ms : os.ms + length, os.allDay);
        continue;
      }
      push(p, occ, occ + length, start.allDay);
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
