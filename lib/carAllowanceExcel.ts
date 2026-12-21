// Car_Allowance.xlsx 만들기 (브라우저에서 실행: 지도·메일 그림이 많아 서버로 올리지 않는다).
// 회사 예시 양식과 같은 모양: 시트 1 'car allowance'(표), 시트 2 'Travel allowance'(증빙).
import type ExcelJS from "exceljs";
import { COMPANY, OPINET_PAGE, TIER_START, legKm, rateOf, sortTrips, tripAmount, tripKm, type CarTrip, type Leg } from "./carAllowance";

const FONT = "맑은 고딕";
const ORANGE = "FFFFCC99";
const YELLOW = "FFFFFFCC";
const WON = '"₩"#,##0';
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const THIN = { style: "thin" } as const;
const BOX: Partial<ExcelJS.Borders> = { top: THIN, left: THIN, bottom: THIN, right: THIN };

// "2026-06-05" → 엑셀 날짜 (시간대에 밀리지 않게 UTC 로)
const xlDate = (d: string) => new Date(`${d}T00:00:00Z`);

export function legLabel(i: number, from: string, to: string, leg: Leg): string {
  const m = leg.meters || 0;
  const map = leg.routes?.[leg.pick ?? 0]?.meters;
  // 승인받은 자료의 거리를 쓰면 지도 그림의 거리와 다를 수 있으므로 함께 적는다
  const dist =
    m < 1000
      ? `${m}m - not counted`
      : leg.docMeters === m && map !== undefined && Math.floor(map / 1000) !== legKm(leg)
        ? `${legKm(leg)}km as approved, map ${Math.floor(map / 1000)}km`
        : `${legKm(leg)}km`;
  return `${i + 1}. ${from} -> ${to} (${dist})`;
}

const imageSize = (src: string) =>
  new Promise<{ w: number; h: number }>((res, rej) => {
    const im = new Image();
    im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => rej(new Error("그림을 읽지 못했어요."));
    im.src = src;
  });

