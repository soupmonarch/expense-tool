// 브라우저 전용: 사용자가 넣은 아무 자료(PDF·엑셀·워드·글·사진·녹음)에서 글을 꺼내
// 조금씩 나눠 /api/records(AI)로 보내고, 찾은 일들을 모은다. 파일 자체는 서버에 올리지 않는다.
import type { RecItem } from "./records";
import { shrinkImage } from "./mapCapture";
import { isAudio, transcribe } from "./audioRead";

const CHUNK = 1600; // 한 번에 보내는 글자 수
const MAX_CHARS = 60_000;
const MAX_IMAGES = 10;

interface Source {
  text: string;
  images: string[]; // 글자가 없는 쪽(스캔)이나 사진
  cut: boolean; // 너무 길어서 뒤를 뺐는지
}

const ext = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || "";

// 한국 엑셀이 만든 CSV 는 UTF-8 이 아닐 때가 많다
function decode(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("euc-kr").decode(buf);
  }
}

// 화면에서 차지하는 칸 수 (한글·한자는 두 칸)
const columns = (s: string) => s.replace(/[^\x00-\xff]/g, "xx").length;

// PDF 한 쪽의 글을 눈에 보이는 줄 그대로 모은다 (표의 한 줄이 한 줄이 되게)
async function pageLines(page: any): Promise<string> {
  const { items } = await page.getTextContent();
  const rows: { y: number; cells: { x: number; end: number; h: number; s: string }[] }[] = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const [x, y] = [it.transform[4], it.transform[5]];
    const cell = { x, end: x + (it.width || 0), h: it.height || 10, s: it.str.trim() };
    const row = rows.find((r) => Math.abs(r.y - y) < 4);
    if (row) row.cells.push(cell);
    else rows.push({ y, cells: [cell] });
  }
  const left = Math.min(...rows.flatMap((r) => r.cells.map((c) => c.x)));
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      let line = "";
      let end = left;
      for (const c of r.cells.sort((a, b) => a.x - b.x)) {
        const gap = c.x - end;
        // 한글은 한 글자씩 따로 저장된 PDF가 많다. 실제로 떨어져 있을 때만 띄어 쓰고,
        // 많이 떨어졌으면(표의 다른 칸) 칸 위치가 맞게 빈칸을 넣는다. 두 줄로 나뉜 칸이 어느 칸인지 알 수 있다.
        if (gap > c.h) line += " ".repeat(Math.max(line ? 2 : 0, Math.round((c.x - left) / 5) - columns(line)));
        else if (line && gap > c.h * 0.15) line += " ";
        line += c.s;
        end = c.end;
      }
      return line;
    })
    .join("\n");
}

async function openPdf(file: File): Promise<any> {
  const { getDocumentProxy } = await import("unpdf");
  return getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
}

async function pageImage(page: any, width: number): Promise<string> {
  const { renderPageToCanvas } = await import("./ocrReceipts");
  const canvas = await renderPageToCanvas(page, width / page.getViewport({ scale: 1 }).width);
  return canvas.toDataURL("image/jpeg", 0.85);
}

