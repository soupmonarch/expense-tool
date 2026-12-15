// 날짜별 전국 평균 보통휘발유 가격. (서버 전용)
//  1) 2026-01-01 ~ 2026-12-14: 오피넷 '평균판매가격' 페이지 값을 파일로 저장해 둔 것
//  2) 그 뒤: 매일 밤 cron 이 오피넷 API 의 '현재' 가격을 KV 에 저장 (API 는 지난 날짜를 주지 않는다)
//  3) 오늘 날짜인데 아직 저장 전이면 바로 조회
import history from "@/data/gasoline-2026.json";
import { getFuelPrice, saveFuelPrice } from "./store";

const FIXED = history as Record<string, number>;

export const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

// 오피넷에서 지금 가격을 받아 저장한다. 인증키가 없거나 실패하면 오류를 던진다.
export async function fetchAndStoreToday(): Promise<{ date: string; price: number }> {
  const key = process.env.OPINET_API_KEY?.trim();
  if (!key) throw new Error("OPINET_API_KEY 가 없어요.");
  const res = await fetch(
    `https://www.opinet.co.kr/api/avgAllPrice.do?out=json&certkey=${encodeURIComponent(key)}`,
    { cache: "no-store", signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`오피넷 응답 오류 (${res.status})`);
  const data = await res.json().catch(() => null);
  const list: any[] = [data?.RESULT?.OIL ?? []].flat();
  const oil = list.find((o) => o?.PRODCD === "B027"); // 보통휘발유
  const price = Number(oil?.PRICE);
  const d = String(oil?.TRADE_DT || "").replace(/\D/g, "");
  if (!(price > 0) || d.length !== 8) throw new Error("오피넷에서 휘발유 가격을 받지 못했어요.");
  const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  await saveFuelPrice(date, price);
  return { date, price };
}

export async function fuelPriceOn(date: string): Promise<number | null> {
  if (FIXED[date]) return FIXED[date];
  const saved = await getFuelPrice(date);
  if (saved) return saved;
  if (date !== kstToday()) return null;
  try {
    const now = await fetchAndStoreToday();
    return now.date === date ? now.price : null;
  } catch (e) {
    console.error("opinet failed:", (e as Error).message);
    return null;
  }
}
