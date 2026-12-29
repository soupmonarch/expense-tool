// 서버 전용: CalDAV 로 일정을 '읽기만' 한다 (iSungrow = DingTalk, Apple = iCloud).
// 계정은 정해 둔 서버와 그 회사 주소로만 보내고, 오류 메시지·기록에는 넣지 않는다.
import { eventsFromIcs } from "./ical";

export interface CalServer {
  base: URL;
  domain: string; // 옮겨 가도 되는 주소 (이 도메인과 그 아래)
  loginError: string;
  apple?: boolean;
}

// 로컬 테스트에서만 가짜 서버 주소를 쓸 수 있다.
const testBase = (name: string) => (process.env.NODE_ENV !== "production" ? process.env[name] : "") || "";

export const isungrowServer = (): CalServer => ({
  base: new URL(testBase("CALDAV_TEST_BASE") || "https://calendar.dingtalk.com/"),
  domain: "dingtalk.com",
  loginError: "로그인에 실패했어요. iSungrow에서 'CalDAV 계정 가져오기'를 다시 눌러 새 ID·비밀번호를 붙여넣어 주세요.",
});
// 주의: icloud.com 은 CalDAV 를 받지 않는다(501). 실제 서버는 caldav.icloud.com → pNN-caldav.icloud.com
export const appleServer = (): CalServer => ({
  base: new URL(testBase("APPLE_TEST_BASE") || "https://caldav.icloud.com/"),
  domain: "icloud.com",
  loginError: "Apple 로그인에 실패했어요. Apple 계정 이메일과 앱 암호를 확인해 주세요. (Apple 계정 비밀번호가 아니라 앱 암호예요)",
  apple: true,
});

export const basicAuth = (user: string, password: string) =>
  "Basic " + Buffer.from(`${user}:${password}`).toString("base64");

export class CalError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

function allowed(u: URL, server: CalServer): boolean {
  if (u.origin === server.base.origin) return true;
  return u.protocol === "https:" && (u.hostname === server.domain || u.hostname.endsWith("." + server.domain));
}

async function dav(server: CalServer, auth: string, method: string, url: URL, body: string, depth: number) {
  let target = url;
  for (let hop = 0; hop < 5; hop++) {
    if (!allowed(target, server)) throw new CalError("캘린더 서버가 다른 주소로 안내해서 멈췄어요.");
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
      throw new CalError(server.loginError, 401);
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

// 로그인해서 내 캘린더 모음 위치를 찾는다. 계정이 맞는지 확인할 때도 쓴다.
export async function findHome(server: CalServer, auth: string): Promise<URL> {
  // 1) 내 계정 → 2) 캘린더 모음 위치 → 3) 캘린더 목록 → 4) 기간 일정
  let principal: string | null = null;
  let r = await dav(server, auth, "PROPFIND", server.base, propfind("<d:current-user-principal/>"), 0);
  principal = hrefIn(r.text, "current-user-principal");
  if (!principal) {
    r = await dav(server, auth, "PROPFIND", new URL("/.well-known/caldav", server.base), propfind("<d:current-user-principal/>"), 0);
    principal = hrefIn(r.text, "current-user-principal");
  }
  if (!principal) throw new CalError("캘린더 계정 정보를 찾지 못했어요.");

  r = await dav(server, auth, "PROPFIND", new URL(principal, r.url), propfind("<c:calendar-home-set/>"), 0);
  const home = hrefIn(r.text, "calendar-home-set");
  if (!home) throw new CalError("캘린더 위치를 찾지 못했어요.");
  return new URL(home, r.url);
}

export async function readCaldav(server: CalServer, auth: string, from: string, to: string) {
  const home = await findHome(server, auth);
  const r = await dav(server, auth, "PROPFIND", home, propfind(`<d:displayname/><d:resourcetype/>${server.apple ? "<c:supported-calendar-component-set/>" : ""}`), 1);
  const listUrl = r.url;
  const calendars = tags(r.text, "response")
    .filter((x) => /<(?:[\w-]+:)?calendar[\s/>]/i.test(tags(x, "resourcetype")[0] || ""))
    // iCloud 는 '미리 알림' 목록도 섞어 준다: 일정(VEVENT)을 담는 것만
    .filter((x) => !server.apple || !/VTODO/i.test(x) || /VEVENT/i.test(x))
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
  const readOne = async (cal: URL) => {
    let res = await dav(server, auth, "REPORT", cal, ranged, 1);
    let data = tags(res.text, "calendar-data");
    if (data.length === 0 && !server.apple) {
      // 기간 필터를 제대로 처리하지 못하는 서버 대비: 필터 없이 한 번 더
      diag.retried = true;
      res = await dav(server, auth, "REPORT", cal, query(""), 1);
      data = tags(res.text, "calendar-data");
    }
    diag.status.push(res.status);
    diag.items += tags(res.text, "response").length;
    for (const d of data) ics.push(unxml(d));
  };
  const targets = calendars.slice(0, 20);
  if (server.apple) await Promise.all(targets.map(readOne));
  else for (const cal of targets) await readOne(cal);
  diag.received = ics.reduce((n, t) => n + (t.match(/BEGIN:VEVENT/g)?.length || 0), 0);
  const events = eventsFromIcs(ics, from, to);
  console.log("[calendar]", JSON.stringify({ server: server.domain, ...diag, from, to, inRange: events.length }));
  return { calendars: calendars.length, received: diag.received, events };
}
