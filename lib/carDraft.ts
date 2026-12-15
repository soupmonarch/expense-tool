// 적고 있던 Car Allowance 출장을 이 브라우저에만 저장한다 (지도·메일 그림이 커서 IndexedDB 사용).
import type { CarTrip } from "./carAllowance";

const open = () =>
  new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open("expense_tool", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("draft");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

async function run<V>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<V>): Promise<V> {
  const db = await open();
  try {
    return await new Promise<V>((res, rej) => {
      const r = f(db.transaction("draft", mode).objectStore("draft"));
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  } finally {
    db.close();
  }
}

export async function loadCarDraft(): Promise<CarTrip[]> {
  try {
    const v = await run("readonly", (s) => s.get("car"));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export async function saveCarDraft(trips: CarTrip[]): Promise<void> {
  try {
    await run("readwrite", (s) => s.put(trips, "car"));
  } catch {
    /* 저장이 안 되는 브라우저에서도 작업은 계속된다 */
  }
}