export async function buildCarAllowance(input: CarTrip[], name: { first: string; last: string }): Promise<ArrayBuffer> {
  const mod: any = await import("exceljs");
  const Excel: typeof ExcelJS = mod.default ?? mod;
  const trips = sortTrips(input);
  const wb = new Excel.Workbook();
  table(wb, trips, name);
  await evidence(wb, trips);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

function table(wb: ExcelJS.Workbook, trips: CarTrip[], name: { first: string; last: string }) {
  const ws = wb.addWorksheet("car allowance", {
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  [3, 11.7, 12.2, 24, 34, 56.4, 12.6, 24, 12, 13].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const put = (a: string, v: ExcelJS.CellValue, o: { size?: number; bold?: boolean; bg?: string; box?: boolean; h?: "left" | "center" | "right"; fmt?: string } = {}) => {
    const c = ws.getCell(a);
    c.value = v;
    c.font = { name: FONT, size: o.size ?? 8, bold: o.bold };
    c.alignment = { horizontal: o.h ?? "left", vertical: "middle", wrapText: true };
    if (o.bg) c.fill = fill(o.bg);
    if (o.box) c.border = BOX;
    if (o.fmt) c.numFmt = o.fmt;
  };
  ws.mergeCells("B1:H1");
  put("B1", "Car Allowance", { size: 20, bold: true, h: "center" });
  ws.getRow(1).height = 28.5;
  put("B4", "name, first name", { bold: true });
  put("B5", name.first, { size: 10, bg: ORANGE });
  put("C5", name.last, { size: 10, bg: ORANGE });
  put("B6", "company", { bold: true });
  ws.mergeCells("B7:D7");
  put("B7", COMPANY, { size: 10, bg: ORANGE });

  const heads = ["start time", "end time", "purpose", "Departure place", "Arriving place", "Kilometer", "remark", "KRW / km", "Amount"];
  heads.forEach((h, i) => put(`${"BCDEFGHIJ"[i]}10`, h, { bold: true, bg: YELLOW, box: true, h: "center" }));

  const FIRST = 11;
  const last = FIRST + Math.max(trips.length, 12) - 1; // 예시처럼 최소 12줄
  for (let r = FIRST; r <= last; r++) {
    const t = trips[r - FIRST];
    const cell = (col: string, v: ExcelJS.CellValue, h: "left" | "center" = "center", fmt?: string) =>
      put(`${col}${r}`, v, { bold: true, bg: ORANGE, box: true, h, fmt });
    cell("B", t ? xlDate(t.start) : null, "center", "yyyy-mm-dd");
    cell("C", t ? xlDate(t.end) : null, "center", "yyyy-mm-dd");
    cell("D", t?.purpose ?? null, "left");
    cell("E", t?.route ?? null, "left");
    cell("F", t?.visits ?? null, "left");
    cell("G", t ? tripKm(t) : null);
    cell("H", t?.price ? `Gasoline ${t.price.toLocaleString("en-US")} KRW/L` : null, "left");
    cell("I", t ? rateOf(t.start, t.price) : null);
    cell("J", t ? { formula: `G${r}*I${r}`, result: tripAmount(t) } : null, "center", "#,##0");
    if (t) ws.getRow(r).height = 30;
  }
  const km = trips.reduce((s, t) => s + tripKm(t), 0);
  const total = trips.reduce((s, t) => s + tripAmount(t), 0);
  const s = last + 3;
  const sums: [string, ExcelJS.CellValue, string][] = [
    ["total Kilometer", { formula: `SUM(G${FIRST}:G${last})`, result: km }, "#,##0"],
    ["total expenses", { formula: `SUM(J${FIRST}:J${last})`, result: total }, WON],
    ["./. Advance", null, WON],
    ["payment", { formula: `G${s + 1}-G${s + 2}`, result: total }, WON],
  ];
  sums.forEach(([label, v, fmt], i) => {
    put(`F${s + i}`, label, { size: 10, bold: true, bg: YELLOW, box: true });
    put(`G${s + i}`, v, { size: 9, bg: ORANGE, box: true, h: "right", fmt });
  });
}

// 증빙: 출장마다 승인 메일 → 구간별 지도 → 유가
async function evidence(wb: ExcelJS.Workbook, trips: CarTrip[]) {
  const ws = wb.addWorksheet("Travel allowance");
  const ROW_PX = 20; // 기본 행 높이 15pt
  for (let c = 1; c <= 40; c++) ws.getColumn(c).width = 8.43;
  let row = 1;
  const text = (col: number, v: string, o: { bold?: boolean; size?: number; gray?: boolean } = {}) => {
    const c = ws.getCell(row, col);
    c.value = v;
    c.font = { name: FONT, size: o.size ?? 10, bold: o.bold, ...(o.gray ? { color: { argb: "FF777777" } } : {}) };
  };
  // 그림 여러 장을 가로로 per 장씩 놓는다. 각 그림 위에 제목, 아래에 출처.
  async function images(list: { src?: string; title: string; note?: string }[], per = 3) {
    const STEP = per === 2 ? 11 : 7; // 그림 한 장이 차지하는 열 수 (한 열 64px)
    const IMG_W = STEP * 64 - 18;
    for (let i = 0; i < list.length; i += per) {
      const group = list.slice(i, i + per);
      let h = 0;
      const sizes = await Promise.all(group.map((g) => (g.src ? imageSize(g.src) : null)));
      group.forEach((g, k) => text(1 + k * STEP, g.title, { bold: true }));
      row++;
      group.forEach((g, k) => {
        const size = sizes[k];
        if (!g.src || !size) return;
        const scale = Math.min(IMG_W / size.w, 640 / size.h);
        const id = wb.addImage({ base64: g.src, extension: /^data:image\/png/.test(g.src) ? "png" : "jpeg" });
        ws.addImage(id, {
          tl: { col: k * STEP, row: row - 1 } as any,
          ext: { width: size.w * scale, height: size.h * scale },
          editAs: "oneCell",
        });
        h = Math.max(h, size.h * scale);
      });
      row += Math.ceil(h / ROW_PX);
      if (group.some((g) => g.note)) {
        group.forEach((g, k) => g.note && text(1 + k * STEP, g.note, { size: 9, gray: true }));
        row++;
      }
      row++;
    }
  }

  const shownMails = new Map<string, number>(); // 같은 승인 자료는 처음 한 번만 넣는다
  for (const [n, t] of trips.entries()) {
    const kms = t.legs.map(legKm).filter((x) => x > 0);
    text(1, `[${n + 1}] ${t.start}${t.end !== t.start ? ` ~ ${t.end}` : ""}  ${t.purpose}`, { bold: true, size: 12 });
    row++;
    text(1, `${kms.join(" + ")} = ${tripKm(t)} km`, { bold: true });
    row += 2;
    const mailKey = t.mails.join("|");
    const same = shownMails.get(mailKey);
    if (t.mails.length && same !== undefined) {
      text(1, `Approval: see [${same}] above`, { bold: true });
      row += 2;
    } else if (t.mails.length) {
      shownMails.set(mailKey, n + 1);
      await images(t.mails.map((src, i) => ({ src, title: i === 0 ? "Approval" : "" })));
    }
    await images(
      t.legs.map((l, i) => ({
        src: l.image,
        title: legLabel(i, t.places[i].name, t.places[i + 1].name, l),
        note: l.image && l.fromApi ? "출처: 카카오맵 오픈 API" : undefined,
      })),
      2, // 경로 목록의 글자가 읽히도록 크게
    );
    if (t.price) {
      text(1, `Gasoline price (national average, ${t.start}): ${t.price.toLocaleString("en-US")} KRW/L`, { bold: true });
      row++;
      const rate = rateOf(t.start, t.price);
      text(1, t.start < TIER_START ? `Rate: ${rate} KRW/km (flat rate before ${TIER_START})` : `Rate: ${rate} KRW/km (<1,500: 330 / 1,500-1,800: 400 / >=1,800: 450)`);
      row++;
      const c = ws.getCell(row, 1);
      c.value = { text: "Source: Opinet (Korea National Oil Corporation)", hyperlink: OPINET_PAGE };
      c.font = { name: FONT, size: 9, underline: true, color: { argb: "FF2D6CDF" } };
      row += 2;
    }
    if (t.fuelShots.length) await images(t.fuelShots.map((src) => ({ src, title: "Opinet" })));
    row += 2;
  }
  ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
}
