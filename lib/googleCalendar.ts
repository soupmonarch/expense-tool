// 서버 전용: Google 캘린더 (OAuth 2.0, 읽기 전용).
// 삼성 캘린더는 밖에서 읽는 길이 없어서, 일정을 Google 계정에 저장하게 한 뒤 여기로 읽는다.
import type { NextRequest } from "next/server";
import { CalError } from "./caldav";
import { deleteConnection, getConnection, saveConnection, type GoogleSecret } from "./calendarStore";
import type { CalEvent } from "./ical";

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
const DAY = 86400000;

export const googleReady = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
// Google 콘솔에 등록하는 '승인된 리디렉션 URI' 와 글자까지 같아야 한다
export const redirectUri = (req: NextRequest) => `${req.nextUrl.origin}/api/calendar/google/callback`;

const RECONNECT = "Google 연결이 끊어졌어요. 다시 연결해 주세요.";

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      ...params,
    }),
    signal: AbortSignal.timeout(15000),
  });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const expiry = (sec: unknown) => Date.now() + (Number(sec) || 3600) * 1000;

export async function exchangeCode(code: string, verifier: string, redirect: string): Promise<GoogleSecret> {
  const { ok, data } = await tokenRequest({
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: redirect,
  });
  if (!ok || !data.access_token || !data.refresh_token) {
    console.error("[google calendar] token exchange failed:", data.error || "no refresh token");
    throw new CalError("Google 연결에 실패했어요. 다시 시도해 주세요.");
  }
  if (!String(data.scope || "").split(" ").includes(GOOGLE_SCOPE))
    throw new CalError("캘린더 보기 권한이 없어요. 다시 연결하면서 권한을 허용해 주세요.", 403);
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: expiry(data.expires_in) };
}

async function refresh(owner: string, s: GoogleSecret): Promise<GoogleSecret> {
  const { ok, data } = await tokenRequest({ grant_type: "refresh_token", refresh_token: s.refreshToken });
  if (!ok || !data.access_token) {
    console.error("[google calendar] refresh failed:", data.error || "unknown");
    if (data.error === "invalid_grant") {
      await deleteConnection(owner, "google");
      throw new CalError(RECONNECT, 401);
    }
    throw new CalError("Google에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }
  const next = {
    accessToken: data.access_token as string,
    refreshToken: (data.refresh_token as string) || s.refreshToken,
    expiresAt: expiry(data.expires_in),
  };
  await saveConnection(owner, "google", next);
  return next;
}

export async function revokeGoogle(s: GoogleSecret): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: s.refreshToken }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);
}

interface GTime {
  date?: string;
  dateTime?: string;
}
export interface GEvent {
  status?: string;
  summary?: string;
  location?: string;
  start?: GTime;
  end?: GTime;
}

const kst = (iso: string) => new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");

export function fromGoogle(e: GEvent): CalEvent | null {
  if (e.status === "cancelled") return null;
  const text = { title: (e.summary || "").trim().slice(0, 200), location: (e.location || "").trim().slice(0, 200) };
  if (e.start?.date) {
    // Google 의 종일 일정 끝은 '다음 날'이라 하루를 뺀다
    const last = new Date(Date.parse(e.end?.date || e.start.date) - DAY).toISOString().slice(0, 10);
    return { start: e.start.date, end: last < e.start.date ? e.start.date : last, allDay: true, ...text };
  }
  if (!e.start?.dateTime || isNaN(Date.parse(e.start.dateTime))) return null;
  return { start: kst(e.start.dateTime), end: kst(e.end?.dateTime || e.start.dateTime), allDay: false, ...text };
}

export async function readGoogle(owner: string | null, from: string, to: string) {
  const saved = await getConnection(owner, "google");
  if (!owner || !saved) throw new CalError(RECONNECT, 401);
  let s = saved.expiresAt - Date.now() < 60_000 ? await refresh(owner, saved) : saved;

  async function get(path: string, params: Record<string, string>): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${s.accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return res.json();
      if (res.status === 401 && attempt === 0) {
        s = await refresh(owner as string, s);
        continue;
      }
      const reason = (await res.json().catch(() => ({})))?.error?.errors?.[0]?.reason;
      console.error("[google calendar] api failed:", res.status, reason || "");
      throw new CalError("Google 캘린더를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    }
  }
  async function pages(path: string, params: Record<string, string>): Promise<any[]> {
    const items: any[] = [];
    let pageToken = "";
    for (let i = 0; i < 10; i++) {
      const d = await get(path, pageToken ? { ...params, pageToken } : params);
      items.push(...(d.items || []));
      pageToken = d.nextPageToken || "";
      if (!pageToken) break;
    }
    return items;
  }

  // 화면에 켜 둔 캘린더만 읽고, 공휴일·생일 캘린더는 뺀다
  const list = (await pages("/users/me/calendarList", { maxResults: "250", minAccessRole: "reader" }))
    .filter((c) => (c.primary || c.selected) && !/#(holiday|contacts)@group\.v\.calendar\.google\.com$/.test(c.id))
    .slice(0, 20);
  const events: CalEvent[] = [];
  const seen = new Set<string>();
  let received = 0;
  for (const c of list) {
    const items = (await pages(`/calendars/${encodeURIComponent(c.id)}/events`, {
      singleEvents: "true",
      maxResults: "2500",
      timeZone: "Asia/Seoul",
      timeMin: `${from}T00:00:00+09:00`,
      timeMax: new Date(Date.parse(`${to}T00:00:00+09:00`) + DAY).toISOString(),
    })) as GEvent[];
    received += items.length;
    for (const it of items) {
      const e = fromGoogle(it);
      const key = e && `${e.start}|${e.title}`;
      if (!e || !key || seen.has(key)) continue;
      seen.add(key);
      events.push(e);
    }
  }
  events.sort((a, b) => a.start.localeCompare(b.start));
  return { calendars: list.length, received, events };
}
