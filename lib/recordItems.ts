// 서버 전용: AI 가 뽑아 낸 '있었던 일'의 모양과 검사. /api/records(파일)와 /api/chat(대화)이 함께 쓴다.
export const ITEM_FIELDS = [
  '- kind: "meal" (ate/drank with or treated someone, business entertainment, gift), "drive" (one leg driven by private car, with a from and a to), "trip" (a business trip given as dates or a destination, not a car leg), "other" (meeting, visit, purchase or anything else that could explain a payment)',
  '- date: "YYYY-MM-DD"; end: last day "YYYY-MM-DD" if it spans several days, else "". If the year is missing take it from the context or headings; if still unknown choose the year that puts it closest to the payment period. Skip events with no recoverable date.',
  '- time: "HH:mm" 24h or "". Lunch/dinner without a time → ""',
  "- who: the people/company met, in English (romanize Korean names, e.g. 김철수 부장 → Manager Kim Cheol-su; use official English company names). \"\" if none",
  '- place: restaurant, city or venue in English, or ""',
  '- text: short natural English phrase (max 80 chars, no date, no amount) usable as an expense description, e.g. "Dinner with Samsung C&T (Manager Kim)", "Meeting with KIPE". For kind "drive": only the purpose, e.g. "Customer Meeting", "Return to Office"',
  "- amount: the amount in the notes as a number (rough amounts are fine: 10만원쯤 → 100000), or null. For a drive: the allowance of that leg if given. currency: 3-letter code, or \"\"",
  "- from, to: for a drive, the place names exactly as written (join a name wrapped onto two or three lines); fromEn, toEn: the same in English. \"\" otherwise",
  "- km: for a drive, the distance number written in the notes, or null. Never estimate",
  "- abroad: true if it belongs to an overseas business trip (including driving to/from an airport for one)",
  "- relative: true if the date comes only from a word like today/yesterday/오늘/어제 or a weekday. Resolve such words from the date in the file name if there is one, else from the file date",
  "- quote: the source line of this event copied exactly from the input (max 200 chars)",
];

export const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
export const day = (v: unknown) => {
  const s = str(v, 10);
  return /^20\d{2}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : "";
};

export function cleanItems(list: unknown) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 100)
    .map((r: any) => {
      const date = day(r?.date);
      const end = day(r?.end);
      const k = ["meal", "drive", "trip"].includes(r?.kind) ? r.kind : "other";
      return {
        kind: k,
        date,
        end: end && end > date ? end : date,
        time: /^\d{1,2}:\d{2}$/.test(str(r?.time, 5)) ? str(r.time, 5) : "",
        who: str(r?.who, 80),
        place: str(r?.place, 80),
        text: str(r?.text, 100),
        amount: num(r?.amount),
        currency: /^[A-Z]{3}$/.test(str(r?.currency, 3)) ? str(r.currency, 3) : "",
        from: str(r?.from, 80),
        to: str(r?.to, 80),
        fromEn: str(r?.fromEn, 80),
        toEn: str(r?.toEn, 80),
        km: num(r?.km),
        abroad: r?.abroad === true,
        relative: r?.relative === true,
        quote: str(r?.quote, 240),
      };
    })
    .filter((r: any) => r.date && r.text && (r.kind !== "drive" || (r.from && r.to)));
}
