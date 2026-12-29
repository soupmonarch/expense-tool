// 서버 전용: 비밀번호·토큰 암복호화 (AES-256-GCM).
// 열쇠는 환경변수 ENCRYPTION_KEY 에만 둔다 (32바이트: hex 64자 또는 base64).
// 열쇠를 바꾸거나 잃어버리면 저장해 둔 값은 풀 수 없고, 사용자가 다시 연결해야 한다.
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

function key(): Buffer | null {
  const raw = (process.env.ENCRYPTION_KEY || "").trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(raw)) {
    const b = Buffer.from(raw, "base64");
    if (b.length === 32) return b;
  }
  return null;
}

export function encryptionReady(): boolean {
  return key() !== null;
}

// context: 이 값이 누구의 무엇인지. 풀 때 같은 context 가 아니면 실패한다 (다른 사람 칸으로 옮겨 쓰지 못하게).
export function encryptSecret(plain: string, context: string): string {
  const k = key();
  if (!k) throw new Error("ENCRYPTION_KEY is missing or not 32 bytes");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  c.setAAD(Buffer.from(context));
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptSecret(box: string, context: string): string {
  const k = key();
  if (!k) throw new Error("ENCRYPTION_KEY is missing or not 32 bytes");
  const [v, iv, tag, data] = String(box).split(".");
  if (v !== "v1" || !iv || !tag || data === undefined) throw new Error("bad secret format");
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  d.setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
