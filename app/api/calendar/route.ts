import { NextRequest, NextResponse } from "next/server";
import { eventsFromIcs } from "@/lib/ical";

export const runtime = "nodejs";
export const maxDuration = 30;

// POST: DingTalk 캘린더(CalDAV)에서 기간 안 일정을 '읽기만' 해서 돌려준다.
// - 사용자 이름·비밀번호는 이 요청에서만 쓰고 저장·기록하지 않는다(오류 메시지에도 넣지 않음).
// - 접속 서버는 calendar.dingtalk.com 으로 고정한다(다른 주소로 계정을 보내지 않게).
//   로컬 테스트에서만 CALDAV_TEST_BASE(가짜 서버 주소)를 쓸 수 있다.
const DEFAULT_BASE = "https://calendar.dingtalk.com/";

function baseUrl(): URL {
  const test = process.env.NODE_ENV !== "production" ? process.env.CALDAV_TEST_BASE : "";
  return new URL(test || DEFAULT_BASE);
}

class CalError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

function allowed(u: URL, base: URL): boolean {
  if (u.origin === base.origin) return true;
  return u.protocol === "https:" && (u.hostname === "dingtalk.com" || u.hostname.endsWith(".dingtalk.com"));
}

async function dav(base: URL, auth: string, method: string, url: URL, body: string, depth: number) {
  let target = url;
  for (let hop = 0; hop < 5; hop++) {
    if (!allowed(target, base)) throw new CalError("캘린더 서버가 다른 주소로 안내해서 멈췄어요.");
    const res = await fetch(target, {
      method,
      redirect: "manual",
      headers: { Authorization: auth, "Content-Type": "application/xml; charset=utf-8", Depth: String(depth) },
      body,
      signal: AbortSignal.timeout(15000),
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      target = new URL(loc, target);
      continue;
    }
    if (res.status === 401 || res.status === 403)
      throw new CalError("로그인에 실패했어요. iSungrow에서 'CalDAV 계정 가져오기'를 다시 눌러 새 ID·비밀번호를 붙여넣어 주세요.", 401);
    const text = await res.text();
    if (text.length > 5_000_000) throw new CalError("일정이 너무 많아요. 기간을 줄여 주세요.");
    return { status: res.status, url: target, text };
  }
  throw new CalError("캘린더 서버 주소 이동이 너무 많아요.");
}

const unxml = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#13;/g, "\r")
    .replace(/&#10;/g, "\n")
    .replace(/&amp;/g, "&");
const tags = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, "gi"))].map(
    (m) => m[1],
  );
const hrefIn = (xml: string, name: string) => {
  const block = tags(xml, name)[0];
  const href = block && tags(block, "href")[0];
  return href ? unxml(href.trim()) : null;
};
const propfind = (props: string) =>
  `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: NextRequest) {
  let body: { user?: unknown; password?: unknown; from?: unknown; to?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않아요." }, { status: 400 });
  }
  const user = typeof body.user === "string" ? body.user.trim() : "";
  const password = typeof body.password === "string" ? body.password.trim() : "";
  const from = String(body.from || "");
  const to = String(body.to || "");
  if (!user || !password || user.length > 200 || password.length > 200)
    return NextResponse.json({ error: "사용자 이름과 비밀번호를 넣어 주세요." }, { status: 400 });
  if (!DATE.test(from) || !DATE.test(to) || from > to)
    return NextResponse.json({ error: "기간이 올바르지 않아요." }, { status: 400 });
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 400)
    return NextResponse.json({ error: "기간은 1년 안으로 정해 주세요." }, { status: 400 });

  const base = baseUrl();
  const auth = "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
  try {
    // 1) 내 계정 → 2) 캘린더 모음 위치 → 3) 캘린더 목록 → 4) 기간 일정
    let principal: string | null = null;
    let r = await dav(base, auth, "PROPFIND", base, propfind("<d:current-user-principal/>"), 0);
    principal = hrefIn(r.text, "current-user-principal");
    if (!principal) {
      r = await dav(base, auth, "PROPFIND", new URL("/.well-known/caldav", base), propfind("<d:current-user-principal/>"), 0);
      principal = hrefIn(r.text, "current-user-principal");
    }
    if (!principal) throw new CalError("캘린더 계정 정보를 찾지 못했어요.");

    r = await dav(base, auth, "PROPFIND", new URL(principal, r.url), propfind("<c:calendar-home-set/>"), 0);
    const home = hrefIn(r.text, "calendar-home-set");
    if (!home) throw new CalError("캘린더 위치를 찾지 못했어요.");

    r = await dav(base, auth, "PROPFIND", new URL(home, r.url), propfind("<d:displayname/><d:resourcetype/>"), 1);
    const listUrl = r.url;
    const calendars = tags(r.text, "response")
      .filter((x) => /<(?:[\w-]+:)?calendar[\s/>]/i.test(tags(x, "resourcetype")[0] || ""))
      .map((x) => new URL(unxml((tags(x, "href")[0] || "").trim()), listUrl));

    // 서버 쪽 기간 필터는 넉넉히(앞뒤 한 달) 걸고, 정확한 기간은 eventsFromIcs 가 다시 거른다.
    const stamp = (d: string, shiftDays: number) =>
      new Date(Date.parse(d + "T00:00:00Z") + shiftDays * 86400000).toISOString().slice(0, 10).replace(/-/g, "") + "T000000Z";
    const query = (range: string) =>
      `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${range}</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const ranged = query(`<c:time-range start="${stamp(from, -31)}" end="${stamp(to, 32)}"/>`);

    // 문제를 찾기 위한 개수 기록 (일정 내용·계정 정보는 남기지 않는다)
    const diag = { calendars: calendars.length, status: [] as number[], items: 0, received: 0, retried: false };
    const ics: string[] = [];
    for (const cal of calendars.slice(0, 20)) {
      let res = await dav(base, auth, "REPORT", cal, ranged, 1);
      let data = tags(res.text, "calendar-data");
      if (data.length === 0) {
        // 기간 필터를 제대로 처리하지 못하는 서버 대비: 필터 없이 한 번 더
        diag.retried = true;
        res = await dav(base, auth, "REPORT", cal, query(""), 1);
        data = tags(res.text, "calendar-data");
      }
      diag.status.push(res.status);
      diag.items += tags(res.text, "response").length;
      for (const d of data) ics.push(unxml(d));
    }
    diag.received = ics.reduce((n, t) => n + (t.match(/BEGIN:VEVENT/g)?.length || 0), 0);
    const events = eventsFromIcs(ics, from, to);
    console.log("[calendar]", JSON.stringify({ ...diag, from, to, inRange: events.length }));
    return NextResponse.json({ calendars: calendars.length, received: diag.received, events });
  } catch (e) {
    if (e instanceof CalError) return NextResponse.json({ error: e.message }, { status: e.status });
    // 원인 메시지에 계정 정보가 섞이지 않도록 일반 문구만 돌려준다.
    return NextResponse.json({ error: "캘린더 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, { status: 502 });
  }
}