async function readFile(file: File): Promise<Source> {
  const kind = ext(file.name);
  const out: Source = { text: "", images: [], cut: false };
  if (kind === "pdf") {
    const doc = await openPdf(file);
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const text = await pageLines(page);
        if (text.replace(/\s/g, "").length >= 40) out.text += `${text}\n`;
        else if (out.images.length < MAX_IMAGES) out.images.push(await pageImage(page, 1400));
        else out.cut = true;
        page.cleanup?.();
        if (out.text.length > MAX_CHARS) break;
      }
    } finally {
      doc.destroy?.();
    }
  } else if (file.type.startsWith("image/") || /^(png|jpe?g|webp|gif|bmp)$/.test(kind)) {
    out.images.push(await shrinkImage(file));
  } else if (/^(xlsx?|xlsm|csv)$/.test(kind)) {
    const XLSX = await import("xlsx");
    const buf = await file.arrayBuffer();
    const wb = kind === "csv" ? XLSX.read(decode(buf), { type: "string" }) : XLSX.read(buf);
    for (const n of wb.SheetNames) {
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: " | ", blankrows: false });
      const body = csv.replace(/( \| )+$/gm, "").trim();
      if (body) out.text += `[${n}]\n${body}\n`;
    }
  } else if (kind === "docx") {
    const { default: JSZip } = await import("jszip");
    const xml = await (await JSZip.loadAsync(await file.arrayBuffer())).file("word/document.xml")?.async("string");
    const doc = new DOMParser().parseFromString(
      (xml || "").replace(/<\/w:p>\s*<\/w:tc>/g, " | </w:p></w:tc>").replace(/<\/w:p>(?!<\/w:tc>)/g, "\n</w:p>").replace(/<\/w:tr>/g, "\n</w:tr>"),
      "application/xml",
    );
    out.text = doc.documentElement.textContent || "";
  } else if (/^(txt|md|log|json|ics|eml|html?|tsv|rtf)$/.test(kind) || file.type.startsWith("text/")) {
    const raw = decode(await file.arrayBuffer());
    out.text = /^html?$/.test(kind)
      ? new DOMParser().parseFromString(raw.replace(/<(br|\/p|\/tr|\/div|\/li)[^>]*>/gi, "$&\n"), "text/html").body.textContent || ""
      : raw;
  } else {
    throw new Error("이 종류의 파일은 아직 못 읽어요. 내용을 복사해서 글로 붙여 넣어 주세요.");
  }
  return out;
}

const DATE_LINE = /(20\d{2}\s*[.\-/년]|\d{1,2}\s*월|\d{1,2}[.\-/]\d{1,2}|january|february|march|april|may|june|july|august|september|october|november|december)/i;

// 줄 단위로 나눈다. 앞부분에 나온 제목과 마지막 날짜 줄을 함께 보내 "그날"이 언제인지 알게 한다.
export function splitText(text: string): { body: string; context: string; after?: string }[] {
  const lines = text
    .split(/\r?\n/)
    .flatMap((l) => l.trimEnd().match(new RegExp(`.{1,${CHUNK}}`, "g")) || []);
  const out: { body: string; context: string; after?: string }[] = [];
  const head = lines.slice(0, 40).join("\n").slice(0, 1200);
  let body: string[] = [];
  let size = 0;
  let context = "";
  let lastDate = "";
  let seen = "";
  const flush = () => {
    if (body.length === 0) return;
    out.push({ body: body.join("\n"), context });
    context = [head, lastDate && `…\n${lastDate}`, `…\n${body.slice(-2).join("\n")}`].filter(Boolean).join("\n");
    body = [];
    size = 0;
  };
  for (const l of lines) {
    if (size + l.length > CHUNK) {
      lastDate = seen;
      flush();
    }
    if (DATE_LINE.test(l) && l.length < 60) seen = l;
    body.push(l);
    size += l.length + 1;
  }
  flush();
  // 표의 한 칸이 두 줄로 나뉘면 뒷부분이 다음 조각에 있을 수 있다
  out.forEach((p, i) => (p.after = out[i + 1]?.body.split("\n").slice(0, 2).join("\n")));
  return out;
}

export interface ReadResult {
  items: RecItem[];
  approval: boolean;
  kind: "record" | "receipt" | "card";
  cut: boolean;
  failed: number; // 읽지 못한 조각 수
  transcript?: string;
}

const squash = (s: string) => s.replace(/[\s|]/g, "");

