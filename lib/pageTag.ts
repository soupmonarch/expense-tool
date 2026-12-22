// 영수증 PDF 페이지 맨 위에 "엑셀 몇 번째 줄의 증빙인지"를 찍는다 (검토자가 엑셀과 바로 대조하도록).
//   Travel 3   Excel row 7                                Page 2 of 7
// 회사에서 부르는 대분류 이름은 Other / Travel 이다 (Expense.xlsx 쪽이 Other).
// 기본 글꼴(Helvetica)은 한글을 못 그리므로 영어로만 쓴다.
import { degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";

// 엑셀 양식은 5행부터 데이터가 시작한다 (lib/fillTemplate 의 FIRST_DATA_ROW 와 같은 값)
export const FIRST_EXCEL_ROW = 5;
export const TAG_HEIGHT = 26; // A4 폭 기준 높이(pt)
const A4_W = 595.28;

export type TagGroup = "Other" | "Travel";
// 영수증 맨 위에 찍을 것: 없음 / 엑셀 줄 번호 / 결제 날짜·금액 (엑셀 줄을 지워도 어긋나지 않는다)
export type StampMode = "none" | "row" | "date";

export interface PageTag {
  group: TagGroup;
  nos: number[]; // 엑셀 데이터 순번(1부터). 한 서류가 두 줄의 증빙이면 둘 다 (통신비 + 로밍)
  part: number; // 이 줄의 서류 중 몇 번째 페이지인지
  total: number; // 이 줄의 서류가 모두 몇 페이지인지
  label?: string; // 날짜·금액 도장에 쓸 글 "2026.10.06 · 127,000 KRW" (영어·숫자만)
}

export const excelRowOf = (no: number) => FIRST_EXCEL_ROW + no - 1;

// 보이는 방향의 왼쪽 위를 (x, y) 로 하고 u(오른쪽)·v(아래) 방향으로 그린다.
function drawBand(
  page: PDFPage,
  bold: PDFFont,
  font: PDFFont,
  tag: PageTag,
  at: (u: number, v: number) => { x: number; y: number },
  angle: number,
  width: number,
  mode: StampMode,
) {
  const k = width / A4_W; // 사진처럼 큰 페이지에서도 같은 비율로 보이게
  const ink = rgb(0.75, 0.1, 0.1);
  const gray = rgb(0.35, 0.35, 0.35);
  const put = (text: string, u: number, size: number, f: PDFFont, color = ink) =>
    page.drawText(text, { ...at(u, 18 * k), size: size * k, font: f, color, rotate: degrees(angle) });
  if (mode === "date") {
    put(tag.label || tag.group, 24 * k, 13, bold);
  } else {
    const no = `${tag.group} ${tag.nos.join(", ")}`;
    put(no, 24 * k, 14, bold);
    const rows = tag.nos.map(excelRowOf).join(", ");
    put(
      `Excel row ${rows}`,
      24 * k + bold.widthOfTextAtSize(no, 14 * k) + 12 * k,
      10,
      font,
      gray,
    );
  }
  if (tag.total > 1) {
    const t = `Page ${tag.part} of ${tag.total}`;
    put(t, width - 24 * k - bold.widthOfTextAtSize(t, 11 * k), 11, bold);
  }
  page.drawLine({
    start: at(24 * k, 24 * k),
    end: at(width - 24 * k, 24 * k),
    thickness: 0.6 * k,
    color: rgb(0.8, 0.8, 0.8),
  });
}

// 위쪽에 자리를 비워 둔 새 페이지(A4)에 찍는다.
export function drawTag(page: PDFPage, bold: PDFFont, font: PDFFont, tag: PageTag, mode: StampMode = "row") {
  const { width, height } = page.getSize();
  drawBand(page, bold, font, tag, (u, v) => ({ x: u, y: height - v }), 0, width, mode);
}

// 원본을 그대로 복사한 페이지: 내용을 가리지 않게 보이는 방향의 위쪽으로 종이를 늘려 찍는다.
export function extendAndTag(page: PDFPage, bold: PDFFont, font: PDFFont, tag: PageTag, mode: StampMode = "row") {
  const b = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const width = rot % 180 === 0 ? b.width : b.height;
  const h = (TAG_HEIGHT * width) / A4_W;
  let { x, y, width: w, height: hh } = b;
  if (rot === 90) (x -= h), (w += h);
  else if (rot === 180) (y -= h), (hh += h);
  else if (rot === 270) w += h;
  else hh += h;
  page.setMediaBox(x, y, w, hh);
  page.setCropBox(x, y, w, hh);
  page.setBleedBox(x, y, w, hh);
  page.setTrimBox(x, y, w, hh);
  page.setArtBox(x, y, w, hh);
  const at = (u: number, v: number) =>
    rot === 90
      ? { x: x + v, y: y + u }
      : rot === 180
        ? { x: x + w - u, y: y + v }
        : rot === 270
          ? { x: x + w - v, y: y + hh - u }
          : { x: x + u, y: y + hh - v };
  drawBand(page, bold, font, tag, at, rot, width, mode);
}
