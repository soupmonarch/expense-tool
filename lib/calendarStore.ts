// 서버 전용: 저장해 둔 캘린더 연결 (Apple 앱 암호, Google 토큰).
// - 이 사이트에는 개인 로그인이 없어서, 브라우저마다 주는 무작위 쿠키(httpOnly)로 주인을 구분한다.
//   저장소에는 쿠키의 해시만 이름으로 쓰므로, 저장소만 봐서는 남의 연결을 쓸 수 없다.
// - 계정·암호·토큰은 통째로 암호화한 글자만 저장한다. 180일 동안 쓰지 않으면 지워진다.
// - iSungrow 비밀번호는 저장하지 않는다 (가져올 때마다 바뀐다).
import { createHash, randomBytes } from "crypto";
import type { NextRequest, NextResponse } from "next/server";
import { kvEnabled, kvStore } from "./store";
import { decryptSecret, encryptSecret } from "./secretBox";

export type SavedProvider = "apple" | "google";
export interface AppleSecret {
  user: string;
  password: string;
}
export interface GoogleSecret {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // ms
}
type SecretOf<P extends SavedProvider> = P extends "apple" ? AppleSecret : GoogleSecret;

const COOKIE = "expense_calendar";
const TTL = 60 * 60 * 24 * 180;

// 저장소가 없는 로컬 테스트용 (개발 서버에서 파일마다 따로 불려도 같은 곳을 쓰도록 globalThis 에 둔다)
const g = globalThis as unknown as { __calendarMemory?: Map<string, string> };
const memory = (g.__calendarMemory ||= new Map<string, string>());
const useMemory = () => process.env.NODE_ENV !== "production";

export function ownerOf(req: NextRequest): string | null {
  const v = req.cookies.get(COOKIE)?.value || "";
  return /^[0-9a-f]{64}$/.test(v) ? v : null;
}
export const newOwner = () => randomBytes(32).toString("hex");
export function setOwnerCookie(res: NextResponse, owner: string) {
  res.cookies.set(COOKIE, owner, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TTL,
  });
}

const keyOf = (owner: string, p: SavedProvider) =>
  `expense_calendar:${createHash("sha256").update(owner).digest("hex")}:${p}`;

export async function saveConnection<P extends SavedProvider>(owner: string, p: P, secret: SecretOf<P>): Promise<void> {
  const key = keyOf(owner, p);
  const box = encryptSecret(JSON.stringify(secret), key);
  if (kvEnabled()) {
    try {
      await kvStore.set(key, box, { ex: TTL });
      return;
    } catch (e) {
      if (!useMemory()) throw e;
    }
  } else if (!useMemory()) throw new Error("KV is not configured");
  memory.set(key, box);
}

export async function getConnection<P extends SavedProvider>(owner: string | null, p: P): Promise<SecretOf<P> | null> {
  if (!owner) return null;
  const key = keyOf(owner, p);
  let box: string | null | undefined = useMemory() ? memory.get(key) : null;
  if (!box && kvEnabled()) box = await kvStore.get<string>(key);
  if (!box) return null;
  try {
    return JSON.parse(decryptSecret(box, key));
  } catch {
    return null; // 열쇠가 바뀌었거나 값이 망가짐 → 다시 연결하게 한다
  }
}

export async function deleteConnection(owner: string, p: SavedProvider): Promise<void> {
  const key = keyOf(owner, p);
  memory.delete(key);
  if (!kvEnabled()) return;
  try {
    await kvStore.del(key);
  } catch (e) {
    if (!useMemory()) throw e;
  }
}