export async function readRecord(
  input: File | string,
  range: { from: string; to: string },
  onProgress: (s: string) => void,
): Promise<ReadResult> {
  const voice = typeof input !== "string" && isAudio(input);
  const src: Source =
    typeof input === "string"
      ? { text: input, images: [], cut: false }
      : voice
        ? { text: await transcribe(input, onProgress), images: [], cut: false }
        : await readFile(input);
  // "오늘 저녁" 같은 말의 날짜를 알 수 있게 파일 이름과 날짜를 함께 알린다
  const source =
    typeof input === "string"
      ? ""
      : `${input.name} (file date ${new Date(input.lastModified).toLocaleDateString("sv-SE")}${voice ? ", voice recording transcript" : ""})`;
  const nameHasDate = typeof input !== "string" && /(20)?\d{2}[-_. ]?(0[1-9]|1[0-2])[-_. ]?([0-2]\d|3[01])/.test(input.name);
  const cut = src.cut || src.text.length > MAX_CHARS;
  const text = src.text.slice(0, MAX_CHARS);
  const parts: { text?: string; context?: string; after?: string; image?: string }[] = [
    ...splitText(text).map((p) => ({ text: p.body, context: p.context, after: p.after })),
    ...src.images.map((image) => ({ image })),
  ];
  if (parts.length === 0) throw new Error(voice ? "녹음에서 말소리를 찾지 못했어요." : "글자를 찾지 못했어요.");

  const all = squash(text);
  const results: (any | null)[] = Array(parts.length).fill(null);
  let next = 0;
  let done = 0;
  let lastError = "";
  onProgress(`읽는 중… 0/${parts.length}`);
  const work = async () => {
    while (next < parts.length) {
      const k = next++;
      for (let tries = 0; tries < 2 && !results[k]; tries++) {
        try {
          const res = await fetch("/api/records", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...parts[k], ...range, source }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) results[k] = data;
          else {
            lastError = data.error || `실패 (${res.status})`;
            if (res.status === 503) break; // AI 키가 없으면 다시 해도 같다
          }
        } catch {
          lastError = "인터넷 연결을 확인해 주세요.";
        }
      }
      onProgress(`읽는 중… ${++done}/${parts.length}`);
    }
  };
  await Promise.all([work(), work(), work(), work()]);

  const ok = results.filter(Boolean);
  if (ok.length === 0) throw new Error(lastError || "AI 가 읽지 못했어요.");
  const items: RecItem[] = [];
  results.forEach((r, k) => {
    for (const { relative, ...it } of (r?.items || []) as (Omit<RecItem, "id" | "unsure"> & { relative?: boolean })[]) {
      // AI 가 지어낸 줄이 아닌지 원문에서 확인한다 (사진은 확인할 글이 없다)
      const q = squash(it.quote);
      const nums = [it.km, it.kind === "drive" ? it.amount : null].filter((n): n is number => n !== null);
      const plain = q.replace(/,/g, "");
      // 파일 날짜는 복사한 날일 수 있어 '오늘·어제'로만 안 날짜는 자동으로 쓰지 않는다
      const guessed = !!relative && !nameHasDate;
      const unsure = guessed || (!parts[k].image && (!q || !all.includes(q) || nums.some((n) => !plain.includes(String(n)))));
      items.push({ ...it, id: Math.random().toString(36).slice(2, 10), unsure });
    }
  });
  const kinds = ok.map((r) => r.kind);
  return {
    items,
    approval: ok.some((r) => r.approval),
    kind: items.length > 0 || kinds.includes("record") ? "record" : kinds.includes("receipt") ? "receipt" : "card",
    cut,
    failed: results.length - ok.length,
    transcript: voice ? text : undefined,
  };
}

// 승인 메일 PDF·사진을 엑셀에 넣을 그림으로 (최대 4쪽)
export async function evidenceImages(file: File): Promise<string[]> {
  if (ext(file.name) !== "pdf") return file.type.startsWith("image/") ? [await shrinkImage(file)] : [];
  const doc = await openPdf(file);
  try {
    const out: string[] = [];
    for (let i = 1; i <= Math.min(4, doc.numPages); i++) out.push(await pageImage(await doc.getPage(i), 1200));
    return out;
  } finally {
    doc.destroy?.();
  }
}
