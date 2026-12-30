"use client";

import { T } from "@/lib/theme";
import { version as APP_VERSION } from "../package.json";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import {
  ALL_CATEGORIES,
  EXPENSE_CATEGORIES,
  TRAVEL_CATEGORIES,
  UNCLASSIFIED,
  groupOf,
  type Category,
} from "@/lib/categories";
import {
  appendExtraReceipts,
  attachReceiptsToZip,
  extractPagesAsFile,
  isImageFile,
  mergeReceiptFiles,
  parseReceiptsRemote,
  readJsonSafe,
  receiptStats,
  stampLabel,
} from "@/lib/receiptsClient";
import type { ParsedReceipts } from "@/lib/parseReceipts";
import { extraRows, PHONE_CATEGORY, TOLL_CATEGORY } from "@/lib/extraDocs";
import { docIdOf } from "@/lib/groupDocs";
import { matchReceipts, receiptAmount, type Half, type RowMeta } from "@/lib/buildReceiptPdf";
import { normalizeMerchant } from "@/lib/normalize";
import {
  forgetDesc,
  loadDescMemory,
  rememberDesc,
  rememberedFor,
  saveDescMemory,
  withRowDate,
  type DescMemory,
} from "@/lib/descMemory";
import CategoryPicker from "@/components/CategoryPicker";
import InfoTip from "@/components/InfoTip";
import CalendarConnect, { CAL_LABEL, CalLogo, type CalProvider } from "@/components/CalendarConnect";
import TravelAllowanceDialog from "@/components/TravelAllowanceDialog";
import CarAllowanceDialog, { type EnglishName } from "@/components/CarAllowanceDialog";
import { fuelRow, missingOf, type CarTrip } from "@/lib/carAllowance";
import { loadCarDraft, saveCarDraft } from "@/lib/carDraft";
import type { StampMode } from "@/lib/pageTag";
import ChatPanel, { Yanggwang, ChatInput, type ChatChange, type ChatMsg, type ChatRevert, type ImportOffer } from "@/components/ChatPanel";
import { CATEGORY_KO } from "@/lib/categoryLabels";
import CheckDialog, { type AiIssue } from "@/components/CheckDialog";
import { ruleIssues, type CheckRow } from "@/lib/precheck";
import RecordImportDialog, { type ImportRow } from "@/components/RecordImportDialog";
import { recAutoMatches, recCandidates, sameWho, type PayInfo, type RecFile, type RecItem } from "@/lib/records";
import { alreadyAdded, groupAmount, groupDrives, resolveTrips, toCarTrip, uniqueDrives } from "@/lib/carImport";
import { allowanceRow, daysLabel, overseasRows, tripDays, type Trip } from "@/lib/travelAllowance";
import Logo from "@/components/Logo";
import { getDeviceId } from "@/lib/clientId";
import {
  calendarDescription,
  counterpartOf,
  defaultDescription,
  descDate,
  descriptionVariants,
  isEnglish,
  isOnlineLocation,
  recordDescription,
  shopName,
} from "@/lib/description";
import type { CalEvent } from "@/lib/ical";

interface Row {
  id: number;
  date: string;
  time: string;
  merchant: string;
  amount: number;
  currency: string;
  approval: string;
  merchantCategory: string;
  isForeign: boolean;
  group: string;
  category: string;
  source: string;
  confidence: number | null;
  cancelAmount: number | null;
  needsReview: boolean;
  needsManual: boolean;
  noLearn: boolean;
  suspectGateway: boolean;
  summary?: string; // AI 가 영수증에서 읽은 '무엇을 샀는지' (Description 첫 후보)
  // AI가 높은 확신도로 자동 분류해 팝업 없이 지나갔을 항목. 검토 팝업의
  // 'AI 자동 분류 확인' 칸에 보여 주고, 확인되면 false 로 바꾼다(클라이언트 전용).
  aiCheck?: boolean;
}

interface CancelQuestion {
  id: number;
  kind: "heuristic" | "orphan";
  merchant: string;
  cancelAmount: number;
  cancelDate?: string;
  cancelTime?: string;
  paymentId?: number;
  paymentAmount?: number;
  paymentDate?: string;
}

interface Stats {
  total: number;
  expense: number;
  travel: number;
  needsReview: number;
  autoVoided: number;
  voidedAmount: number;
  cancelQuestions: number;
  duplicatesRemoved?: number;
  filesProcessed?: number;
  rawCount?: number;
  mode?: string;
}

interface AiDiagnostic {
  status: "ok" | "disabled_no_key" | "empty_result" | "error";
  model?: string;
  attempted: number;
  classified: number;
  message?: string;
}

// heuristic: "full"(전액취소 제외) | "separate"(별개 건 유지)
// orphan:    "exclude"(제외) | "include"(음수로 포함)
type CancelChoice = "full" | "separate" | "exclude" | "include";

interface Payload {
  date: string;
  merchant: string;
  amount: number;
  currency: string;
  category: string;
  approval: string;
  cancel?: { amount: number };
  id?: number; // 원본 행 id (최종 검토에서 분류 수정용, 고아 환불 행은 없음)
  source?: string; // 분류 방식 (사용 통계용)
  description?: string; // 엑셀 Description (영어). 비어 있으면 서버가 기본 문장을 쓴다.
}

// 엑셀 맨 아래에 붙는 통신비·하이패스 1행.
//   auto: 올린 영수증에서 AI 가 찾아 넣은 것 (통신비 8만원 한도·로밍 분리, 하이패스 합계)
//   아니면 검토 화면에서 직접 추가한 개인카드 통신비
interface PhoneItem {
  key: string;
  file: File | null; // 붙일 영수증 (로밍 행은 명세서가 통신비 행에 이미 붙어 없음)
  date: string; // input[type=date] 값 "2026-09-30"
  merchant: string;
  amount: string;
  currency: string;
  category: string;
  auto?: boolean;
  note?: string;
  description?: string; // 자동 행의 엑셀 Description
}

// 캘린더 일정 구분용 키
const calKey = (e: CalEvent) => `${e.start}|${e.title}`;
// 불러온 일정 + 어느 캘린더에서 왔는지 (같은 일정이 두 곳에 있으면 하나로 합친다)
type MyEvent = CalEvent & { from: CalProvider[] };
function mergeCalendars(loaded: Partial<Record<CalProvider, { events: CalEvent[] }>>): MyEvent[] | null {
  const kinds = (Object.keys(CAL_LABEL) as CalProvider[]).filter((c) => loaded[c]);
  if (kinds.length === 0) return null;
  const byKey = new Map<string, MyEvent>();
  for (const c of kinds)
    for (const e of loaded[c]!.events) {
      const same = byKey.get(calKey(e));
      if (!same) byKey.set(calKey(e), { ...e, from: [c] });
      else if (!same.from.includes(c)) {
        same.from.push(c);
        same.location ||= e.location;
      }
    }
  return [...byKey.values()].sort((a, b) => a.start.localeCompare(b.start));
}
// "16:05" → 965 (분)
function toMinutes(t: string): number | null {
  const m = String(t || "").match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const VALID_CATEGORIES = new Set<string>(ALL_CATEGORIES);

// /api/generate 와 같은 규칙: 유효한 Travel 분류만 Travel 파일, 나머지(미분류 포함)는 Expense.
function isTravelCategory(category: string): boolean {
  return (
    VALID_CATEGORIES.has(category) &&
    groupOf(category as Category) === "travel"
  );
}

// 버그·오류 제보 연락처 (메인 화면 하단에 표시)
const BUG_REPORT_NAME = "Hyeongju Han";
const BUG_REPORT_WECHAT = "wxid_04j0cuchr1j122";

function fmt(n: number): string {
  return (n || 0).toLocaleString("ko-KR");
}

// '따로 넣기'를 누른 묶음은 풀어서(각 서류가 따로) 짝짓는다
function applySplit(parsed: ParsedReceipts, split: string[]): ParsedReceipts {
  if (split.length === 0) return parsed;
  const set = new Set(split);
  return {
    ...parsed,
    receipts: parsed.receipts.map((r) => (r.partOf && set.has(r.partOf) ? { ...r, partOf: undefined } : r)),
  };
}

// 금액 + 단위: 원화는 "9,300원", 현지 통화로 넣은 영수증은 "9,300 CNY"
function money(n: number, currency?: string): string {
  return !currency || currency === "KRW" ? `${fmt(n)}원` : `${fmt(n)} ${currency}`;
}

// 결제일("2026.08.03", "2026-08-03 12:00" 등)에서 결제월 "2026.08" 을 뽑는다. 못 읽으면 "".
function monthOf(date?: string): string {
  const m = String(date || "").match(/(20\d{2})[.\-/년\s]*(\d{1,2})/);
  return m ? `${m[1]}.${m[2].padStart(2, "0")}` : "";
}

// "2026.08" → "8월" (여러 해가 섞이면 "2025년 12월")
function monthLabel(m: string, withYear: boolean): string {
  const [y, mo] = m.split(".");
  return withYear ? `${y}년 ${Number(mo)}월` : `${Number(mo)}월`;
}

export default function Home() {
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [receiptFiles, setReceiptFiles] = useState<File[]>([]);
  // 작업 방식은 올린 파일로 정한다: 엑셀+PDF → both, PDF만 → pdf, 엑셀만 → excel.
  // '이어하기'로 불러온 작업은 저장된 방식을 그대로 쓴다(새 파일을 올리면 풀림).
  const [restoredMode, setRestoredMode] = useState<"excel" | "pdf" | "both" | null>(null);
  const baseMode: "excel" | "pdf" | "both" =
    restoredMode ??
    (files.length > 0 && receiptFiles.length > 0
      ? "both"
      : receiptFiles.length > 0
        ? "pdf"
        : "excel");
  // 엑셀+PDF를 함께 올렸을 때 건수가 더 많은 쪽으로 행을 만든다. 영수증 쪽이 많으면
  // 이후 과정(검토·다운로드)은 'PDF만' 방식과 똑같이 동작한다.
  const [sourceInfo, setSourceInfo] = useState<{
    source: "excel" | "pdf";
    counts: { excel: number; pdf: number };
    otherOnly: { date: string; merchant: string; amount: number }[];
  } | null>(null);
  const mode: "excel" | "pdf" | "both" =
    baseMode === "both" && sourceInfo?.source === "pdf" ? "pdf" : baseMode;
  // 오른쪽 위 메뉴(☰) 열림
  const [menuOpen, setMenuOpen] = useState(false);
  // 영수증 읽는 방법: 기본은 AI, "더보기"에서 OCR 로 바꿀 수 있다. 브라우저에 기억한다.
  // (예전 'AI 토글' 저장값과 섞이지 않도록 새 키를 쓴다 → 모두 AI 기본으로 시작)
  const [aiReceipt, setAiReceipt] = useState(true);
  // 서버의 AI 모델 이름·사용 가능 여부 (키가 없으면 자동으로 OCR)
  const [aiInfo, setAiInfo] = useState<{ model: string; available: boolean } | null>(null);
  // 같은 결제로 묶인 서류 중 사용자가 '따로 넣기'를 누른 대표 서류 id
  const [splitDocs, setSplitDocs] = useState<string[]>([]);
  // 실험실: 통신비 추가 (검토 화면 맨 아래 '통신비 추가' 칸)
  const [phoneItems, setPhoneItems] = useState<PhoneItem[]>([]);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  // Description(엑셀 O열): 직접 고친 문장(descEdits)과 캘린더에서 고른 일정(calPick), 행 id 기준
  const [descEdits, setDescEdits] = useState<Record<number, string>>({});
  const [calPick, setCalPick] = useState<Record<number, string>>({});
  const [descOpen, setDescOpen] = useState<number | null>(null);
  const [descVariant, setDescVariant] = useState<Record<number, number>>({}); // ↻ 를 누른 횟수
  const [descBusy, setDescBusy] = useState<number | null>(null); // 영어로 바꾸는 중인 행
  const askedRef = useRef<Set<string>>(new Set()); // 자동 번역을 이미 요청한 글
  // 직접 고친 Description 을 가맹점별로 이 브라우저에 기억해 다음에 제안한다
  const [descMemory, setDescMemory] = useState<DescMemory>({});
  useEffect(() => setDescMemory(loadDescMemory()), []);
  // 검토 화면에서 삭제한 행 id: 엑셀·영수증 PDF·합계에서 뺀다 (되돌리기 가능)
  const [removedIds, setRemovedIds] = useState<number[]>([]);
  // 실험실: 캘린더 (iSungrow / Apple / 삼성·Google). 연결 칸은 CalendarConnect
  const [calLoaded, setCalLoaded] = useState<
    Partial<Record<CalProvider, { events: CalEvent[]; range: string; calendars: number; received: number }>>
  >({});
  const calProviders = (Object.keys(CAL_LABEL) as CalProvider[]).filter((c) => calLoaded[c]);
  const calEvents = useMemo(() => mergeCalendars(calLoaded), [calLoaded]);
  const [calLoading, setCalLoading] = useState(false);
  const [calError, setCalError] = useState<string | null>(null);
  const [calNames, setCalNames] = useState<Record<string, string>>({});
  const [calTranslating, setCalTranslating] = useState(false);
  // 내 기록: 사용자가 넣은 메모·표·PDF 에서 찾은 일들 (화면 메모리에만, 저장하지 않음)
  const [recFiles, setRecFiles] = useState<RecFile[]>([]);
  const recKeys = useRef<Set<string>>(new Set());
  const [side, setSide] = useState<"receipt" | "calendar" | "records" | "closed" | null>(null); // 검토 창 오른쪽 탭 (closed: 휴대폰에서 접음)
  const [calHint, setCalHint] = useState(false); // 결제 목록 위 '캘린더를 불러와 보세요' 안내
  const [recFocus, setRecFocus] = useState<string | null>(null); // 출처를 눌러 보러 간 기록·일정
  const [recNew, setRecNew] = useState<string | null>(null); // 방금 넣은 자료
  // 영수증 PDF 맨 위에 찍을 것. 받은 뒤 엑셀 줄을 지우면 줄 번호가 어긋나므로 기본은 없음.
  const [stampMode, setStampMode] = useState<StampMode>("none");
  const [chat, setChat] = useState<ChatMsg[]>([]); // AI와 나눈 대화 (화면 메모리에만)
  const chatRun = useRef(0); // 새 작업을 시작하면 늦게 온 답은 버린다
  const [recDrop, setRecDrop] = useState(false);
  const [recImport, setRecImport] = useState<"drive" | "trip" | null>(null);
  const [carStatus, setCarStatus] = useState<string | null>(null);
  // 제출 전 점검 (다운로드를 누르면 한 번). AI 결과는 내용이 그대로면 다시 묻지 않는다.
  const [check, setCheck] = useState<{ ai: "loading" | "done" | "failed"; issues: AiIssue[] } | null>(null);
  const checkRun = useRef(0);
  const aiChecked = useRef<{ sig: string; issues: AiIssue[] } | null>(null);
  const [checkOk, setCheckOk] = useState<string[]>([]); // '괜찮아요'를 누른 것
  const recItems = useMemo(() => recFiles.flatMap((f) => f.items), [recFiles]);
  const recById = useMemo(() => new Map(recItems.map((x) => [`rec:${x.id}`, x])), [recItems]);
  useEffect(() => {
    try {
      setAiReceipt(localStorage.getItem("expense_tool_receipt_reader") !== "ocr");
    } catch {
      /* ignore */
    }
    fetch("/api/ai-info")
      .then((r) => r.json())
      .then((d) => setAiInfo({ model: String(d.model || ""), available: !!d.available }))
      .catch(() => setAiInfo(null));
  }, []);
  function setReader(ai: boolean) {
    setAiReceipt(ai);
    try {
      localStorage.setItem("expense_tool_receipt_reader", ai ? "ai" : "ocr");
    } catch {
      /* ignore */
    }
    resetResults();
  }
  function addPhoneFiles(list: FileList | null) {
    const ok = Array.from(list || []).filter((f) =>
      /\.(pdf|jpe?g|png)$/i.test(f.name),
    );
    setPhoneItems((prev) => [
      ...prev,
      ...ok.map((file) => ({
        key: Math.random().toString(36).slice(2),
        file,
        date: "",
        merchant: "통신비",
        amount: "",
        currency: "KRW",
        category: PHONE_CATEGORY,
      })),
    ]);
  }
  function setPhoneField(key: string, field: "date" | "merchant" | "amount", value: string) {
    setPhoneItems((prev) => prev.map((p) => (p.key === key ? { ...p, [field]: value } : p)));
  }
  // 출장 일비: 등록한 출장 날짜 → Travel 엑셀 맨 아래 한 행 (영수증 없음)
  const [trips, setTrips] = useState<Trip[]>([]);
  const [tripOpen, setTripOpen] = useState(false);
  const allowance = allowanceRow(trips);
  const overseas = overseasRows(trips);
  const allowanceRows: Payload[] = [
    ...(allowance
      ? [{
          date: allowance.date,
          merchant: allowance.merchant,
          amount: allowance.amount,
          currency: allowance.currency,
          category: allowance.category,
          approval: "",
          source: allowance.source,
          description: allowance.description,
        }]
      : []),
    ...overseas,
  ];
  // Car Allowance: 자차 출장 → Travel 엑셀 맨 아래 유류비 한 행 + Car_Allowance.xlsx
  const [carTrips, setCarTrips] = useState<CarTrip[]>([]);
  const [carOpen, setCarOpen] = useState(false);
  const [carDraft, setCarDraft] = useState<CarTrip[]>([]); // 지난번에 적던 출장 (누를 때만 불러온다)
  const [carName, setCarNameState] = useState<EnglishName>({ first: "", last: "" });
  const setCarName = (n: EnglishName) => {
    setCarNameState(n);
    try {
      localStorage.setItem("expense_tool_english_name", JSON.stringify(n));
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    loadCarDraft().then(setCarDraft);
    try {
      const n = JSON.parse(localStorage.getItem("expense_tool_english_name") || "null");
      if (n && typeof n.first === "string" && typeof n.last === "string") setCarNameState(n);
    } catch {
      /* ignore */
    }
  }, []);
  const carTouched = useRef(false);
  useEffect(() => {
    if (carTrips.length > 0) carTouched.current = true;
    if (!carTouched.current) return; // 처음 열었을 때 지난 기록을 빈 목록으로 덮지 않게
    const timer = setTimeout(() => saveCarDraft(carTrips), 600);
    return () => clearTimeout(timer);
  }, [carTrips]);
  const carReady = carTrips.filter((t) => missingOf(t).length === 0);
  const fuel = fuelRow(carTrips);
  const extraTravelRows: Payload[] = fuel ? [...allowanceRows, fuel] : allowanceRows;
  // 엑셀에 넣을 통신비 행: 금액을 적은 것만. Expense 맨 아래에 붙는다.
  const itemAmount = (p: PhoneItem) => Number(p.amount.replace(/[^0-9.]/g, "")) || 0;
  const phoneReady = phoneItems.filter((p) => itemAmount(p) > 0);
  const phoneRows: Payload[] = phoneReady.map((p) => ({
    date: p.date.replace(/-/g, "."),
    merchant: p.merchant.trim() || "통신비",
    amount: itemAmount(p),
    currency: p.currency || "KRW",
    category: p.category || PHONE_CATEGORY,
    approval: "",
    source: p.auto ? "auto" : "manual",
    ...(p.auto && p.description ? { description: p.description } : {}),
  }));
  // 실제로 AI 를 쓰는지: 사용자가 OCR 을 고르지 않았고 서버에 AI 키가 있을 때
  const useAiReader = aiReceipt && aiInfo?.available !== false;
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // 진행 상황 메시지 (분류·다운로드 중 단계 표시)
  const [progress, setProgress] = useState<string | null>(null);
  // 버그 제보 위챗 ID 복사 완료 표시
  const [wechatCopied, setWechatCopied] = useState(false);

  // 이전 작업 이어하기용 저장 형식
  type SavedWork = {
    savedAt: number;
    mode: "excel" | "pdf" | "both";
    rows: Row[];
    stats: Stats | null;
    cancelQuestions: CancelQuestion[];
    cancelChoice: Record<number, CancelChoice>;
    learnChoice: Record<number, boolean>;
    gatewayChoice: Record<number, boolean>;
    aiDiag: AiDiagnostic | null;
    persistent: boolean;
    batchId?: string;
    removedIds?: number[];
  };
  const [resume, setResume] = useState<SavedWork | null>(null);
  const [aiDiag, setAiDiag] = useState<AiDiagnostic | null>(null);

  const [rows, setRows] = useState<Row[] | null>(null);
  // 분류 작업 1회를 구분하는 id. 같은 작업을 여러 번 다운로드해도 통계가 한 번만 잡힌다.
  const [batchId, setBatchId] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [persistent, setPersistent] = useState(false);
  const [userName, setUserName] = useState("");
  // 사번 (엑셀 Service Objective 칸). 이 브라우저에 기억한다.
  const [empNo, setEmpNo] = useState("");
  function saveEmpNo(v: string) {
    const clean = v.replace(/[^0-9A-Za-z-]/g, "").slice(0, 20);
    setEmpNo(clean);
    try {
      localStorage.setItem("expense_tool_emp_no", clean);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    try {
      setEmpNo(localStorage.getItem("expense_tool_emp_no") || "");
      setCalHint(!localStorage.getItem("expense_tool_cal_hint_off"));
      const saved = localStorage.getItem("expense_tool_user_name");
      if (saved) setUserName(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const [cancelQuestions, setCancelQuestions] = useState<CancelQuestion[]>([]);
  const [cancelChoice, setCancelChoice] = useState<
    Record<number, CancelChoice>
  >({});
  const [learnChoice, setLearnChoice] = useState<Record<number, boolean>>({});
  const [gatewayChoice, setGatewayChoice] = useState<Record<number, boolean>>(
    {},
  );

  const [finalOpen, setFinalOpen] = useState(false);
  // 여러 달 결제가 섞였을 때 남길 달("2026.08"). null 이면 모두 포함.
  // monthAck: '모두 포함'을 눌러 경고를 닫았는지.
  const [monthOnly, setMonthOnly] = useState<string | null>(null);
  const [monthAck, setMonthAck] = useState(false);
  // 최종 검토에서 영수증 매칭 결과를 보여 주기 위한 영수증 파싱 결과
  const [receiptParsed, setReceiptParsed] = useState<ParsedReceipts | null>(
    null,
  );
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptErr, setReceiptErr] = useState<string | null>(null);
  // 검토 화면에서 선택한 행(id)과 그 영수증 미리보기
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [previewImgs, setPreviewImgs] = useState<string[] | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // 결제월 필터: 날짜를 못 읽은 행은 항상 남긴다.
  const inMonth = (date?: string) => {
    if (!monthOnly) return true;
    const m = monthOf(date);
    return !m || m === monthOnly;
  };

  // 결제월별 건수 (여러 달이 섞였는지 확인용). 가장 많은 달이 기준 달.
  const monthInfo = useMemo(() => {
    const counts = new Map<string, number>();
    const dates: string[] = [];
    for (const r of rows || []) {
      const m = monthOf(r.date);
      if (!m) continue;
      counts.set(m, (counts.get(m) || 0) + 1);
      dates.push(r.date);
    }
    const list = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const main = [...list].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "";
    const withYear = new Set(list.map(([m]) => m.slice(0, 4))).size > 1;
    dates.sort();
    return { list, main, withYear, from: dates[0] || "", to: dates[dates.length - 1] || "" };
  }, [rows]);
  const mixedMonths = monthInfo.list.length > 1;
  // 기준 달이 아닌 결제 (안내 칸에서 펼쳐 보기)
  const otherMonthRows = useMemo(
    () =>
      (rows || []).filter((r) => {
        const m = monthOf(r.date);
        return m && m !== monthInfo.main && !removedIds.includes(r.id);
      }),
    [rows, monthInfo.main, removedIds],
  );

  const reviewRows = useMemo(
    () => (rows || []).filter((r) => r.needsReview && inMonth(r.date) && !removedIds.includes(r.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, monthOnly, removedIds],
  );
  // AI가 확신을 갖고 분류한 항목(확인 대기). needsReview 항목과 겹치지 않는다.
  const aiRows = useMemo(
    () => (rows || []).filter((r) => r.aiCheck && !r.needsReview && inMonth(r.date) && !removedIds.includes(r.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, monthOnly, removedIds],
  );

  const totalUsed = useMemo(
    () => (rows || []).reduce((s, r) => s + (r.amount > 0 ? r.amount : 0), 0),
    [rows],
  );

  const canClassify = files.length > 0 || receiptFiles.length > 0;

  function resetResults() {
    setRestoredMode(null);
    setSplitDocs([]);
    setSourceInfo(null);
    setPhoneItems((prev) => prev.filter((p) => !p.auto));
    setRows(null);
    setStats(null);
    setError(null);
    setDone(false);
    setAiDiag(null);
    setCancelQuestions([]);
    setCancelChoice({});
    setLearnChoice({});
    setGatewayChoice({});
    setFinalOpen(false);
    setReceiptParsed(null);
    setReceiptErr(null);
    setMonthOnly(null);
    setMonthAck(false);
    setDescEdits({});
    setDescVariant({});
    setCalPick({});
    setCalLoaded({});
    setRemovedIds([]);
    setCheckOk([]);
    chatRun.current++;
    setChat((prev) => prev.filter((m) => m.fileId)); // 지난 결제를 고친 대화는 지운다
  }

  // 영수증 PDF 병합/파싱 결과 캐시 (분류하기 → 다운로드에서 재사용).
  // 원본 PDF는 서버로 올리지 않는다(Vercel 4.5MB 요청 한도).
  const receiptCache = useRef<{
    key: string;
    bytes: Uint8Array;
    starts: number[]; // 파일마다 합친 PDF에서 시작하는 페이지
    parsed: ParsedReceipts;
  } | null>(null);

  // ── 이전 작업 이어하기 (브라우저 로컬 저장) ──────────────────────────
  const WORK_KEY = "expense_tool_last_work";

  useEffect(() => {
    try {
      const raw = localStorage.getItem(WORK_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as SavedWork;
      if (saved && Array.isArray(saved.rows) && saved.rows.length > 0)
        setResume(saved);
    } catch {
      /* 손상된 저장본은 무시 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!rows || rows.length === 0) return;
    try {
      const saved: SavedWork = {
        savedAt: Date.now(),
        mode,
        rows,
        stats,
        cancelQuestions,
        cancelChoice,
        learnChoice,
        gatewayChoice,
        aiDiag,
        persistent,
        batchId,
        removedIds,
      };
      localStorage.setItem(WORK_KEY, JSON.stringify(saved));
    } catch {
      /* 저장 실패(용량 초과 등)는 무시 */
    }
  }, [
    rows,
    stats,
    mode,
    cancelQuestions,
    cancelChoice,
    learnChoice,
    gatewayChoice,
    aiDiag,
    persistent,
    batchId,
    removedIds,
  ]);

  function restoreWork() {
    if (!resume) return;
    setRestoredMode(resume.mode);
    setRows(resume.rows);
    setMonthOnly(null);
    setMonthAck(false);
    setStats(resume.stats);
    setCancelQuestions(resume.cancelQuestions || []);
    setCancelChoice(resume.cancelChoice || {});
    setLearnChoice(resume.learnChoice || {});
    setGatewayChoice(resume.gatewayChoice || {});
    setRemovedIds(resume.removedIds || []);
    setAiDiag(resume.aiDiag ?? null);
    setPersistent(!!resume.persistent);
    setBatchId(
      resume.batchId ||
        Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    );
    setError(null);
    setDone(false);
    setResume(null);
  }

  function discardWork() {
    try {
      localStorage.removeItem(WORK_KEY);
    } catch {
      /* 무시 */
    }
    setResume(null);
  }

  // 위챗 ID를 클립보드에 복사한다. clipboard API가 막힌 환경(http 등)에서는
  // 임시 textarea + execCommand 로 대신 복사한다.
  async function copyWechatId() {
    try {
      await navigator.clipboard.writeText(BUG_REPORT_WECHAT);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = BUG_REPORT_WECHAT;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setWechatCopied(true);
    setTimeout(() => setWechatCopied(false), 2000);
  }

  // AI 오류 메시지를 사용자 친화적인 한국어로 바꾼다 (크레딧 소진 등)
  function friendlyAiMessage(msg?: string): string {
    if (msg && /429|quota|credit|billing/i.test(msg))
      return "AI 분류 크레딧이 소진되어 이번에는 규칙·학습 데이터로만 분류했습니다. 관리자에게 크레딧 충전을 요청해 주세요.";
    return `AI 오류 — ${msg || "알 수 없는 오류"}`;
  }

  async function ensureReceiptsParsed() {
    const key =
      (useAiReader ? "ai|" : "ocr|") +
      receiptFiles.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join("|");
    if (receiptCache.current && receiptCache.current.key === key)
      return receiptCache.current;
    setProgress(
      receiptFiles.length > 1 ? "영수증 PDF 병합 중…" : "영수증 PDF 준비 중…",
    );
    const { bytes, starts } = await mergeReceiptFiles(receiptFiles);
    const parsed = await parseReceiptsRemote(bytes, setProgress, {
      useAi: useAiReader,
    });
    const entry = { key, bytes, starts, parsed };
    receiptCache.current = entry;
    return entry;
  }

  // 최종 검토를 열면 영수증 PDF를 미리 분석해 둔다(매칭 결과 표시용).
  // 결과는 receiptCache 에 남아 다운로드할 때 그대로 재사용된다.
  useEffect(() => {
    if (!finalOpen || mode === "excel" || receiptFiles.length === 0) return;
    if (receiptParsed || receiptLoading) return;
    let cancelled = false;
    setReceiptLoading(true);
    setReceiptErr(null);
    ensureReceiptsParsed()
      .then((rc) => {
        if (!cancelled) setReceiptParsed(rc.parsed);
      })
      .catch((e: any) => {
        if (!cancelled) setReceiptErr(e?.message || "영수증 분석 실패");
      })
      .finally(() => {
        setReceiptLoading(false);
        setProgress(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finalOpen, mode, receiptFiles]);

  // 영수증에서 찾은 통신비·하이패스 → 맨 아래 행으로 자동 추가 (직접 추가한 것은 그대로)
  useEffect(() => {
    const rc = receiptCache.current;
    if (!receiptParsed || !rc || rc.parsed !== receiptParsed) return;
    const drafts = extraRows(receiptParsed.extras, rc.starts);
    let cancelled = false;
    (async () => {
      const items: PhoneItem[] = [];
      for (const d of drafts) {
        const file = d.pages.length
          ? await extractPagesAsFile(rc.bytes, d.pages, `${d.merchant}.pdf`)
          : null;
        items.push({
          key: `auto-${d.kind}-${d.pages.join("_")}-${d.merchant}`,
          file,
          date: d.date.replace(/\./g, "-"),
          merchant: d.merchant,
          amount: String(d.amount),
          currency: d.currency,
          category: d.category,
          auto: true,
          note: d.note,
          description: d.description,
        });
      }
      // 이미 금액 등을 고친 줄은 그대로 둔다 (검토 중에 영수증을 더 넣었을 때)
      if (!cancelled)
        setPhoneItems((prev) => [
          ...prev.filter((p) => !p.auto),
          ...items.map((x) => prev.find((p) => p.auto && p.key === x.key) || x),
        ]);
    })();
    return () => {
      cancelled = true;
    };
  }, [receiptParsed]);

  function removeExcelFile(i: number) {
    setFiles((prev) => prev.filter((_, idx) => idx !== i));
    resetResults();
  }
  function removeReceiptFile(i: number) {
    setReceiptFiles((prev) => prev.filter((_, idx) => idx !== i));
    resetResults();
  }

  // 한 칸에 엑셀·영수증 PDF를 섞어 올리면 확장자로 나눠 담는다.
  function addAnyFiles(list: FileList | null) {
    const all = Array.from(list || []);
    if (all.length === 0) return;
    const excel = all.filter((f) => /\.(xlsx?|csv)$/i.test(f.name));
    // PDF와 사진(JPG·PNG)은 모두 영수증으로 받는다 (사진은 AI 가 읽음)
    const pdf = all.filter((f) => /\.pdf$/i.test(f.name) || isImageFile(f));
    const other = all.length - excel.length - pdf.length;
    if (excel.length) setFiles((prev) => [...prev, ...excel]);
    if (pdf.length) setReceiptFiles((prev) => [...prev, ...pdf]);
    resetResults();
    setError(other > 0 ? `엑셀(xls·xlsx·csv)이나 PDF가 아닌 파일 ${other}개는 뺐어요.` : null);
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    addAnyFiles(e.dataTransfer.files);
  }

  async function classify() {
    if (!canClassify) return;
    setLoading(true);
    setError(null);
    setDone(false);
    setAiDiag(null);
    setRows(null);
    setStats(null);
    setMonthOnly(null);
    setMonthAck(false);
    setDescEdits({});
    setDescVariant({});
    setCalPick({});
    setCalLoaded({});
    setRemovedIds([]);
    setCheckOk([]);
    chatRun.current++;
    setChat((prev) => prev.filter((m) => m.fileId)); // 지난 결제를 고친 대화는 지운다
    setSourceInfo(null);
    try {
      const fd = new FormData();
      fd.append("mode", baseMode);
      if (baseMode !== "pdf") for (const f of files) fd.append("file", f);
      // 영수증 PDF는 서버로 통째로 올리지 않는다(4.5MB 한도 →
      // "Request Entity Too Large" 오류 방지). 브라우저에서 조각 파싱한
      // 결과(JSON)만 전달한다. (엑셀+PDF면 서버가 건수를 비교해 많은 쪽을 쓴다)
      if (baseMode !== "excel" && receiptFiles.length > 0) {
        const rc = await ensureReceiptsParsed();
        fd.append(
          "receiptData",
          JSON.stringify({
            receipts: rc.parsed.receipts,
            pageCount: rc.parsed.pageCount,
            errors: rc.parsed.error ? [rc.parsed.error] : [],
          }),
        );
      }
      setProgress(
        baseMode === "pdf"
          ? "분류 결과 정리 중…"
          : "카드 내역 업로드 및 AI 분류 중… (내역이 많으면 1분 이상 걸릴 수 있어요)",
      );
      const res = await fetch("/api/classify", { method: "POST", body: fd });
      const data = await readJsonSafe(res);
      if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);

      // AI가 확신도 높게 분류한 행도 검토 팝업에서 한 번 확인하도록 표시한다.
      const newRows = (data.rows as Row[]).map((r) => ({
        ...r,
        aiCheck: r.source === "ai" && !r.needsReview,
      }));
      const questions = (data.cancelQuestions || []) as CancelQuestion[];
      setBatchId(
        Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      );
      setRows(newRows);
      setStats(data.stats);
      if (baseMode === "both" && data.counts)
        setSourceInfo({
          source: data.source === "pdf" ? "pdf" : "excel",
          counts: data.counts,
          otherOnly: Array.isArray(data.otherOnly) ? data.otherOnly : [],
        });
      setPersistent(!!data.persistent);
      setAiDiag(data.aiDiagnostic || null);
      setCancelQuestions(questions);

      // 기본값: 휴리스틱 추정은 전액취소(제외), 고아 환불은 제외.
      const cc: Record<number, CancelChoice> = {};
      for (const q of questions)
        cc[q.id] = q.kind === "orphan" ? "exclude" : "full";
      setCancelChoice(cc);

      // Default: learn every reviewed row (AI 자동 분류 확인 포함) except
      // gateway (no-learn) rows.
      const lc: Record<number, boolean> = {};
      for (const r of newRows)
        if (r.needsReview || r.aiCheck) lc[r.id] = !r.noLearn;
      setLearnChoice(lc);

      // PSP로 보이는 항목은 '결제대행사' 체크박스를 자동으로 제안(미리 체크)한다.
      const gc: Record<number, boolean> = {};
      for (const r of newRows)
        if (r.needsReview && !r.noLearn) gc[r.id] = !!r.suspectGateway;
      setGatewayChoice(gc);

      // 분류가 끝나면 바로 검토 화면(확인 필요 + 전체 목록 + 영수증)으로 간다.
      setFinalOpen(true);
    } catch (err: any) {
      setError(err?.message || "Something went wrong");
    } finally {
      setLoading(false);
      setProgress(null);
    }
  }

  // '어느 항목에도 맞지 않은 영수증'을 사용자가 고르면 새 행으로 넣는다 (분류는 확인 필요로).
  function addLeftoverReceipt(lo: ParsedReceipts["receipts"][number]) {
    setRows((prev) => {
      const list = prev || [];
      const id =
        Math.max(0, ...list.map((r) => r.id), ...cancelQuestions.map((q) => q.id)) + 1;
      const local = lo.amountCurrency && lo.amountCurrency !== "KRW" ? lo.amountCurrency : "";
      const row: Row = {
        id,
        date: lo.date || "",
        time: lo.time || "",
        merchant: lo.merchant || "",
        amount: lo.amount,
        currency: local || "KRW",
        approval: lo.approval || "",
        merchantCategory: "",
        isForeign: !!lo.currency || !!local,
        group: "unclassified",
        category: UNCLASSIFIED,
        source: "manual",
        confidence: null,
        cancelAmount: null,
        needsReview: true,
        needsManual: !(lo.amount > 0) || !lo.merchant,
        noLearn: false,
        suspectGateway: false,
        ...(lo.summary ? { summary: lo.summary } : {}),
      };
      return [...list, row];
    });
  }

  function setRowCategory(id: number, category: string) {
    setRowsCategory([id], category);
  }

  // 검토 팝업: 같은 가맹점이 여러 건이면 한 번에 같은 분류로 바꾼다.
  // (결제대행사 행은 건마다 산 물건이 달라서 묶지 않는다)
  function setReviewCategory(r: Row, category: string) {
    if (r.source === "gateway") return setRowsCategory([r.id], category);
    const key = normalizeMerchant(r.merchant);
    const ids = [...reviewRows, ...aiRows]
      .filter((x) => x.source !== "gateway" && normalizeMerchant(x.merchant) === key)
      .map((x) => x.id);
    setRowsCategory(ids.length ? ids : [r.id], category);
  }

  function setRowsCategory(ids: number[], category: string) {
    const set = new Set(ids);
    setRows((prev) =>
      (prev || []).map((r) =>
        set.has(r.id)
          ? {
              ...r,
              category,
              group: VALID_CATEGORIES.has(category)
                ? groupOf(category as Category)
                : "unclassified",
            }
          : r,
      ),
    );
  }

  function setRowField(
    id: number,
    field: "merchant" | "amount" | "date" | "time",
    value: string,
  ) {
    setRows((prev) =>
      (prev || []).map((r) =>
        r.id === id
          ? { ...r, [field]: field === "amount" ? Number(value) || 0 : value }
          : r,
      ),
    );
  }
  function setCancel(id: number, choice: CancelChoice) {
    setCancelChoice((p) => ({ ...p, [id]: choice }));
  }
  function setLearn(id: number, on: boolean) {
    setLearnChoice((p) => ({ ...p, [id]: on }));
  }
  function setGateway(id: number, on: boolean) {
    setGatewayChoice((p) => ({ ...p, [id]: on }));
  }
  // 칸(분류 확인 / AI 자동 분류 확인)별로 학습 체크를 일괄 켜고 끈다.
  function setAllLearn(list: Row[], on: boolean) {
    setLearnChoice((prev) => {
      const next = { ...prev };
      for (const r of list) if (!r.noLearn) next[r.id] = on;
      return next;
    });
  }

  // 이용 기록에 남길 이름. 비어 있으면 다운로드 전에 이름 창(우리 화면)을 한 번 띄운다.
  // 건너뛰면 이름 없이(익명) 기록된다. 적은 이름은 브라우저에 기억한다.
  const [nameAsk, setNameAsk] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [empDraft, setEmpDraft] = useState("");
  async function confirmDownload(name: string, emp: string = empNo) {
    if (emp !== empNo) saveEmpNo(emp);
    const by = name.trim().slice(0, 40);
    if (by) {
      setUserName(by);
      try {
        localStorage.setItem("expense_tool_user_name", by);
      } catch {
        /* ignore */
      }
    }
    setNameAsk(false);
    await saveLearning(by); // 체크된 분류를 모두에게 저장
    setFinalOpen(false);
    download(by, emp.replace(/[^0-9A-Za-z-]/g, "").slice(0, 20));
  }
  function onDownloadClick() {
    // 사번은 필수가 아니다 (검토 화면 아래 칸에서 언제든 적을 수 있음). 이름이 없을 때만 묻는다.
    if (userName.trim()) return confirmDownload(userName);
    setNameDraft(userName);
    setEmpDraft(empNo);
    setNameAsk(true);
  }

  // 검토 화면에서 "다운로드"를 누를 때 학습할 항목을 공유 저장소에 저장한다.
  async function saveLearning(by: string = userName.trim()) {
    // Save only the rows the user chose to learn (per-item), excluding gateways
    // and unclassified. AI 자동 분류 확인 칸의 항목도 같은 규칙으로 저장한다.
    const candidates = [...reviewRows, ...aiRows];
    // PSP로 표시한 가맹점은 결제대행사로 학습(카테고리 학습 제외).
    const gateways = candidates
      .filter((r) => !r.noLearn && gatewayChoice[r.id])
      .map((r) => r.merchant)
      .filter((m, i, a) => a.findIndex((x) => normalizeMerchant(x) === normalizeMerchant(m)) === i);
    // 카테고리 학습은 PSP로 표시하지 않은 행에만 적용한다.
    const items = candidates
      .filter(
        (r) =>
          !r.noLearn &&
          !gatewayChoice[r.id] &&
          learnChoice[r.id] &&
          r.category &&
          r.category !== UNCLASSIFIED,
      )
      .map((r) => ({ merchant: r.merchant, category: r.category }))
      // 같은 가맹점이 여러 건이면 한 번만 저장한다 (기록이 중복으로 쌓이지 않게)
      .filter((it, i, a) => a.findIndex((x) => normalizeMerchant(x.merchant) === normalizeMerchant(it.merchant)) === i);
    if (items.length > 0 || gateways.length > 0) {
      try {
        localStorage.setItem("expense_tool_user_name", by);
      } catch {
        /* ignore */
      }
      try {
        await fetch("/api/learn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items, gateways, by, device: getDeviceId() }),
        });
      } catch {
        /* non-fatal: still let the user download */
      }
    }
    // Category rows are now resolved; cancel choices stay in state for download.
    setRows((prev) =>
      (prev || []).map((r) => ({ ...r, needsReview: false, aiCheck: false })),
    );
  }

  // Apply confirmed cancellation choices to produce the final payload rows.
  // 행 id → 원본 행 (결제 시간 찾기용)
  const rowById = useMemo(() => new Map((rows || []).map((r) => [r.id, r])), [rows]);
  const calById = useMemo(() => new Map((calEvents || []).map((e) => [calKey(e), e])), [calEvents]);

  // 결제 ↔ 내 기록 짝짓기에 쓰는 값
  const payOf = (p: { id?: number; date: string; amount: number; currency: string; category: string }): PayInfo => ({
    id: p.id ?? -1,
    date: descDate(p.date).replace(/\./g, "-"),
    time: p.id !== undefined ? rowById.get(p.id)?.time || "" : "",
    amount: p.amount,
    currency: p.currency || "KRW",
    meal: p.category === "KR-Business Entertainment Expenses",
    travel: isTravelCategory(p.category),
  });
  const recAuto = useMemo(
    () =>
      recItems.length === 0
        ? new Map<number, string>()
        : recAutoMatches((rows || []).filter((x) => !removedIds.includes(x.id)).map(payOf), recItems),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, recItems, removedIds],
  );

  // 이 행의 Description: 직접 고친 문장 > 고른 캘린더 일정 > 기본 문장
  function descFor(p: Payload): string {
    if (p.id !== undefined) {
      if (descEdits[p.id] !== undefined) return descEdits[p.id];
      const list = variantsFor(p);
      return list[(descVariant[p.id] || 0) % list.length];
    }
    return defaultDescription(p);
  }

  // AI 가 영수증에서 '무엇을 샀는지' 읽었으면 그 문장을 첫 후보로 (캘린더 일정을 고르면 일정이 우선)
  function variantsFor(p: Payload): string[] {
    const rec = recById.get(pickedKey(p));
    if (rec) {
      const first = recordDescription(p, rec);
      const more = rec.who ? descriptionVariants(p, { title: rec.who, location: rec.place }, { [rec.who]: rec.who }) : [];
      return [first, ...more.filter((t) => t !== first)];
    }
    const ev = calById.get(pickedKey(p));
    const list = descriptionVariants(p, ev, calNames);
    const summary = p.id !== undefined ? rowById.get(p.id)?.summary?.trim() : "";
    if (!summary || ev) return list;
    const first = withRowDate(summary, p.date);
    return [first, ...list.filter((t) => t !== first)];
  }

  // 한글·중국어 글을 영어로 (OpenAI). 실패하면 오류를 던진다.
  async function toEnglish(texts: string[], kind: "calendar" | "merchant" | "sentence") {
    const res = await fetch("/api/calendar/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts, kind }),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) throw new Error(data.error || `실패 (${res.status})`);
    return (data.names || {}) as Record<string, string>;
  }

  // ↻: 다른 모양의 문장으로. 가맹점명이 한글·중국어면 영어 상호를 받아 와서 함께 쓴다.
  async function regenerateDesc(p: Payload) {
    const id = p.id as number;
    const merchant = shopName(p.merchant);
    if (merchant && !isEnglish(merchant) && !calNames[merchant]) {
      setDescBusy(id);
      try {
        const names = await toEnglish([merchant], "merchant");
        setCalNames((prev) => ({ ...prev, ...names }));
      } catch {
        /* 영어 상호를 못 받으면 상호 없는 문장들만 돌려 쓴다 */
      } finally {
        setDescBusy(null);
      }
    }
    setDescEdits((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    // 문장을 직접 고르기 시작했으므로, 나중에 자료를 더 넣어도 바뀌지 않게 지금 고른 것을 고정한다
    const key = pickedKey(p);
    setCalPick((prev) => ({ ...prev, [id]: key }));
    setDescVariant((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  }

  // 직접 고친 문장에 한글·중국어가 있으면 입력을 마칠 때 영어로 바꾼다.
  async function finishDescEdit(p: Payload) {
    const id = p.id as number;
    setDescOpen(null);
    const typed = (descEdits[id] || "").trim();
    if (!typed || !/[^\x20-\x7E\u00C0-\u024F]/.test(typed)) return;
    setDescBusy(id);
    setCalError(null);
    try {
      let en = (await toEnglish([typed], "sentence"))[typed.slice(0, 200)];
      if (!en) return;
      const date = descDate(p.date);
      if (date && !en.includes(date)) en = `${en} (${date})`;
      setDescEdits((prev) => ((prev[id] || "").trim() === typed ? { ...prev, [id]: en } : prev));
    } catch {
      /* 실패하면 '영어로 고쳐 주세요' 표시가 남는다 */
    } finally {
      setDescBusy(null);
    }
  }

  // 결제 시간과 가까운 캘린더 일정 (최대 8개, 가까운 순). 시간 차 4시간 안 + 그날 종일 일정.
  function calCandidates(p: Payload): MyEvent[] {
    return scoredCandidates(p).map((x) => x.e);
  }

  // 이 행에 적용할 일정: 사용자가 고른 것(""은 끈 것) > 자동으로 채울 만한 것
  function pickedKey(p: Payload): string {
    if (p.id === undefined) return "";
    const set = calPick[p.id];
    if (set !== undefined) return set;
    const rec = recAuto.get(p.id);
    return rec ? `rec:${rec}` : autoPick(p);
  }

  // 자동 채움: 접대비(식대) 결제에서, 앞뒤 1시간 안의 일정(종일·온라인 회의 제외)이 딱 하나일 때만
  function autoPick(p: Payload): string {
    if (p.category !== "KR-Business Entertainment Expenses") return "";
    const near = scoredCandidates(p).filter(
      (x) => !x.e.allDay && x.score <= 60 && !isOnlineLocation(x.e.location),
    );
    return near.length === 1 ? calKey(near[0].e) : "";
  }

  function scoredCandidates(p: Payload): { e: MyEvent; score: number }[] {
    if (!calEvents || p.id === undefined) return [];
    const day = descDate(p.date).replace(/\./g, "-");
    if (!day) return [];
    const t = toMinutes(rowById.get(p.id)?.time || "");
    return calEvents
      .map((e) => {
        const sDay = e.start.slice(0, 10);
        const eDay = e.end.slice(0, 10);
        if (sDay > day || eDay < day) return null;
        if (e.allDay) return { e, score: 600 };
        if (t === null) return { e, score: 300 };
        const s = sDay < day ? 0 : toMinutes(e.start.slice(11)) ?? 0;
        const en = eDay > day ? 1440 : toMinutes(e.end.slice(11)) ?? s;
        const gap = t < s ? s - t : t > en ? t - en : 0;
        return gap <= 240 ? { e, score: gap } : null;
      })
      .filter((x): x is { e: MyEvent; score: number } => !!x)
      .sort((a, b) => a.score - b.score)
      .slice(0, 8);
  }

  // 이 행의 추천 목록: 내 기록 + 캘린더. 같은 일이면 하나로 합치고 출처를 둘 다 보여 준다.
  function suggestions(p: Payload): { key: string; text: string; rec?: RecItem; cal?: MyEvent }[] {
    const cals = calCandidates(p);
    const used = new Set<string>();
    const out: { key: string; text: string; rec?: RecItem; cal?: MyEvent }[] = [];
    if (p.id !== undefined && recItems.length > 0) {
      const list = recCandidates(payOf(p), recItems).map((x) => x.r);
      const mine = recById.get(pickedKey(p));
      if (mine && !list.includes(mine)) list.unshift(mine);
      for (const rec of list) {
        const cal = cals.find(
          (e) => !used.has(calKey(e)) && sameWho(rec.who || rec.text, calNames[e.title] || counterpartOf(e.title)),
        );
        if (cal) used.add(calKey(cal));
        out.push({ key: `rec:${rec.id}`, text: recordDescription(p, rec), rec, cal });
      }
    }
    for (const e of cals)
      if (!used.has(calKey(e))) out.push({ key: calKey(e), text: calendarDescription(p, e, calNames), cal: e });
    return out;
  }
  const fileOf = (r: RecItem) => recFiles.find((f) => f.items.includes(r));

  // AI 가 하는 말을 대화에 한 줄 보탠다
  const chatId = () => Math.random().toString(36).slice(2);
  function say(text: string) {
    setChat((prev) => [...prev, { id: chatId(), who: "ai", text }]);
  }

  // 자료 넣기: 읽는 동안에도 계속 검토할 수 있다. 다 읽으면 추천이 저절로 늘어난다.
  async function addRecord(input: File | string) {
    const key = typeof input === "string" ? `t:${input}` : `f:${input.name}:${input.size}:${input.lastModified}`;
    setSide("records");
    if (recKeys.current.has(key)) return say("이미 넣은 자료예요.");
    recKeys.current.add(key);
    const id = Math.random().toString(36).slice(2);
    const patch = (x: Partial<RecFile>) => setRecFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...x } : f)));
    setRecFiles((prev) => [
      {
        id,
        key,
        name: typeof input === "string" ? `붙여 넣은 글 “${input.replace(/\s+/g, " ").slice(0, 18)}…”` : input.name,
        file: typeof input === "string" ? null : input,
        status: "reading",
        note: "여는 중…",
        items: [],
        approval: false,
        kind: "record",
      },
      ...prev,
    ]);
    setChat((prev) => [...prev, { id, who: "ai", text: "", fileId: id }]);
    try {
      const { readRecord } = await import("@/lib/recordRead");
      const iso = (d: string) => descDate(d).replace(/\./g, "-");
      const got = await readRecord(input, { from: iso(monthInfo.from), to: iso(monthInfo.to) }, (note) => patch({ note }));
      // 영어로만 적기로 했으므로 남은 한글·중국어는 한 번 더 바꾼다
      const foreign = [...new Set(got.items.map((x) => x.text).filter((t) => !isEnglish(t)))];
      if (foreign.length > 0) {
        try {
          const en = await toEnglish(foreign, "sentence");
          got.items.forEach((x) => (x.text = en[x.text] || x.text));
        } catch {
          /* 실패하면 행에 '영어로 고쳐 주세요' 가 뜬다 */
        }
      }
      patch({
        status: "done",
        items: got.items,
        approval: got.approval,
        kind: got.kind,
        transcript: got.transcript,
        note: [
          got.failed > 0 && `자료의 일부(${got.failed}곳)를 읽지 못했어요. 빼고 다시 넣어 주세요.`,
          got.cut && "자료가 너무 길어서 뒷부분은 읽지 못했어요. 나눠서 넣어 주세요.",
        ]
          .filter(Boolean)
          .join(" "),
      });
      setRecNew(id);
    } catch (e) {
      recKeys.current.delete(key); // 다시 넣을 수 있게
      patch({ status: "error", note: e instanceof Error ? e.message : String(e) });
    }
  }
  const addRecordFiles = (list: File[]) => list.forEach((f) => void addRecord(f));

  // 자료를 빼면 추천도 사라진다. 이미 직접 고른 문장은 글로 남긴다.
  function removeRecord(id: string) {
    const f = recFiles.find((x) => x.id === id);
    if (!f) return;
    const gone = new Set(f.items.map((x) => `rec:${x.id}`));
    const keep: Record<number, string> = {};
    for (const p of finalizeRows())
      if (p.id !== undefined && descEdits[p.id] === undefined && gone.has(calPick[p.id] ?? "")) keep[p.id] = descFor(p);
    setDescEdits((prev) => ({ ...keep, ...prev }));
    setCalPick((prev) => Object.fromEntries(Object.entries(prev).filter(([, k]) => !gone.has(k))));
    recKeys.current.delete(f.key);
    setRecFiles((prev) => prev.filter((x) => x.id !== id));
    setChat((prev) => prev.filter((m) => m.fileId !== id));
    if (recNew === id) setRecNew(null);
  }

  // 내 기록 칸에 잘못 넣은 영수증 → 영수증으로 옮겨 다시 짝짓는다
  function recordAsReceipt(f: RecFile) {
    if (!f.file || receiptLoading) return;
    if (!/\.pdf$/i.test(f.file.name) && !isImageFile(f.file)) {
      say("영수증은 PDF나 사진만 넣을 수 있어요.");
      return;
    }
    const file = f.file;
    removeRecord(f.id);
    if (restoredMode === "excel") setRestoredMode("both");
    setReceiptParsed(null);
    setReceiptFiles((prev) => [...prev, file]);
    setSide("receipt");
  }

  // 자차 이동: 이어지는 구간을 출장으로 묶는다
  const driveGroups = useMemo(() => groupDrives(uniqueDrives(recFiles)), [recFiles]);
  const driveLeft = driveGroups.filter((g) => !alreadyAdded(g, carTrips));
  const dayLabel = (a: string, b: string) => {
    const d = (x: string) => x.slice(5).replace("-", ".");
    return a === b ? d(a) : `${d(a)} ~ ${d(b)}`;
  };
  // 출장 날짜: 자차 출장과 기록의 '출장'에서. 해외 출장은 원화 금액을 적어야 해서 출장 일비 창에서 따로 넣는다.
  const tripRows: ImportRow[] = (() => {
    const have = new Set(tripDays(trips));
    const seen = new Map<string, ImportRow>();
    const list = [
      ...driveGroups.map((g) => ({ start: g.start, end: g.end, text: g.purpose, abroad: g.abroad, unsure: g.legs.some((l) => l.unsure) })),
      ...recItems.filter((x) => x.kind === "trip").map((x) => ({ start: x.date, end: x.end, text: x.text, abroad: x.abroad, unsure: x.unsure })),
    ];
    for (const x of list) {
      const id = `${x.start}|${x.end}`;
      const days = tripDays([{ start: x.start, end: x.end }]);
      const row: ImportRow = {
        id,
        month: x.start.slice(0, 7),
        title: `${dayLabel(x.start, x.end)} · ${days.length}일`,
        sub: x.text,
        checked: days.length > 1 && !x.unsure,
        won: days.length * 60_000,
        warn: x.unsure ? "원문에서 확인하지 못했어요." : days.length === 1 ? "당일이에요. 승인된 출장이면 체크해 주세요." : undefined,
        off: x.abroad
          ? "해외 출장은 원화 금액을 적어야 해서, 출장 일비 창의 '해외 출장' 탭에서 넣어 주세요."
          : days.every((d) => have.has(d))
            ? "이미 등록한 날짜예요."
            : undefined,
      };
      const old = seen.get(id);
      if (!old) seen.set(id, row);
      else if (row.off && !old.off) seen.set(id, { ...row, sub: old.sub });
    }
    return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
  })();
  const driveRows: ImportRow[] = driveGroups.map((g) => {
    const won = groupAmount(g);
    const warn = [
      g.legs.some((l) => l.unsure) && "원문에서 확인하지 못한 구간이 있어요.",
      won > 0 && g.docAmount !== null && g.docAmount !== won && `자료에는 ${fmt(g.docAmount)}원, 사이트 계산은 ${fmt(won)}원이에요 (거리 차이).`,
    ].filter(Boolean);
    return {
      id: g.id,
      month: g.start.slice(0, 7),
      title: `${dayLabel(g.start, g.end)} · ${fmt(g.km)}km${won ? ` · ${fmt(won)}원` : ""}`,
      sub: `${[g.legs[0].from, ...g.legs.map((l) => l.to)].join(" → ")} (${g.purpose})`,
      warn: warn.join(" ") || undefined,
      off: alreadyAdded(g, carTrips) ? "이미 넣은 출장이에요." : undefined,
      checked: !g.legs.some((l) => l.unsure),
      won,
    };
  });
  function openDriveImport() {
    setRecImport("drive");
  }
  async function importDrives(ids: string[]) {
    setRecImport(null);
    const chosen = driveGroups.filter((g) => ids.includes(g.id));
    setCarStatus("승인 자료를 그림으로 바꾸는 중…");
    // 승인 메일이면 승인 증빙으로 함께 넣는다
    const mails = new Map<string, string[]>();
    const { evidenceImages } = await import("@/lib/recordRead");
    const filesFor = (g: (typeof chosen)[number]) =>
      recFiles.filter((f) => f.approval && f.file && g.legs.some((l) => f.items.includes(l)));
    for (const f of new Set(chosen.flatMap(filesFor))) {
      try {
        mails.set(f.id, await evidenceImages(f.file as File));
      } catch {
        /* 그림으로 못 바꾸면 '승인 메일이 빠졌어요' 가 뜬다 */
      }
    }
    const added = chosen.map((g) =>
      toCarTrip(g, filesFor(g).flatMap((f) => mails.get(f.id) || [])),
    );
    setCarTrips((prev) => [...prev, ...added]);
    setCarOpen(true);
    const res = await resolveTrips(
      added,
      (id, f) => setCarTrips((prev) => prev.map((t) => (t.id === id ? f(t) : t))),
      setCarStatus,
    );
    setCarStatus(null);
    say(
      `자차 출장 ${fmt(added.length)}건을 넣었어요.` +
        (res.notFound.length ? ` 지도에서 못 찾은 곳: ${res.notFound.join(", ")}.` : "") +
        (res.error ? ` (${res.error})` : ""),
    );
  }

  async function loadCalendar(provider: CalProvider, login?: { user: string; password: string }): Promise<boolean> {
    const days = finalizeRows()
      .map((p) => descDate(p.date).replace(/\./g, "-"))
      .filter(Boolean)
      .sort();
    if (days.length === 0) {
      setCalError("결제 날짜가 있는 항목이 없어요.");
      return false;
    }
    const from = days[0];
    const to = days[days.length - 1];
    setCalLoading(true);
    setCalError(null);
    try {
      const res = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, ...login, from, to }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) throw new Error(data.error || `실패 (${res.status})`);
      askedRef.current = new Set();
      setCalLoaded((prev) => ({
        ...prev,
        [provider]: {
          events: (data.events || []) as CalEvent[],
          range: `${from.slice(5).replace("-", ".")} ~ ${to.slice(5).replace("-", ".")}`,
          calendars: Number(data.calendars) || 0,
          received: Number(data.received) || 0,
        },
      }));
      return true;
    } catch (e) {
      setCalError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setCalLoading(false);
    }
  }

  // 한 캘린더의 일정만 뺀다. 다른 캘린더에도 있는 일정을 골라 둔 것은 그대로 둔다.
  function dropCalendar(provider: CalProvider) {
    const next = { ...calLoaded };
    delete next[provider];
    const left = new Set((mergeCalendars(next) || []).map(calKey));
    setCalLoaded(next);
    setCalPick((prev) => Object.fromEntries(Object.entries(prev).filter(([, k]) => k === "" || k.startsWith("rec:") || left.has(k))));
  }

  // 후보 일정 중 한글·중국어 제목/장소 → AI 로 영어 이름 받기 (일정을 불러오면 자동)
  function calForeignTexts(list: Payload[]): string[] {
    const out = new Set<string>();
    for (const p of list) {
      for (const e of calCandidates(p)) {
        if (e.title && !isEnglish(e.title) && !calNames[e.title]) out.add(e.title);
        const loc = e.location.trim();
        if (loc && !isOnlineLocation(loc) && !isEnglish(loc) && !calNames[loc]) out.add(loc);
      }
    }
    return [...out];
  }
  async function translateCalendar(texts: string[]) {
    setCalTranslating(true);
    setCalError(null);
    try {
      const names = await toEnglish(texts, "calendar");
      setCalNames((prev) => ({ ...prev, ...names }));
    } catch (e) {
      setCalError(e instanceof Error ? e.message : String(e));
    } finally {
      setCalTranslating(false);
    }
  }

  function finalizeRows(): Payload[] {
    // 휴리스틱 질문: 추정 매칭된 원결제(paymentId)에 대한 결정.
    const heuristicByPayment = new Map<number, CancelQuestion>();
    const orphans: CancelQuestion[] = [];
    for (const q of cancelQuestions) {
      if (q.kind === "heuristic" && q.paymentId !== undefined)
        heuristicByPayment.set(q.paymentId, q);
      else if (q.kind === "orphan") orphans.push(q);
    }

    const out: Payload[] = [];
    for (const r of rows || []) {
      if (!inMonth(r.date)) continue; // '○월만 남기기'로 뺀 다른 달 결제
      if (removedIds.includes(r.id)) continue; // 검토 화면에서 삭제한 항목
      const base: Payload = {
        id: r.id,
        source: r.source,
        date: r.date,
        merchant: r.merchant,
        amount: r.amount,
        currency: r.currency,
        category: r.category,
        approval: r.approval,
      };
      base.description = descFor(base);

      // 자동 부분취소가 반영된 결제: 금액은 이미 순액, 구매+취소 영수증을 함께 붙인다.
      if (r.cancelAmount && r.cancelAmount > 0) {
        out.push({ ...base, cancel: { amount: r.cancelAmount } });
        continue;
      }

      // 휴리스틱 추정으로 취소가 의심되는 결제
      const hq = heuristicByPayment.get(r.id);
      if (hq) {
        const choice = cancelChoice[hq.id] || "full";
        if (choice === "full") continue; // 전액취소로 보고 제외
        // "separate" -> 원래 금액 그대로 유지
      }

      out.push(base);
    }

    // 고아 환불: 사용자가 '음수로 포함'을 선택한 건만 음수 금액 행으로 추가
    for (const q of orphans) {
      if (!inMonth(q.cancelDate)) continue;
      if ((cancelChoice[q.id] || "exclude") === "include") {
        out.push({
          date: q.cancelDate || "",
          merchant: q.merchant,
          amount: -Math.abs(q.cancelAmount),
          currency: "KRW",
          category: UNCLASSIFIED,
          approval: "",
        });
      }
    }

    return out;
  }

  async function download(by: string = userName.trim(), emp: string = empNo) {
    if (!rows) return;
    setDownloading(true);
    setError(null);
    setDone(false);
    try {
      const payload = finalizeRows();
      // 영수증이 있으면 먼저 분석해(대개 최종 검토에서 이미 끝나 있음) 인식 결과를
      // 사용 통계에 함께 남긴다. 숫자만 보내고 영수증 내용은 보내지 않는다.
      const hasReceiptFiles = mode !== "excel" && receiptFiles.length > 0;
      const rc = hasReceiptFiles ? await ensureReceiptsParsed() : null;
      const receipt = rc ? receiptStats(payload, applySplit(rc.parsed, splitDocs)) : undefined;
      setProgress("엑셀 양식 생성 중…");
      // 영수증 PDF는 서버로 올리지 않고(4.5MB 한도) 브라우저에서 직접
      // 잘라 정렬한 뒤, 서버가 만든 엑셀 ZIP 에 합친다.
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 실험실 통신비 행과 출장 일비 행은 맨 뒤에 붙여 각 엑셀 맨 아래로 간다(영수증 매칭에는 넣지 않음).
        body: JSON.stringify({
          rows: [...payload, ...phoneRows, ...extraTravelRows],
          empNo: emp,
          batchId,
          receipt,
          by,
          mode,
          device: getDeviceId(),
          calendar: calProviders.join(","),
        }),
      });
      if (!res.ok) {
        let msg = `Failed (${res.status})`;
        try {
          const data = await readJsonSafe(res);
          msg = data?.error || msg;
        } catch (e: any) {
          msg = e?.message || msg;
        }
        throw new Error(msg);
      }
      let blob = await res.blob();
      if (rc) {
        setProgress("영수증 PDF 자르기·정렬 중…");
        blob = await attachReceiptsToZip(blob, payload, rc.bytes, applySplit(rc.parsed, splitDocs), stampMode);
      }
      if (phoneReady.length > 0) {
        setProgress("통신비·하이패스 영수증 붙이는 중…");
        // 엑셀 행 순서와 같게: Expense 쪽(통신비)과 Travel 쪽(하이패스)을 각 PDF 맨 뒤에
        for (const travel of [false, true]) {
          const list = phoneReady.filter((p) => isTravelCategory(p.category) === travel);
          // 엑셀 순번: 카드 결제 행들 다음부터 차례로
          const base = payload.filter((p) => isTravelCategory(p.category) === travel).length;
          // 로밍 행은 따로 서류가 없고 같은 요금 명세서가 증빙이므로 번호를 함께 찍는다
          const billOf = (p: PhoneItem) => (p.description || "").split(" - ").slice(1).join(" - ");
          const files = list.flatMap((p, i) => {
            if (!p.file) return [];
            const shared = list.flatMap((q, j) =>
              p.auto && q.auto && !q.file && billOf(q) && billOf(q) === billOf(p) ? [base + j + 1] : [],
            );
            return [{ file: p.file, nos: [base + i + 1, ...shared], label: stampLabel({ date: p.date, amount: itemAmount(p), currency: p.currency }) }];
          });
          if (files.length === 0) continue;
          blob = await appendExtraReceipts(
            blob,
            files,
            `${travel ? "하이패스" : "통신비"} ${list.length}행을 ${travel ? "Travel" : "Expense"} 엑셀 맨 아래와 ${travel ? "Travel" : "Expense"}_Receipts.pdf 맨 뒤에 추가했습니다.`,
            travel ? "Travel_Receipts.pdf" : "Expense_Receipts.pdf",
            stampMode,
          );
        }
      }
      if (fuel) {
        setProgress("Car Allowance 엑셀 만드는 중…");
        const [{ buildCarAllowance }, { default: JSZip }] = await Promise.all([
          import("@/lib/carAllowanceExcel"),
          import("jszip"),
        ]);
        const zip = await JSZip.loadAsync(blob);
        zip.file("Car_Allowance.xlsx", await buildCarAllowance(carReady, carName));
        blob = await zip.generateAsync({ type: "blob" });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "expense_claims.zip";
      a.click();
      URL.revokeObjectURL(url);
      // 이번에 직접 고친 영어 Description 은 다음에 같은 가맹점에서 제안한다.
      let memory = loadDescMemory();
      for (const row of payload) {
        const edited = row.id !== undefined ? descEdits[row.id]?.trim() : "";
        if (edited && isEnglish(edited)) memory = rememberDesc(memory, row.merchant, edited);
      }
      saveDescMemory(memory);
      setDescMemory(memory);
      setDone(true);
    } catch (err: any) {
      setError(err?.message || "Download failed");
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  }

  const remainingReview = (rows || []).filter((r) => r.needsReview).length;
  const remainingAi = aiRows.length;
  // 검토 화면 "확인 필요" 칸에 보여 줄 항목 수 (취소 확인 + 분류 확인 + AI 확인)
  const needCount = cancelQuestions.length + reviewRows.length + aiRows.length;

  // 최종 검토: 실제로 엑셀에 들어갈 행(취소 선택 반영)을 Expense / Travel 로 나눈다.
  const finalPayload = finalOpen ? finalizeRows() : [];
  const finalExpense = finalPayload.filter((p) => !isTravelCategory(p.category));
  const finalTravel = finalPayload.filter((p) => isTravelCategory(p.category));
  // 다른 달이라 뺀 결제 수 (취소·환불 제외 건수와 따로 센다)
  const monthExcluded = monthOnly ? (rows || []).filter((r) => !inMonth(r.date)).length : 0;
  const removedRows = (rows || []).filter((r) => removedIds.includes(r.id) && inMonth(r.date));
  const finalExcluded =
    (rows || []).length -
    monthExcluded -
    removedRows.length -
    finalPayload.filter((p) => p.id !== undefined).length;
  const finalUnclassified = finalPayload.filter(
    (p) => !VALID_CATEGORIES.has(p.category),
  ).length;
  // 합계는 원화 행만 더한다 (현지 통화로 넣은 영수증은 따로 표시)
  const sumAmount = (list: Payload[]) =>
    list.reduce((s, p) => s + ((p.currency || "KRW") === "KRW" ? p.amount || 0 : 0), 0);
  // 원화 합계 + 외화 합계 (예: "120,000원 + 18,600 CNY")
  const sumLabel = (list: Payload[]) => {
    const fx = new Map<string, number>();
    for (const p of list) {
      const c = p.currency || "KRW";
      if (c !== "KRW") fx.set(c, Math.round(((fx.get(c) || 0) + (p.amount || 0)) * 100) / 100);
    }
    return [`${fmt(sumAmount(list))}원`, ...[...fx].map(([c, n]) => `${fmt(n)} ${c}`)].join(" + ");
  };

  // ---- 제출 전 점검 · AI와 대화 ----
  const rowTitle = (p: Payload) => `${descDate(p.date).slice(5)} ${p.merchant || "(가맹점명 없음)"} ${money(p.amount, p.currency)}`;
  const rowSig = (p: Payload) => `${p.id}|${p.category}|${p.description}`;
  // 원본 행이 있는 결제만 (취소·환불 줄은 고칠 수 없다)
  const editable = finalPayload.filter((p) => p.id !== undefined);
  const aiRowsOf = () =>
    editable.map((p) => ({
      date: descDate(p.date),
      time: rowById.get(p.id as number)?.time || "",
      merchant: p.merchant,
      amount: p.amount,
      currency: p.currency || "KRW",
      category: p.category,
      description: p.description || "",
      mine: descEdits[p.id as number] !== undefined, // 사용자가 정한 문장
      check: !!(rowById.get(p.id as number)?.needsReview || rowById.get(p.id as number)?.aiCheck), // 확인 필요
    }));
  function checkIssues() {
    const list: CheckRow[] = finalPayload.map((p) => {
      const at = p.id !== undefined ? placeById.get(p.id) : undefined;
      const m = at && receiptMatch ? receiptMatch[at.group] : null;
      return {
        ...payOf(p),
        merchant: p.merchant,
        category: p.category,
        description: p.description || "",
        approval: p.approval,
        classified: VALID_CATEGORIES.has(p.category),
        receipt: !m || !at ? null : !m.rowHalves[at.index] ? "missing" : m.rowByName[at.index] ? "check" : "ok",
        plain: !/\b(with|for)\b/i.test(p.description || ""),
      };
    });
    const iso = (d: string) => descDate(d).replace(/\./g, "-");
    let [from, to] = [iso(monthInfo.from), iso(monthInfo.to)];
    if (monthOnly) [from, to] = [`${monthOnly.replace(".", "-")}-01`, `${monthOnly.replace(".", "-")}-31`];
    return ruleIssues(list, recItems, { from, to }).filter((x) => !checkOk.includes(x.key));
  }
  const nowSig = new Set(editable.map(rowSig));
  // 고쳤거나 뺀 줄, 괜찮다고 한 줄은 목록에서 사라진다
  const aiLeft = (list: AiIssue[]) => list.filter((x) => nowSig.has(x.key) && !checkOk.includes(x.key));
  async function startCheck() {
    const run = ++checkRun.current;
    const proceed = () => {
      checkRun.current++;
      setCheck(null);
      onDownloadClick();
    };
    const clean = checkIssues().length === 0;
    const sig = editable.map(rowSig).join("\n") + recItems.map((x) => x.id).join();
    const show = (ai: "done" | "failed", issues: AiIssue[]) =>
      clean && aiLeft(issues).length === 0 ? proceed() : setCheck({ ai, issues });
    if (editable.length === 0) return show("done", []);
    if (aiChecked.current?.sig === sig) return show("done", aiChecked.current.issues);
    setCheck({ ai: "loading", issues: [] });
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 40_000);
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: aiRowsOf(),
          notes: recItems.filter((x) => !x.unsure).map((x) => ({ date: x.date, text: x.text, amount: x.amount })),
        }),
        signal: stop.signal,
      });
      const data = await readJsonSafe(res);
      if (!res.ok) throw new Error(data.error);
      const issues: AiIssue[] = (data.issues || []).map(
        (x: { i: number; reason: string; category: string; description: string }) => ({
          key: rowSig(editable[x.i]),
          id: editable[x.i].id as number,
          title: rowTitle(editable[x.i]),
          reason: x.reason,
          category: x.category,
          description: x.description,
        }),
      );
      aiChecked.current = { sig, issues };
      if (run === checkRun.current) show("done", issues);
    } catch {
      if (run === checkRun.current) show("failed", []); // AI 가 안 되어도 다운로드는 막지 않는다
    } finally {
      clearTimeout(timer);
    }
  }
  function closeCheck() {
    checkRun.current++;
    setCheck(null);
  }
  function seeRow(id: number) {
    closeCheck();
    if (receiptMatch) setPreviewId(id);
    setTimeout(() => {
      const el = document.getElementById(`pay-${id}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.animate([{ background: T.warningBg }, { background: "transparent" }], 2500);
    }, 50);
  }
  function applyEdits(list: { id: number; category: string; description: string; remove?: boolean }[]) {
    for (const x of list) if (x.category) setRowsCategory([x.id], x.category);
    setDescEdits((prev) => ({ ...prev, ...Object.fromEntries(list.filter((x) => x.description).map((x) => [x.id, x.description])) }));
    const gone = list.filter((x) => x.remove).map((x) => x.id);
    if (gone.length > 0) setRemovedIds((prev) => [...prev, ...gone]);
  }
  // 답을 기다리는 동안 화면이 바뀔 수 있으므로, 적용할 때는 늘 지금 값을 본다
  const live = useRef({ rows: editable, edits: descEdits, chat, trips, removed: removedIds });
  live.current = { rows: editable, edits: descEdits, chat, trips, removed: removedIds };
  // AI 가 '다운로드'를 부탁하면 고친 내용이 화면에 반영된 뒤 점검 창을 연다
  const [chatDownload, setChatDownload] = useState(false);
  useEffect(() => {
    if (!chatDownload) return;
    setChatDownload(false);
    void startCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatDownload]);

  const chatBusy = chat.some((m) => m.busy);
  async function sendChat(text: string) {
    setSide("records");
    // 긴 글은 메모나 메일을 붙여 넣은 것: 시키는 말로 듣지 않고 자료로만 읽는다
    if (text.length > 1200 || text.split("\n").length > 15) return void addRecord(text);
    const run = chatRun.current;
    const sent = editable;
    const sentRemoved = removedRows;
    const reply: ChatMsg = { id: chatId(), who: "ai", text: "", busy: true };
    setChat((prev) => [...prev, { id: chatId(), who: "me", text }, reply]);
    const finish = (x: Partial<ChatMsg>) =>
      setChat((prev) => prev.map((m) => (m.id === reply.id ? { ...m, busy: false, ...x } : m)));
    const iso = (d: string) => descDate(d).replace(/\./g, "-");
    const byCategory = new Map<string, Payload[]>();
    for (const p of finalPayload) byCategory.set(p.category, [...(byCategory.get(p.category) || []), p]);
    const totals = [
      `전체 ${finalPayload.length}건 ${sumLabel(finalPayload)}`,
      `Expense ${finalExpense.length}건 ${sumLabel(finalExpense)}`,
      `Travel ${finalTravel.length}건 ${sumLabel(finalTravel)}`,
      ...[...byCategory].map(([c, l]) => `${CATEGORY_KO[c as Category] || c} ${l.length}건 ${sumLabel(l)}`),
    ];
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          rows: aiRowsOf(),
          totals,
          notes: recItems.map((x) => ({ date: x.date, text: x.text })),
          trips: trips.map((t) => ({ start: t.start, end: t.end, country: t.abroad?.country || "" })),
          removed: removedRows.map((r) => ({ date: descDate(r.date), merchant: r.merchant, amount: r.amount, currency: r.currency || "KRW" })),
          name: userName,
          empNo,
          stamp: stampMode,
          history: chat
            .filter((m) => m.text || m.changes?.length)
            .slice(-6)
            .map((m) => ({
              who: m.who,
              text: [
                m.changes?.length &&
                  `${m.undone ? "(되돌림) " : ""}고침: ${m.changes.map((c) => `${c.title} → ${c.remove ? "빼기" : c.lines.map((l) => l.after).join(", ")}`).join("; ")}`,
                m.text,
              ]
                .filter(Boolean)
                .join("\n"),
            })),
          today: new Date().toLocaleDateString("sv-SE"),
          from: iso(monthInfo.from),
          to: iso(monthInfo.to),
        }),
      });
      const data = await readJsonSafe(res);
      if (run !== chatRun.current) return;
      if (!res.ok) throw new Error(data.error || `실패 (${res.status})`);
      if (data.undo) {
        const lastDone = [...live.current.chat].reverse().find((m) => (m.changes?.length || m.trips?.length || m.done?.length) && !m.undone);
        if (lastDone) undoChat(lastDone.id);
        return finish({
          text: lastDone
            ? `마지막에 고친 것을 되돌렸어요: ${[...(lastDone.changes || []).map((c) => c.title), ...(lastDone.trips || []).map((t) => t.label), ...(lastDone.done || [])][0]}${(lastDone.changes?.length || 0) + (lastDone.trips?.length || 0) + (lastDone.done?.length || 0) > 1 ? ` 외 ${(lastDone.changes?.length || 0) + (lastDone.trips?.length || 0) + (lastDone.done?.length || 0) - 1}건` : ""}`
            : "되돌릴 것이 없어요.",
        });
      }
      const ko = (c: string) => CATEGORY_KO[c as Category] || c;
      const changes = (data.changes || []).flatMap(
        (x: { i: number; description: string; category: string; remove: boolean }): ChatChange[] => {
          const p = live.current.rows.find((q) => q.id === sent[x.i]?.id);
          if (!p) return []; // 그사이 사라진 결제
          const text = x.description && !x.remove ? withRowDate(x.description, p.date) : "";
          const description = text === p.description ? "" : text;
          const category = x.remove || x.category === p.category ? "" : x.category;
          if (!x.remove && !description && !category) return [];
          return [
            {
              id: p.id as number,
              title: rowTitle(p),
              description,
              category,
              remove: x.remove,
              prevEdit: live.current.edits[p.id as number],
              prevCategory: p.category,
              lines: [
                ...(category ? [{ label: "분류", before: ko(p.category), after: ko(category) }] : []),
                ...(description ? [{ label: "Description", before: p.description || "", after: description }] : []),
              ],
            },
          ];
        },
      );
      applyEdits(changes);
      // 출장 일비: 국내는 날짜만, 해외는 나라와 원화 금액까지 말했을 때만 넣는다. 이미 있는 날짜는 건너뛴다.
      const have = live.current.trips;
      const domesticDays = new Set(tripDays(have.filter((t) => !t.abroad)));
      const addTrips: NonNullable<ChatMsg["trips"]> = [];
      for (const t of (data.trips || []) as { start: string; end: string; abroad: boolean; country: string; krw: number | null }[]) {
        const days = tripDays([{ start: t.start, end: t.end }]);
        const label = daysLabel(days);
        if (!t.abroad) {
          if (days.every((d) => domesticDays.has(d))) continue;
          days.forEach((d) => domesticDays.add(d));
          addTrips.push({ start: t.start, end: t.end, label: `${label} · 국내 ${days.length}일 × 60,000원 = ${fmt(days.length * 60_000)}원` });
        } else if (t.country && t.krw) {
          if (have.some((x) => x.abroad && x.start === t.start && x.end === t.end)) continue;
          addTrips.push({
            start: t.start,
            end: t.end,
            abroad: { country: t.country, krw: t.krw },
            label: `🌏 ${t.country} ${label} · ${fmt(t.krw)}원`,
          });
        }
      }
      // 그 밖의 행동: 다시 넣기, 확인 완료, 자차 출장, 통신비·하이패스, 설정, 다운로드
      const done: string[] = [];
      const revert: ChatRevert = {};
      const newCars: CarTrip[] = [];
      const newPhones: PhoneItem[] = [];
      const titleOf = (r: { date: string; merchant: string; amount: number; currency?: string }) =>
        `${descDate(r.date).slice(5)} ${r.merchant || "(가맹점명 없음)"} ${money(r.amount, r.currency)}`;
      for (const a of (data.actions || []) as any[]) {
        if (a.type === "restore") {
          const r = sentRemoved[a.r];
          if (!r || !live.current.removed.includes(r.id) || revert.restored?.includes(r.id)) continue;
          (revert.restored ||= []).push(r.id);
          done.push(`↩ 다시 넣음: ${titleOf(r)}`);
        } else if (a.type === "ok") {
          const p = sent[a.i];
          const r = p && rowById.get(p.id as number);
          if (!r || !(r.needsReview || r.aiCheck)) continue;
          (revert.ok ||= []).push({ id: r.id, needsReview: r.needsReview, aiCheck: r.aiCheck });
          done.push(`👍 확인 완료: ${titleOf(r)}`);
        } else if (a.type === "car") {
          const en: string[] = a.placesEn;
          const middle = [...new Set(en.slice(1).filter((n) => n !== en[0]))];
          const legs = (a.km as (number | null)[]).map((k) =>
            k ? { meters: Math.round(k * 1000), docMeters: Math.round(k * 1000) } : { meters: null },
          );
          const trip: CarTrip = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            src: `chat:${reply.id}`,
            start: a.start,
            end: a.end,
            purpose: a.purpose,
            route: en.join("->").slice(0, 200),
            visits: (middle.length ? middle : en.slice(1)).join(", ").slice(0, 300),
            places: (a.places as string[]).map((name) => ({ name })),
            legs,
            mails: [],
          };
          newCars.push(trip);
          const km = (a.km as (number | null)[]).every((k) => k) ? (a.km as number[]).reduce((s, k) => s + Math.floor(k), 0) : null;
          done.push(
            `🚗 자차 출장 ${dayLabel(a.start, a.end)} ${(a.places as string[]).join(" → ")}` +
              (km !== null ? ` · ${fmt(km)}km × 450원 = ${fmt(km * 450)}원` : " · 거리는 지도에서 찾아 넣어요") +
              " (승인 메일과 지도 캡처는 자차 출장 창에서 넣어 주세요)",
          );
        } else if (a.type === "phone" || a.type === "toll") {
          const toll = a.type === "toll";
          newPhones.push({
            key: chatId(),
            file: null,
            date: a.date,
            merchant: a.merchant || (toll ? "하이패스" : "통신비"),
            amount: String(a.amount),
            currency: "KRW",
            category: toll ? TOLL_CATEGORY : PHONE_CATEGORY,
          });
          done.push(`${toll ? "🛣️ 하이패스" : "📱 통신비"} ${descDate(a.date).slice(5)} ${fmt(a.amount)}원 (영수증 파일은 통신비·하이패스 칸에서 붙여 주세요)`);
        } else if (a.type === "stamp" && a.mode !== stampMode && revert.stamp === undefined) {
          revert.stamp = stampMode;
          setStampMode(a.mode);
          done.push(`🧾 영수증 표시: ${{ none: "없음", row: "줄 번호", date: "날짜·금액" }[a.mode as StampMode]}`);
        } else if (a.type === "name" && a.value !== userName && revert.name === undefined) {
          revert.name = userName;
          setUserName(a.value);
          done.push(`이름: ${a.value}`);
        } else if (a.type === "empNo" && a.value !== empNo && revert.empNo === undefined) {
          revert.empNo = empNo;
          saveEmpNo(a.value);
          done.push(`사번: ${a.value}`);
        } else if (a.type === "download") {
          if (cannotDownload) done.push("⏳ 아직 다운로드할 수 없어요. 처리 중인 일이 끝나면 다시 말해 주세요.");
          else setChatDownload(true);
        }
      }
      if (revert.restored) setRemovedIds((prev) => prev.filter((i) => !revert.restored!.includes(i)));
      if (revert.ok) {
        const ids = new Set(revert.ok.map((x) => x.id));
        setRows((prev) => (prev || []).map((r) => (ids.has(r.id) ? { ...r, needsReview: false, aiCheck: false } : r)));
      }
      if (newPhones.length > 0) {
        revert.phoneKeys = newPhones.map((p) => p.key);
        setPhoneItems((prev) => [...prev, ...newPhones]);
      }
      if (newCars.length > 0) {
        revert.carIds = newCars.map((t) => t.id);
        setCarTrips((prev) => [...prev, ...newCars]);
        // 장소를 지도에서 찾고, 말하지 않은 거리는 지도 거리로 채운다
        void resolveTrips(
          newCars,
          (id, f) => setCarTrips((prev) => prev.map((t) => (t.id === id ? f(t) : t))),
          setCarStatus,
        ).then((res) => {
          setCarStatus(null);
          if (res.notFound.length || res.error)
            say(
              `자차 출장의 장소 일부를 지도에서 찾지 못했어요${res.notFound.length ? `: ${res.notFound.join(", ")}` : ""}. 자차 출장 창에서 고쳐 주세요.`,
            );
        });
      }
      if (addTrips.length > 0) setTrips((prev) => [...prev, ...addTrips.map(({ start, end, abroad }) => (abroad ? { start, end, abroad } : { start, end }))]);
      // 결제와 맞지 않는 이야기는 기억해 두고, 나중에 영수증이 들어오면 짝짓는다
      const events = (data.events || []) as Omit<RecItem, "id" | "unsure">[];
      const squash = (t: string) => t.replace(/\s/g, "");
      if (events.length > 0) {
        setRecFiles((prev) => [
          {
            id: reply.id,
            key: `c:${reply.id}`,
            name: `말한 내용 “${text.replace(/\s+/g, " ").slice(0, 18)}”`,
            file: null,
            status: "done",
            note: "",
            items: events.map((e) => ({
              ...e,
              id: chatId(),
              unsure: !e.quote || !squash(text).includes(squash(e.quote)),
            })),
            approval: false,
            kind: "record",
          },
          ...prev,
        ]);
        setRecNew(reply.id);
      }
      finish({
        logId: data.logId,
        changes,
        trips: addTrips,
        done,
        revert,
        fileId: events.length > 0 ? reply.id : undefined,
        text:
          data.reply ||
          (changes.length + events.length + addTrips.length + done.length > 0 || data.actions?.some((a: { type: string }) => a.type === "download")
            ? ""
            : data.changes?.length
              ? "이미 그렇게 되어 있어요."
              : data.trips?.length
                ? "이미 등록된 출장이에요."
              : "바꿀 결제를 찾지 못했어요. 날짜나 가게 이름을 함께 말해 주세요."),
      });
    } catch (e) {
      if (run === chatRun.current) finish({ text: `⚠️ ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  // 그 말로 바꾼 것만 되돌린다. 그 뒤에 사용자가 다시 고친 줄은 건드리지 않는다.
  function undoChat(msgId: string) {
    const logId = live.current.chat.find((m) => m.id === msgId)?.logId;
    if (logId)
      void fetch("/api/chat/undone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: logId }),
      }).catch(() => undefined);
    const list = live.current.chat.find((m) => m.id === msgId)?.changes || [];
    setDescEdits((prev) => {
      const next = { ...prev };
      for (const c of list) {
        if (!c.description || next[c.id] !== c.description) continue;
        if (c.prevEdit === undefined) delete next[c.id];
        else next[c.id] = c.prevEdit;
      }
      return next;
    });
    for (const c of list) if (c.category && live.current.rows.find((p) => p.id === c.id)?.category === c.category) setRowsCategory([c.id], c.prevCategory);
    const removed = list.filter((c) => c.remove).map((c) => c.id);
    if (removed.length > 0) setRemovedIds((prev) => prev.filter((i) => !removed.includes(i)));
    const rv = live.current.chat.find((m) => m.id === msgId)?.revert;
    if (rv?.restored) setRemovedIds((prev) => [...prev, ...rv.restored!.filter((i) => !prev.includes(i))]);
    if (rv?.ok) {
      const back = new Map(rv.ok.map((x) => [x.id, x]));
      setRows((prev) =>
        (prev || []).map((r) => (back.has(r.id) ? { ...r, needsReview: !!back.get(r.id)!.needsReview, aiCheck: !!back.get(r.id)!.aiCheck } : r)),
      );
    }
    if (rv?.carIds) setCarTrips((prev) => prev.filter((t) => !rv.carIds!.includes(t.id)));
    if (rv?.phoneKeys) setPhoneItems((prev) => prev.filter((p) => !rv.phoneKeys!.includes(p.key)));
    if (rv?.stamp !== undefined) setStampMode(rv.stamp as StampMode);
    if (rv?.name !== undefined) setUserName(rv.name);
    if (rv?.empNo !== undefined) saveEmpNo(rv.empNo);
    const added = live.current.chat.find((m) => m.id === msgId)?.trips || [];
    if (added.length > 0)
      setTrips((prev) => {
        const left = [...prev];
        for (const a of added) {
          const i = left.findIndex((x) => x.start === a.start && x.end === a.end && !!x.abroad === !!a.abroad);
          if (i >= 0) left.splice(i, 1);
        }
        return left;
      });
    setChat((prev) => prev.map((m) => (m.id === msgId ? { ...m, undone: true } : m)));
  }

  // 영어 변환 중이거나 남은 항목이 하나도 없으면 다운로드를 잠깐 막는다.
  const cannotDownload =
    downloading || receiptLoading || calTranslating || descBusy !== null || finalPayload.length + phoneRows.length + extraTravelRows.length === 0;

  // 일정을 불러오면 한글·중국어 제목·장소는 자동으로 영어로 바꾼다 (같은 글은 한 번만 요청).
  const calNeed = calEvents && finalOpen ? calForeignTexts(finalPayload) : [];
  const calNeedKey = calNeed.join("\n");
  useEffect(() => {
    const fresh = calNeed.filter((t) => !askedRef.current.has(t));
    if (fresh.length === 0) return;
    fresh.forEach((t) => askedRef.current.add(t));
    translateCalendar(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calNeedKey]);

  // 영수증 매칭 미리보기: 다운로드 때(attachReceiptsToZip)와 같은 순서·규칙으로 매칭한다.
  const hasReceipts = mode !== "excel" && receiptFiles.length > 0;
  const toMeta = (list: Payload[]): RowMeta[] =>
    list.map((p) => ({
      approval: p.approval || "",
      merchant: p.merchant,
      amount: receiptAmount(p),
      date: p.date,
      cancel: p.cancel,
    }));
  const receiptMatch =
    finalOpen && hasReceipts && receiptParsed && receiptParsed.receipts.length > 0
      ? matchReceipts(
          toMeta(finalExpense),
          toMeta(finalTravel),
          applySplit(receiptParsed, splitDocs).receipts,
        )
      : null;
  // 남은 영수증 나누기: 취소 영수증이거나 같은 가게·같은 금액의 취소 영수증과 짝인 결제
  // → 전액 환불로 결제와 환불이 서로 없어진 것 (안내만). 나머지는 '사용하기'로 행에 넣을 수 있다.
  const leftoverAll = receiptMatch?.leftover || [];
  // 같은 결제로 묶인 서류: 대표 서류 + 함께 붙는 서류들
  const docGroups = (() => {
    if (!receiptParsed) return [];
    const list = applySplit(receiptParsed, splitDocs).receipts;
    const byId = new Map(list.map((r) => [docIdOf(r), r]));
    const m = new Map<string, typeof list>();
    for (const r of list) if (r.partOf) m.set(r.partOf, [...(m.get(r.partOf) || []), r]);
    return [...m.entries()]
      .filter(([id]) => byId.has(id))
      .map(([id, members]) => ({ id, main: byId.get(id)!, members }));
  })();
  function splitGroup(g: (typeof docGroups)[number]) {
    setSplitDocs((prev) => [...prev, g.id]);
    // 같은 세금계산서 사본(서류 번호·금액이 같은 것)은 한 번만 넣는다
    const seen = new Set<string>();
    for (const r of g.members) {
      const k = `${r.approval}|${r.amount}|${r.amountCurrency || ""}`;
      if (r.approval && seen.has(k)) continue;
      seen.add(k);
      addLeftoverReceipt(r);
    }
  }
  // 다른 쪽에만 있던 건 중 '사용하기'로 이미 행에 넣은 것은 안내에서 뺀다
  const otherOnlyLeft = (sourceInfo?.otherOnly || []).filter(
    (o) =>
      !(rows || []).some(
        (r) => r.date === o.date && Math.round(r.amount) === Math.abs(Math.round(o.amount)) && r.source === "manual",
      ),
  );
  const refundKey = (x: { merchant: string; amount: number }) =>
    `${normalizeMerchant(x.merchant || "")}|${Math.round(x.amount)}`;
  const canceledKeys = new Set(leftoverAll.filter((x) => x.canceled).map(refundKey));
  const leftoverRefund = leftoverAll.filter((x) => x.canceled || canceledKeys.has(refundKey(x)));
  const leftoverOther = leftoverAll.filter((x) => !leftoverRefund.includes(x));

  const receiptMissing = receiptMatch
    ? receiptMatch.expense.missingRows + receiptMatch.travel.missingRows
    : 0;

  // 승인번호가 아니라 가게 이름으로 맞춰서 사용자가 확인해야 하는 줄 수
  const receiptToCheck = receiptMatch
    ? [...receiptMatch.expense.rowByName, ...receiptMatch.travel.rowByName].filter(Boolean).length
    : 0;

  // 행 id → 엑셀 위치(Expense/Travel 몇 번째)와 붙을 영수증 조각
  const placeById = new Map<number, { group: "expense" | "travel"; index: number }>();
  finalExpense.forEach((p, i) => p.id !== undefined && placeById.set(p.id, { group: "expense", index: i }));
  finalTravel.forEach((p, i) => p.id !== undefined && placeById.set(p.id, { group: "travel", index: i }));
  const halvesOf = (id: number): Half[] | null => {
    const at = placeById.get(id);
    return at && receiptMatch ? receiptMatch[at.group].rowHalves[at.index] ?? null : null;
  };

  // 선택한 행에 붙을 영수증 조각들 (미리보기용)
  const previewHalves: Half[] | null = previewId !== null ? halvesOf(previewId) : null;
  const previewHalvesKey = previewHalves ? JSON.stringify(previewHalves) : "";

  // 검토 화면이 열리고 영수증이 있으면 첫 '확인 필요' 행(없으면 첫 행)을 미리보기한다.
  useEffect(() => {
    if (!finalOpen) {
      setPreviewId(null);
      return;
    }
    if (previewId === null && receiptMatch) {
      const first = [...reviewRows, ...aiRows][0]?.id ?? finalExpense[0]?.id ?? finalTravel[0]?.id;
      setPreviewId(first ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finalOpen, !!receiptMatch]);

  useEffect(() => {
    const bytes = receiptCache.current?.bytes;
    if (!previewHalves || !bytes) {
      setPreviewImgs(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    (async () => {
      try {
        const { renderReceiptPiece } = await import("@/lib/receiptPreview");
        const imgs: string[] = [];
        for (const h of previewHalves) imgs.push(await renderReceiptPiece(bytes, h));
        if (!cancelled) setPreviewImgs(imgs);
      } catch {
        if (!cancelled) setPreviewImgs(null);
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewHalvesKey]);

  // 좁은 화면(휴대폰)에서는 최종 검토를 한 줄로 쌓는다.
  const [narrow, setNarrow] = useState(false);
  const [tiny, setTiny] = useState(false); // 휴대폰 폭: 카드 여백을 줄인다
  useEffect(() => {
    const onResize = () => {
      setNarrow(window.innerWidth < 860);
      setTiny(window.innerWidth < 520);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  function showReceipt(id: number) {
    setPreviewId(id);
    setSide("receipt");
  }
  const calendarForm = (
    <div>
      {calProviders.map((c) => {
        const got = calLoaded[c]!;
        return (
          <div key={c} style={{ ...calDone, marginBottom: 8 }}>
            <div style={calDoneRow}>
              <span>
                ✅ <CalLogo p={c} />
                {CAL_LABEL[c]} {got.range} 일정 <b>{fmt(got.events.length)}건</b>
              </span>
              <button type="button" style={calLink} aria-label={`${CAL_LABEL[c]} 일정 빼기`} onClick={() => dropCalendar(c)}>
                빼기
              </button>
            </div>
            {got.events.length === 0 && (
              <div style={calErr}>
                결제 날짜에 해당하는 일정을 찾지 못했어요. (캘린더 {fmt(got.calendars)}개, 받은 일정 {fmt(got.received)}건)
              </div>
            )}
          </div>
        );
      })}
      {calEvents &&
        (() => {
          const all = [...finalExpense, ...finalTravel];
          const foreign = calForeignTexts(all);
          return (
            <div style={{ ...calDone, marginBottom: 12 }}>
              후보가 있는 결제 <b>{fmt(all.filter((p) => calCandidates(p).length > 0).length)}건</b> · 다른 캘린더도 더 불러올 수 있어요.
              {calTranslating && <div style={descNote}>한글·중국어 일정을 영어로 바꾸는 중…</div>}
              {!calTranslating && foreign.length > 0 && (
                <div style={calForeign}>
                  영어로 바꾸지 못한 일정 글자가 {fmt(foreign.length)}개 있어요.
                  <button type="button" style={calBtn} onClick={() => translateCalendar(foreign)}>
                    다시 시도
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      <CalendarConnect loading={calLoading} loaded={calProviders} onLoad={loadCalendar} onRemoved={dropCalendar} />
      {calError && <div style={calErr}>{calError}</div>}
    </div>
  );
  // 오른쪽 칸(좁은 화면에서는 위쪽): [영수증] [캘린더] [양광이] 탭
  const sideNow = side ?? (receiptMatch ? "receipt" : narrow ? "closed" : "records");
  function renderSide(compact: boolean) {
    const focusCal = recFocus ? calById.get(recFocus) : undefined;
    const reading = recFiles.some((f) => f.status === "reading");
    // 넣은 자료마다 몇 건에 채웠고 몇 건에 후보가 있는지
    const results: Record<string, { filled: number; maybe: number }> = {};
    if (recItems.length > 0)
      for (const p of editable) {
        const picked = descEdits[p.id as number] === undefined ? pickedKey(p) : "";
        const seen = new Set<string>();
        for (const c of suggestions(p)) {
          const f = c.rec && fileOf(c.rec);
          if (!f) continue;
          results[f.id] ||= { filled: 0, maybe: 0 };
          if (picked === c.key) {
            results[f.id].filled++;
            if (seen.has(f.id)) results[f.id].maybe--;
            seen.add(f.id);
          } else if (!seen.has(f.id)) {
            results[f.id].maybe++;
            seen.add(f.id);
          }
        }
      }
    const offers: ImportOffer[] = [];
    const legs = driveLeft.reduce((n, g) => n + g.legs.length, 0);
    if (legs > 0)
      offers.push({
        key: "drive",
        text: (
          <>
            🚗 자차 이동 <b>{fmt(legs)}건</b>(출장 {fmt(driveLeft.length)}건)을 찾았어요
          </>
        ),
        onOpen: openDriveImport,
      });
    const days = tripRows.filter((x) => !x.off).length;
    if (days > 0)
      offers.push({
        key: "trip",
        text: (
          <>
            🗓️ 출장으로 보이는 날짜 <b>{fmt(days)}건</b>을 찾았어요
          </>
        ),
        onOpen: () => setRecImport("trip"),
      });
    const tab = (key: "receipt" | "calendar" | "records", label: React.ReactNode) => (
      <button
        type="button"
        role="tab"
        aria-selected={sideNow === key}
        style={{ ...(sideNow === key ? sideTabOn : sideTab), ...(compact ? { padding: "10px 2px", fontSize: 13 } : null) }}
        // 좁은 화면에서는 한 번 더 누르면 접혀서 결제 목록이 넓게 보인다
        onClick={() => setSide(compact && sideNow === key ? "closed" : key)}
      >
        {label}
        {compact && (sideNow === key ? " ▴" : " ▾")}
      </button>
    );
    return (
      <div style={compact ? previewPanelCompact : previewPanel}>
        <div role="tablist" style={sideTabs}>
          {tab("receipt", "🧾 영수증")}
          {tab("calendar", `📅 캘린더${calLoading ? " …" : calEvents ? " ✓" : ""}`)}
          {tab(
            "records",
            <>
              <Yanggwang size={20} /> AI 양광이{reading || chatBusy ? " …" : ""}
            </>,
          )}
        </div>
        {sideNow === "receipt" &&
          (receiptMatch ? (
            renderPreview(compact)
          ) : (
            <div style={previewEmpty}>{receiptLoading ? "영수증을 분석하는 중…" : "올린 영수증이 없어요"}</div>
          ))}
        {/* 적던 ID 가 남도록 탭을 바꿔도 없애지 않는다 */}
        <div
          style={{
            ...(compact ? { ...previewBodyCompact, maxHeight: "24vh" } : previewBody),
            ...(sideNow === "calendar" ? null : { display: "none" }),
          }}
        >
          <div style={{ width: "100%" }}>
            <div style={{ ...calTitle, ...(compact ? { marginBottom: 8 } : null) }}>내 캘린더 연동하기</div>
            {!compact && <div style={calIntro}>일정을 불러오면 결제 시간에 맞는 일정으로 Description을 채워 드려요.</div>}
            {focusCal && (
              <div style={calFocusBox}>
                📅 {focusCal.start}
                {focusCal.allDay ? " (종일)" : ` ~ ${focusCal.end.slice(11)}`} · {focusCal.title}
                {focusCal.location ? ` · ${focusCal.location}` : ""}
              </div>
            )}
            {calendarForm}
          </div>
        </div>
        {/* 적던 글과 접고 편 상태가 남도록 탭을 바꿔도 없애지 않는다 */}
        <div
          style={{
            ...(compact ? { ...previewBodyCompact, maxHeight: "24vh" } : previewBody),
            ...(sideNow === "records" ? null : { display: "none" }),
          }}
        >
          <ChatPanel
            messages={chat}
            files={recFiles}
            results={results}
            focus={recFocus?.startsWith("rec:") ? recFocus.slice(4) : null}
            visible={sideNow === "records"}
            onUndo={undoChat}
            onSee={seeRow}
            offers={offers}
            onRemove={removeRecord}
            onAsReceipt={recordAsReceipt}
          />
        </div>
        <ChatInput busy={chatBusy} onSend={(t) => void sendChat(t)} onFiles={addRecordFiles} />
      </div>
    );
  }

  function renderPreview(compact: boolean) {
    const row = previewId !== null ? finalPayload.find((p) => p.id === previewId) : undefined;
    const at = previewId !== null ? placeById.get(previewId) : undefined;
    return (
      <>
        <div style={previewHead}>
          {row ? (
            <>
              {at && (
                <b style={{ color: at.group === "travel" ? T.travel : T.expense }}>
                  {at.group === "travel" ? "Travel" : "Expense"} {at.index + 1}
                </b>
              )}{" "}
              · {row.merchant || "(가맹점명 없음)"} · {money(row.amount, row.currency)}
            </>
          ) : (
            "왼쪽 목록에서 행을 누르면 영수증이 보여요"
          )}
        </div>
        <div style={compact ? previewBodyCompact : previewBody}>
          {row && !previewHalves && (
            <div style={previewEmpty}>이 항목에 맞는 영수증을 찾지 못했어요</div>
          )}
          {previewHalves && previewLoading && !previewImgs && (
            <div style={previewEmpty}>영수증 불러오는 중…</div>
          )}
          {previewHalves && previewImgs && (
            <div style={previewImgs.length > 1 ? previewPair : undefined}>
              {previewImgs.map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={i}
                  src={src}
                  alt={i === 0 ? "영수증" : "취소 영수증"}
                  style={previewImg}
                />
              ))}
            </div>
          )}
        </div>
      </>
    );
  }

  // 검토 팝업에서 같은 가맹점(결제대행사 제외)이 몇 건인지 — "함께 적용" 안내용
  const sameMerchantCount = new Map<string, number>();
  for (const x of [...reviewRows, ...aiRows]) {
    if (x.source === "gateway") continue;
    const k = normalizeMerchant(x.merchant);
    sameMerchantCount.set(k, (sameMerchantCount.get(k) || 0) + 1);
  }

  // 행 아래 Description 한 줄: 눌러서 고치기 + 캘린더 후보(📅) 고르기
  function renderDescLine(p: Payload) {
    const id = p.id as number;
    const value = descFor(p);
    const cands = suggestions(p);
    return (
      <div style={descWrap}>
        {descOpen === id ? (
          <input
            autoFocus
            style={descInput}
            value={value}
            maxLength={200}
            onChange={(e) => setDescEdits((prev) => ({ ...prev, [id]: e.target.value }))}
            onBlur={() => finishDescEdit(p)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        ) : (
          <div style={descRow}>
            <button type="button" style={descText} title="눌러서 고치기" onClick={() => setDescOpen(id)}>
              <span style={descLabel}>Description</span>
              {value || "(비어 있음)"}
            </button>
            <button
              type="button"
              style={descIcon}
              title="다른 문장으로 다시 만들기"
              aria-label="Description 다시 만들기"
              disabled={descBusy === id}
              onClick={() => regenerateDesc(p)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button type="button" style={descIcon} title="직접 고치기" aria-label="Description 고치기" onClick={() => setDescOpen(id)}>
              ✎
            </button>
          </div>
        )}
        {descBusy === id && <div style={descNote}>영어로 바꾸는 중…</div>}
        {descBusy !== id && value && !isEnglish(value) && <div style={descWarn}>⚠️ 영어로 고쳐 주세요</div>}
        {calPick[id] === undefined && descEdits[id] === undefined && pickedKey(p) && (
          <div style={calAutoNote}>
            {recAuto.has(id) ? "📄 넣은 자료로" : "📅 일정으로"} 자동 채웠어요. 아니면 파란 문장을 눌러 해제하세요.
          </div>
        )}
        {rememberedFor(descMemory, p.merchant)
          .filter((t) => withRowDate(t, p.date) !== value)
          .map((t) => (
            <div key={t} style={memoRow}>
              <button
                type="button"
                style={calChip}
                title="지난번에 직접 고친 문장을 이번 날짜로 넣어요"
                onClick={() => setDescEdits((prev) => ({ ...prev, [id]: withRowDate(t, p.date) }))}
              >
                📝 지난번: {t}
              </button>
              <button
                type="button"
                style={memoForget}
                title="이 문장 잊기"
                aria-label="기억한 문장 지우기"
                onClick={() => {
                  const next = forgetDesc(descMemory, p.merchant, t);
                  saveDescMemory(next);
                  setDescMemory(next);
                }}
              >
                ✕
              </button>
            </div>
          ))}
        {cands.length > 0 && (
          <div style={{ marginTop: 5, display: "grid", gap: 4 }}>
            {cands.map((c) => {
              const on = pickedKey(p) === c.key && descEdits[id] === undefined;
              const f = c.rec && fileOf(c.rec);
              return (
                <div key={c.key} style={sugRow}>
                  <button
                    type="button"
                    style={on ? sugOn : sugText}
                    title={on ? "눌러서 해제" : "눌러서 이 문장 쓰기"}
                    onClick={() => {
                      setDescEdits((prev) => {
                        const next = { ...prev };
                        delete next[id];
                        return next;
                      });
                      setDescVariant((prev) => ({ ...prev, [id]: 0 }));
                      // ""은 자동 채움도 끈 상태
                      setCalPick((prev) => ({ ...prev, [id]: on ? "" : c.key }));
                    }}
                  >
                    {on ? "✓ " : ""}
                    {c.text}
                  </button>
                  {f && f.id === recNew && <span style={sugNew}>새</span>}
                  {c.rec && f && (
                    <button
                      type="button"
                      style={sugSource}
                      title="원문 보기"
                      onClick={() => {
                        setSide("records");
                        setRecFocus(c.key);
                      }}
                    >
                      📄 {f.name}
                    </button>
                  )}
                  {c.cal && (
                    <button
                      type="button"
                      style={sugSource}
                      title={`${c.cal.title}${c.cal.location ? ` · ${c.cal.location}` : ""}`}
                      onClick={() => {
                        setSide("calendar");
                        setRecFocus(calKey(c.cal as CalEvent));
                      }}
                    >
                      📅{" "}
                      {c.cal.from.map((x) => (
                        <CalLogo key={x} p={x} size={14} />
                      ))}
                      {c.cal.from.map((x) => CAL_LABEL[x]).join("+")} · {c.cal.allDay ? "종일" : c.cal.start.slice(11)} {c.cal.title || "(제목 없음)"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  function renderFinalSection(
    label: string,
    list: Payload[],
    matched?: boolean[],
    group?: "expense" | "travel",
  ) {
    const byName = group && receiptMatch ? receiptMatch[group].rowByName : undefined;
    return (
      <div style={finalSection}>
        <div style={finalHeader}>
          <span style={{ color: group === "travel" ? T.travel : T.expense }}>{label}</span>
          <span>
            {fmt(list.length)}건 · <b>{sumLabel(list)}</b>
          </span>
        </div>
        {list.length === 0 && <div style={mutedText}>해당 항목 없음</div>}
        {list.map((p, i) => {
          const unclassified = !VALID_CATEGORIES.has(p.category);
          const selected = p.id !== undefined && previewId === p.id;
          const clickable = !!group && !!receiptMatch && p.id !== undefined;
          const pm = monthOf(p.date);
          const otherMonth = mixedMonths && !monthOnly && !!pm && pm !== monthInfo.main;
          return (
            <div
              key={p.id !== undefined ? "r" + p.id : "o" + i}
              id={p.id !== undefined ? `pay-${p.id}` : undefined}
              style={{
                ...(unclassified ? finalRowWarn : finalRow),
                ...(otherMonth && !unclassified ? finalRowOtherMonth : null),
                ...(clickable ? { cursor: "pointer" } : null),
                ...(selected ? finalRowSelected : null),
              }}
              onClick={clickable ? () => showReceipt(p.id as number) : undefined}
            >
              <div style={finalRowTop}>
                <span style={finalIdx}>{i + 1}</span>
                <span style={listDate}>{p.date || "날짜?"}</span>
                <span style={listMerchant}>
                  {p.merchant || "(가맹점명 없음)"}
                  {p.cancel ? " (부분취소 반영)" : ""}
                </span>
                <span style={listAmount}>{money(p.amount, p.currency)}</span>
                {p.id !== undefined && (
                  <button
                    type="button"
                    style={rowDelete}
                    title="이 항목 삭제 (엑셀에서 빠져요)"
                    aria-label="항목 삭제"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRemovedIds((prev) => [...prev, p.id as number]);
                      if (previewId === p.id) setPreviewId(null);
                    }}
                  >
                    삭제
                  </button>
                )}
              </div>
              {otherMonth && (
                <div style={otherMonthText}>
                  📅 {monthLabel(pm, monthInfo.withYear)} 결제 — 다른 달이에요
                </div>
              )}
              {matched && (
                <div style={!matched[i] ? receiptMissingText : byName?.[i] ? receiptCheck : receiptOk}>
                  {matched[i]
                    ? byName?.[i]
                      ? "⚠️ 영수증 확인 — 승인번호가 달라 가게 이름으로 맞췄어요. 눌러서 확인해 주세요"
                      : "🧾 영수증 매칭됨"
                    : "⚠️ 영수증 없음 — 영수증 PDF에서 이 항목은 빠져요"}
                </div>
              )}
              {p.id !== undefined ? (
                <div onClick={(e) => e.stopPropagation()}>
                  <CategoryPicker
                    size="sm"
                    value={p.category}
                    onChange={(v) => setRowCategory(p.id as number, v)}
                  />
                  {renderDescLine(p)}
                </div>
              ) : (
                <div style={mutedText}>환불(음수) 행 · {p.category}</div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // 검토 팝업의 분류 항목 한 줄(분류 확인 / AI 자동 분류 확인 공용).
  function renderCategoryItem(r: Row) {
    const isGateway = r.source === "gateway";
    const selected = !!receiptMatch && previewId === r.id;
    return (
      <div
        key={r.id}
        style={{
          ...reviewItem,
          ...(receiptMatch ? { cursor: "pointer" } : null),
          ...(selected ? reviewItemSelected : null),
        }}
        onClick={receiptMatch ? () => showReceipt(r.id) : undefined}
      >
        <div style={reviewInfo}>
          <div style={reviewMerchant}>{r.merchant || "(가맹점명 없음)"}</div>
          <div style={reviewMeta}>
            {r.date ? r.date + " " : ""}
            {r.time ? r.time + " · " : r.date ? "· " : ""}
            {fmt(r.amount)} {r.currency}
            {r.merchantCategory ? " · " + r.merchantCategory : ""}
            {r.isForeign ? " · 해외" : ""}
          </div>
          {r.aiCheck && (
            <div style={aiNote}>
              🤖 AI가 자동 분류했어요
              {r.confidence !== null
                ? ` (확신도 ${Math.round(r.confidence * 100)}%)`
                : ""}
              . 틀렸다면 아래에서 분류를 바꿔 주세요.
            </div>
          )}
          {isGateway && (
            <div style={gatewayNote}>
              🔍 {r.date || ""}
              {r.time ? " " + r.time : ""}에 결제한 내역입니다. 결제대행사(
              {r.merchant})만 표시되어 무엇을 결제했는지 알 수 없으니 직접
              분류해 주세요.
            </div>
          )}
          {!isGateway && r.suspectGateway && (
            <div style={gatewayNote}>
              💡 결제대행사(PG)일 수 있는 이름입니다. 맞다면 아래 '결제대행사'
              체크를 유지하세요.
            </div>
          )}
        </div>
        {r.needsManual && (
          <div style={manualBox}>
            <div style={manualLabel}>
              ✏️ 영수증에서 자동으로 읽지 못한 정보입니다. 직접 입력해 주세요.
            </div>
            <input
              style={manualInput}
              placeholder="가맹점명"
              defaultValue={r.merchant}
              onChange={(e) => setRowField(r.id, "merchant", e.target.value)}
            />
            <input
              style={manualInput}
              type="number"
              placeholder="금액"
              defaultValue={r.amount || ""}
              onChange={(e) => setRowField(r.id, "amount", e.target.value)}
            />
            <input
              style={manualInput}
              placeholder="날짜 (예: 2026.03.27)"
              defaultValue={r.date}
              onChange={(e) => setRowField(r.id, "date", e.target.value)}
            />
            <input
              style={manualInput}
              placeholder="시간 (예: 17:27)"
              defaultValue={r.time}
              onChange={(e) => setRowField(r.id, "time", e.target.value)}
            />
          </div>
        )}
        <CategoryPicker
          value={r.category}
          onChange={(v) => setReviewCategory(r, v)}
        />
        {!isGateway && (sameMerchantCount.get(normalizeMerchant(r.merchant)) || 0) > 1 && (
          <div style={sameHint}>
            같은 가맹점{" "}
            {sameMerchantCount.get(normalizeMerchant(r.merchant))}건 — 분류를 고르면
            함께 바뀌어요
          </div>
        )}
        {isGateway ? (
          <label style={learnRow}>
            <input type="checkbox" checked={false} disabled />
            <span style={learnTextOff}>결제대행 — 학습 불가 (매번 확인)</span>
          </label>
        ) : (
          <>
            <label style={learnRow}>
              <input
                type="checkbox"
                checked={!!gatewayChoice[r.id]}
                onChange={(e) => setGateway(r.id, e.target.checked)}
              />
              <span>
                이 가맹점은 결제대행사입니다 (다음부터 자동 인식·항상 확인)
              </span>
            </label>
            <label style={learnRow}>
              <input
                type="checkbox"
                checked={!gatewayChoice[r.id] && !!learnChoice[r.id]}
                disabled={!!gatewayChoice[r.id]}
                onChange={(e) => setLearn(r.id, e.target.checked)}
              />
              <span style={gatewayChoice[r.id] ? learnTextOff : undefined}>
                이 분류를 모두에게 저장 (다음부터 자동)
              </span>
            </label>
          </>
        )}
      </div>
    );
  }

  return (
    <main style={wrap}>
      <div style={tiny ? { ...card, padding: 20 } : card}>
        <header style={headerRow}>
          <h1 style={{ margin: 0 }} aria-label="Expense Tool">
            <Logo />
          </h1>
          <div style={{ position: "relative" }}>
            <button
              type="button"
              aria-label="메뉴"
              aria-expanded={menuOpen}
              style={menuOpen ? menuBtnOpen : menuBtn}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            {menuOpen && (
              <>
                <div style={menuBackdrop} onClick={() => setMenuOpen(false)} />
                <nav style={menuPanel}>
                  <a href="/guide" style={menuItem}>사용 설명서</a>
                  <a href="/learned" style={menuItem}>학습 데이터</a>
                  <a href="/stats" style={menuItem}>통계</a>
                  <a href="/changelog" style={menuItem}>
                    업데이트 <span style={menuVer}>v{APP_VERSION}</span>
                  </a>
                  <div style={menuBug}>
                    <div style={menuBugTitle}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/wechat.png" alt="" width={16} height={16} style={wechatIcon} />
                      버그·오류 제보
                    </div>
                    <div style={menuBugSub}>
                      {BUG_REPORT_NAME}
                      <br />
                      WeChat <span style={bugId}>{BUG_REPORT_WECHAT}</span>
                    </div>
                    <button
                      type="button"
                      style={wechatCopied ? bugCopyBtnDone : bugCopyBtn}
                      onClick={copyWechatId}
                    >
                      {wechatCopied ? "복사됨 ✓" : "WeChat ID 복사"}
                    </button>
                  </div>
                </nav>
              </>
            )}
          </div>
        </header>

        {resume && !rows && !loading && (
          <div style={resumeBox}>
            <div>
              🕘 이전 작업이 있습니다 —{" "}
              {new Date(resume.savedAt).toLocaleString("ko-KR", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
              · {fmt(resume.rows.length)}건 분류됨
              <br />
              <span style={mutedText}>
                영수증 PDF는 브라우저에 저장되지 않으므로, 영수증을 포함해
                다운로드하려면 같은 PDF를 다시 첨부해 주세요.
              </span>
            </div>
            <div style={resumeBtnRow}>
              <button type="button" style={resumeBtn} onClick={restoreWork}>
                이어하기
              </button>
              <button
                type="button"
                style={resumeGhostBtn}
                onClick={discardWork}
              >
                지우기
              </button>
            </div>
          </div>
        )}

        <label
          style={dragOver ? dropActive : drop}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".xls,.xlsx,.csv,.pdf,.jpg,.jpeg,.png"
            multiple
            onChange={(e) => {
              addAnyFiles(e.target.files);
              e.target.value = "";
            }}
            style={hiddenInput}
          />
          <span style={{ textAlign: "center" }}>
            <span style={dropText}>카드 승인내역이나 영수증을 여기에 놓으세요</span>
            <span style={{ display: "block", marginTop: 6, fontSize: 13, color: T.textMuted }}>
              또는 눌러서 파일 고르기 · 엑셀, PDF, 사진
            </span>
          </span>
        </label>
        {(files.length > 0 || receiptFiles.length > 0) && (
          <div style={fileList}>
            {files.map((f, i) => (
              <div key={"x" + i} style={fileChip}>
                <span>📎 {f.name}</span>
                <button type="button" style={removeBtn} onClick={() => removeExcelFile(i)}>
                  ✕
                </button>
              </div>
            ))}
            {receiptFiles.map((f, i) => (
              <div key={"r" + i} style={fileChip}>
                <span>🧾 {f.name}</span>
                <button type="button" style={removeBtn} onClick={() => removeReceiptFile(i)}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        {receiptFiles.length > 0 && (
          <div
            style={readerLine}
            title={
              useAiReader
                ? "스캔·인쇄 PDF와 처음 보는 양식도 읽어요. 영수증 그림은 OpenAI로 전송돼요."
                : "내 컴퓨터 안에서 처리해서 영수증이 밖으로 나가지 않아요. 가맹점명이 가끔 틀릴 수 있어요."
            }
          >
            {useAiReader ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/openai.png" alt="" width={16} height={16} style={{ flexShrink: 0 }} />
                <span>AI가 영수증을 읽어요</span>
                {aiInfo?.model && <span style={modelBadge}>{aiInfo.model}</span>}
              </>
            ) : (
              <>
                <span style={ocrMark}>OCR</span>
                <span>
                  글자 인식으로 읽어요
                  {aiInfo && !aiInfo.available ? " (지금은 AI를 쓸 수 없어요)" : " · 영수증이 밖으로 안 나가요"}
                </span>
              </>
            )}
            {aiInfo?.available !== false && (
              <button type="button" style={readerSwitch} onClick={() => setReader(!aiReceipt)}>
                {aiReceipt ? "OCR로 바꾸기" : "AI로 바꾸기"}
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={classify}
          disabled={!canClassify || loading}
          style={button(!canClassify || loading)}
        >
          {loading ? "분류 중…" : "분류하기"}
        </button>

        {(loading || downloading) && progress && (
          <div style={busyBox} role="status">
            <div style={{ padding: "10px 14px 12px" }}>
              <b style={{ fontSize: 14, color: T.text }}>양광이가 열심히 정리하고 있어요…</b>
              <div style={{ marginTop: 3 }}>⏳ {progress}</div>
            </div>
            <img src="/yanggwang-busy.webp" alt="" width={1536} height={1024} style={busyImg} />
          </div>
        )}

        {error && <div style={errBox}>{error}</div>}

        {stats && (
          <div style={statBox}>
            <div>✅ 총 {fmt(stats.total)}건 분류 완료</div>
            {!!stats.filesProcessed && stats.filesProcessed > 1 && (
              <div style={mutedText}>
                📎 파일 {fmt(stats.filesProcessed)}개에서 원본{" "}
                {fmt(stats.rawCount ?? stats.total)}건 읽음
                {stats.duplicatesRemoved && stats.duplicatesRemoved > 0
                  ? ` · 중복 ${fmt(stats.duplicatesRemoved)}건 제거`
                  : " · 중복 없음"}
              </div>
            )}
            {(!stats.filesProcessed || stats.filesProcessed <= 1) &&
              !!stats.duplicatesRemoved &&
              stats.duplicatesRemoved > 0 && (
                <div style={mutedText}>
                  🧹 중복 {fmt(stats.duplicatesRemoved)}건 자동 제거
                </div>
              )}
            <div>
              💳 총 <b>{fmt(totalUsed)}원</b> 사용 · 결제 {fmt(stats.total)}건
              {stats.voidedAmount > 0
                ? ` (취소·환불 ${fmt(stats.voidedAmount)}원 제외)`
                : ""}
            </div>
            <div>
              🧾 Expense: {fmt(stats.expense)}건 · ✈️ Travel:{" "}
              {fmt(stats.travel)}건
            </div>
            {aiDiag && aiDiag.attempted > 0 && aiDiag.status === "ok" && (
              <div style={mutedText}>
                🤖 AI 분류 {fmt(aiDiag.classified)}/{fmt(aiDiag.attempted)}건
                {aiDiag.model ? ` (${aiDiag.model})` : ""}
              </div>
            )}
            {aiDiag && aiDiag.status === "disabled_no_key" && (
              <div style={warnText}>
                ⚠️ AI 미작동 — 서버에 OPENAI_API_KEY가 설정되지 않았습니다.
              </div>
            )}
            {aiDiag && aiDiag.status === "error" && (
              <div style={warnText}>⚠️ {friendlyAiMessage(aiDiag.message)}</div>
            )}
            {aiDiag && aiDiag.status === "empty_result" && (
              <div style={warnText}>
                ⚠️ AI가 호출됐지만 분류 결과를 반환하지 않았습니다.
              </div>
            )}
            {stats.autoVoided > 0 && (
              <div style={mutedText}>
                ↩️ 취소·환불 {fmt(stats.autoVoided)}건
                {stats.voidedAmount > 0
                  ? ` · ${fmt(stats.voidedAmount)}원`
                  : ""}{" "}
                자동 반영(제외)
              </div>
            )}
            {remainingReview > 0 ||
            remainingAi > 0 ||
            cancelQuestions.length > 0 ? (
              <div style={warnText}>
                ⚠️ 확인 필요
                {cancelQuestions.length > 0
                  ? ` · 취소확인 ${fmt(cancelQuestions.length)}건`
                  : ""}
                {remainingReview > 0
                  ? ` · 분류확인 ${fmt(remainingReview)}건`
                  : ""}
                {remainingAi > 0 ? ` · AI확인 ${fmt(remainingAi)}건` : ""}
                <button
                  type="button"
                  style={linkBtn}
                  onClick={() => setFinalOpen(true)}
                >
                  검토하기
                </button>
              </div>
            ) : (
              <div style={okText}>✅ 모든 항목 확인 완료</div>
            )}
          </div>
        )}

        {rows && rows.length > 0 && (
          <details style={listDetails}>
            <summary style={listSummary}>
              📋 전체 내역 보기 ({fmt(rows.length)}건) · 날짜·시간·가맹점·금액
            </summary>
            <div style={listWrap}>
              {rows.map((r) => (
                <div key={r.id} style={listRow}>
                  <span style={listDate}>
                    {r.date || "날짜?"}
                    {r.time ? " " + r.time : ""}
                  </span>
                  <span style={listMerchant}>
                    {r.merchant || "(가맹점명 없음)"}
                  </span>
                  <span style={listAmount}>
                    {fmt(r.amount)} {r.currency}
                  </span>
                  <span style={listCat}>{r.category}</span>
                </div>
              ))}
            </div>
          </details>
        )}

        {rows && (
          <button
            type="button"
            onClick={() => setFinalOpen(true)}
            disabled={downloading}
            style={button(downloading)}
          >
            {downloading ? "생성 중…" : "검토 후 다운로드"}
          </button>
        )}

        {done && (
          <div style={doneBox}>
            다운로드가 완료됐어요. 제출 전에 Expense·Travel 양식을 한 번씩 확인해 주세요.
          </div>
        )}

        <footer style={footer}>
          <span style={privacyNote}>
            이용 기록(이름·IP·처리 내역)은 관리 목적으로 저장돼요.
          </span>
          <span
            style={versionInline}
            onDoubleClick={() => (window.location.href = "/admin")}
            title=""
          >
            v{APP_VERSION}
          </span>
        </footer>
      </div>

      {finalOpen && rows && (
        // 바깥을 눌러도 닫히지 않는다(작업 중 실수로 닫히면 처음부터 다시 해야 하므로).
        // 닫으려면 창 안의 "닫기" 버튼을 쓴다.
        <div
          style={overlay}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setRecDrop(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRecDrop(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setRecDrop(false);
            addRecordFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <div
            style={{
              ...modal,
              position: "relative",
              ...(narrow ? null : { maxWidth: 1280, height: "90vh", maxHeight: "90vh" }),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {recDrop && <div style={dropCover}>📥 여기에 놓으면 AI가 읽고 알아서 넣어요</div>}
            <h2 style={modalTitle}>검토</h2>
            <p style={modalSub}>
              확인 필요 항목을 정리하고 전체 목록을 확인해 주세요. 아래 내용 그대로 엑셀이 만들어져요.
              {receiptMatch ? " 행을 누르면 붙을 영수증이 보여요." : ""}
            </p>

            <div
              style={
                !narrow
                  ? finalBodyTwoCol
                  : { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }
              }
            >
            {narrow && renderSide(true)}
            <div style={reviewList}>
              <div style={finalSummary}>
                <div>
                  🧾 Expense {fmt(finalExpense.length)}건 ·{" "}
                  {sumLabel(finalExpense)}
                </div>
                <div>
                  ✈️ Travel {fmt(finalTravel.length)}건 ·{" "}
                  {sumLabel(finalTravel)}
                </div>
                {phoneRows.length > 0 && (
                  <div>
                    📱 통신비·하이패스 {fmt(phoneRows.length)}건 · {sumLabel(phoneRows)}
                    <span style={{ color: T.textMuted }}> (각 엑셀 맨 아래)</span>
                  </div>
                )}
                {allowanceRows.length > 0 && (
                  <div>
                    🗓️ 출장 일비 {[allowance && `국내 ${fmt(allowance.days)}일`, overseas.length > 0 && `해외 ${fmt(overseas.length)}건`]
                      .filter(Boolean)
                      .join(" + ")}{" "}
                    · {fmt(allowanceRows.reduce((s, r) => s + r.amount, 0))}원
                    <span style={{ color: T.textMuted }}> (Travel 맨 아래)</span>
                  </div>
                )}
                <div>
                  💳 합계 <b>{sumLabel([...finalPayload, ...phoneRows, ...extraTravelRows])}</b>
                  {finalExcluded > 0
                    ? ` · 취소·환불로 제외 ${fmt(finalExcluded)}건`
                    : ""}
                </div>
                {monthInfo.from && (
                  <div>
                    📅 기간 {monthInfo.from.slice(0, 10)} ~ {monthInfo.to.slice(0, 10)}
                    {" · "}
                    {monthInfo.list.map(([m, n], i) => (
                      <span key={m}>
                        {i > 0 ? " · " : ""}
                        <span
                          style={
                            mixedMonths && m === (monthOnly || monthInfo.main)
                              ? { fontWeight: 700 }
                              : monthOnly && m !== monthOnly
                                ? { textDecoration: "line-through", color: T.textFaint }
                                : undefined
                          }
                        >
                          {monthLabel(m, monthInfo.withYear)} {fmt(n)}건
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                {hasReceipts && receiptLoading && (
                  <div style={mutedText}>
                    🧾 {progress || "영수증 PDF 분석 중… 잠시만요"}
                  </div>
                )}
                {hasReceipts && receiptMatch && (
                  <div>
                    🧾 영수증 매칭 · Expense{" "}
                    {fmt(receiptMatch.expense.matchedRows)}/
                    {fmt(finalExpense.length)} · Travel{" "}
                    {fmt(receiptMatch.travel.matchedRows)}/
                    {fmt(finalTravel.length)}
                    {receiptToCheck > 0 ? (
                      <span style={receiptCheck}> · 확인 {fmt(receiptToCheck)}건</span>
                    ) : receiptMissing === 0 ? (
                      " ✅"
                    ) : (
                      ""
                    )}
                  </div>
                )}
              </div>
              {mixedMonths && !monthOnly && !monthAck && (
                <div style={monthBox}>
                  <div>
                    ⚠️ <b>다른 달 결제가 섞여 있어요.</b>{" "}
                    {monthInfo.list
                      .filter(([m]) => m !== monthInfo.main)
                      .map(([m, n]) => `${monthLabel(m, monthInfo.withYear)} ${fmt(n)}건`)
                      .join(" · ")}
                    이 {monthLabel(monthInfo.main, monthInfo.withYear)} 내역과 함께 들어 있어요. 아래 목록에
                    노란색으로 표시했어요.
                  </div>
                  <details style={{ margin: "6px 0" }}>
                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>다른 달 항목 보기</summary>
                    {otherMonthRows.map((r) => (
                      <div key={r.id} style={{ padding: "3px 0", fontSize: 12.5 }}>
                        {r.date || "날짜?"} · {r.merchant || "(가맹점명 없음)"} · {money(r.amount, r.currency)}
                      </div>
                    ))}
                  </details>
                  <div style={monthBtns}>
                    <button style={monthBtnPrimary} onClick={() => setMonthOnly(monthInfo.main)}>
                      {monthLabel(monthInfo.main, monthInfo.withYear)}만 남기기
                    </button>
                    <button style={monthBtn} onClick={() => setMonthAck(true)}>
                      모두 포함
                    </button>
                  </div>
                </div>
              )}
              {monthOnly && monthExcluded > 0 && (
                <div style={monthInfoBox}>
                  <span>
                    📅 {monthLabel(monthOnly, monthInfo.withYear)} 결제만 남겼어요 — 다른 달{" "}
                    {fmt(monthExcluded)}건은 엑셀과 영수증 PDF에서 빠져요.
                  </span>
                  <button style={monthBtn} onClick={() => setMonthOnly(null)}>
                    되돌리기
                  </button>
                </div>
              )}
              {hasReceipts && receiptErr && (
                <div style={finalWarnBox}>
                  ⚠️ 영수증 분석 실패 — {receiptErr}
                </div>
              )}
              {hasReceipts &&
                receiptParsed &&
                receiptParsed.receipts.length === 0 && (
                  <div style={finalWarnBox}>
                    ⚠️ 영수증 PDF에서 영수증을 인식하지 못했어요. 이대로
                    다운로드하면 영수증 PDF는 만들어지지 않아요.
                  </div>
                )}
              {receiptMatch && receiptMissing > 0 && (
                <div style={finalWarnBox}>
                  ⚠️ 영수증을 찾지 못한 항목 {fmt(receiptMissing)}건 — 아래
                  &apos;영수증 없음&apos; 표시를 확인하고, 빠진 영수증을 추가로
                  첨부해 주세요.
                </div>
              )}
              {sourceInfo && (
                <details style={leftoverBox}>
                  <summary style={leftoverSummary}>
                    📋 엑셀 {fmt(sourceInfo.counts.excel)}건 · 영수증{" "}
                    {fmt(sourceInfo.counts.pdf)}장 → 더 많은{" "}
                    {sourceInfo.source === "pdf" ? "영수증" : "엑셀"} 기준으로 만들었어요
                    {otherOnlyLeft.length > 0
                      ? ` · ${sourceInfo.source === "pdf" ? "엑셀" : "영수증"}에만 있는 ${fmt(otherOnlyLeft.length)}건은 빠져요`
                      : " ✅"}
                  </summary>
                  {otherOnlyLeft.length > 0 && (
                    <div style={leftoverRow}>
                      아래 건이 필요하면{" "}
                      {sourceInfo.source === "pdf"
                        ? "그 영수증을 PDF로 함께 올려 주세요."
                        : "카드 내역 엑셀에 들어 있는지 확인해 주세요."}
                    </div>
                  )}
                  {otherOnlyLeft.map((o, i) => (
                    <div key={i} style={leftoverRow}>
                      {o.date || "(날짜 없음)"} · {o.merchant || "(가맹점명 없음)"}
                      {o.amount ? ` · ${fmt(o.amount)}원` : ""}
                    </div>
                  ))}
                </details>
              )}
              {docGroups.length > 0 && (
                <details style={refundBox}>
                  <summary style={refundSummary}>
                    📎 같은 결제의 서류 {fmt(docGroups.reduce((n, g) => n + g.members.length, 0))}장을 결제 {fmt(docGroups.length)}건에 함께 붙였어요
                  </summary>
                  {docGroups.map((g) => (
                    <div key={g.id} style={{ ...refundRow, display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ flex: 1 }}>
                        {g.main.merchant || "(가맹점명 없음)"} · {money(g.main.amount, g.main.amountCurrency)}
                        {g.main.date ? ` · ${g.main.date}` : ""} ← 서류 {g.members.length}장 (
                        {g.members.map((r) => money(r.amount, r.amountCurrency)).join(" + ")})
                      </span>
                      <button type="button" style={monthBtn} onClick={() => splitGroup(g)}>
                        따로 넣기
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {leftoverRefund.length > 0 && (
                <details style={refundBox}>
                  <summary style={refundSummary}>
                    ↩️ 전액 환불이라 결제와 환불 영수증 {fmt(leftoverRefund.length)}장을 함께 뺐어요
                  </summary>
                  {leftoverRefund.map((lo, i) => (
                    <div key={i} style={refundRow}>
                      {lo.page + 1}페이지 · {lo.merchant || "(가맹점명 없음)"}
                      {lo.amount ? ` · ${money(lo.amount, lo.amountCurrency)}` : ""}
                      {lo.date ? ` · ${lo.date}` : ""}
                      {lo.canceled ? " · 환불" : " · 결제"}
                    </div>
                  ))}
                </details>
              )}
              {leftoverOther.length > 0 && (
                <details style={leftoverBox} open>
                  <summary style={leftoverSummary}>
                    🧾 어느 항목에도 맞지 않은 영수증 {fmt(leftoverOther.length)}장 (그대로 두면 빠져요)
                  </summary>
                  {leftoverOther.map((lo, i) => (
                    <div key={i} style={{ ...leftoverRow, display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ flex: 1 }}>
                        {lo.page + 1}페이지 · {lo.merchant || "(가맹점명 없음)"}
                        {lo.amount ? ` · ${money(lo.amount, lo.amountCurrency)}` : ""}
                        {lo.date ? ` · ${lo.date}` : ""}
                      </span>
                      <button type="button" style={monthBtn} onClick={() => addLeftoverReceipt(lo)}>
                        이 영수증 사용하기
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {finalUnclassified > 0 && (
                <div style={finalWarnBox}>
                  ⚠️ 미분류 {fmt(finalUnclassified)}건 — 이대로 다운로드하면
                  Expense 파일에 UNCLASSIFIED로 들어가요. 빨간 항목의 분류를
                  골라 주세요.
                </div>
              )}
              {needCount > 0 && (
                <div style={needBox}>
                  <div style={needHead}>
                    <span>확인 필요 {fmt(needCount)}건</span>
                    <span style={{ fontSize: 12, fontWeight: 500, color: T.textMuted }}>
                      고른 분류는 다운로드할 때 저장돼요
                    </span>
                  </div>
              {cancelQuestions.length > 0 && (
                <div style={sectionLabel}>↩️ 취소·환불 확인</div>
              )}
              {cancelQuestions.map((q) =>
                q.kind === "heuristic" ? (
                  <div key={"c" + q.id} style={reviewItem}>
                    <div style={reviewInfo}>
                      <div style={reviewMerchant}>
                        {q.merchant || "(가맹점명 없음)"}
                      </div>
                      <div style={reviewMeta}>
                        결제 {fmt(q.paymentAmount || 0)}원
                        {q.paymentDate ? " (" + q.paymentDate + ")" : ""} · 취소{" "}
                        {fmt(q.cancelAmount)}원
                        {q.cancelDate ? " (" + q.cancelDate + ")" : ""}
                      </div>
                      <div style={reviewQuestion}>
                        승인번호가 달라 추정한 매칭입니다. 같은 가맹점·같은
                        금액의 취소로 보이는데, 이 결제의 취소가 맞나요?
                      </div>
                    </div>
                    <select
                      style={select}
                      value={cancelChoice[q.id] || "full"}
                      onChange={(e) =>
                        setCancel(q.id, e.target.value as CancelChoice)
                      }
                    >
                      <option value="full">전액취소가 맞음 — 제외</option>
                      <option value="separate">
                        별개 건임 — 결제 {fmt(q.paymentAmount || 0)}원 그대로
                      </option>
                    </select>
                  </div>
                ) : (
                  <div key={"c" + q.id} style={reviewItem}>
                    <div style={reviewInfo}>
                      <div style={reviewMerchant}>
                        {q.merchant || "(가맹점명 없음)"}
                      </div>
                      <div style={reviewMeta}>
                        환불·취소 {fmt(q.cancelAmount)}원
                        {q.cancelDate ? " (" + q.cancelDate + ")" : ""}
                      </div>
                      <div style={reviewQuestion}>
                        원결제가 이번 명세서에 없는 환불입니다. 어떻게 할까요?
                      </div>
                    </div>
                    <select
                      style={select}
                      value={cancelChoice[q.id] || "exclude"}
                      onChange={(e) =>
                        setCancel(q.id, e.target.value as CancelChoice)
                      }
                    >
                      <option value="exclude">제외 (청구하지 않음)</option>
                      <option value="include">
                        음수로 포함 (−{fmt(q.cancelAmount)}원)
                      </option>
                    </select>
                  </div>
                ),
              )}

              {reviewRows.length > 0 && (
                <div style={sectionRow}>
                  <div style={sectionLabel}>🏷️ 분류 확인</div>
                  <div style={sectionTools}>
                    학습
                    <button
                      type="button"
                      style={miniBtn}
                      onClick={() => setAllLearn(reviewRows, true)}
                    >
                      모두
                    </button>
                    <button
                      type="button"
                      style={miniBtn}
                      onClick={() => setAllLearn(reviewRows, false)}
                    >
                      해제
                    </button>
                  </div>
                </div>
              )}
              {reviewRows.map((r) => renderCategoryItem(r))}

              {aiRows.length > 0 && (
                <div style={sectionRow}>
                  <div style={sectionLabel}>
                    🤖 AI 자동 분류 확인 ({fmt(aiRows.length)}건)
                  </div>
                  <div style={sectionTools}>
                    학습
                    <button
                      type="button"
                      style={miniBtn}
                      onClick={() => setAllLearn(aiRows, true)}
                    >
                      모두
                    </button>
                    <button
                      type="button"
                      style={miniBtn}
                      onClick={() => setAllLearn(aiRows, false)}
                    >
                      해제
                    </button>
                  </div>
                </div>
              )}
              {aiRows.length > 0 && (
                <div style={aiSectionHint}>
                  AI가 확신을 갖고 분류한 항목이에요. 맞으면 그대로 두고, 틀린
                  항목만 분류를 바꿔 주세요. 체크된 항목은 저장되어 다음부터 AI
                  없이 바로 분류돼요.
                </div>
              )}
              {aiRows.map((r) => renderCategoryItem(r))}
                </div>
              )}
              {calHint && !calEvents && sideNow !== "calendar" && (
                <div style={calHintBox}>
                  <button type="button" style={calHintBtn} onClick={() => setSide("calendar")}>
                    📅 내 캘린더를 불러오면 Description을 채워 드려요 <u>불러오기</u>
                  </button>
                  <button
                    type="button"
                    style={calHintX}
                    aria-label="캘린더 안내 닫기"
                    title="다시 보지 않기"
                    onClick={() => {
                      setCalHint(false);
                      try {
                        localStorage.setItem("expense_tool_cal_hint_off", "1");
                      } catch {
                        /* ignore */
                      }
                    }}
                  >
                    ✕
                  </button>
                </div>
              )}
              {renderFinalSection(
                "Expense",
                finalExpense,
                receiptMatch?.expense.rowMatched,
                "expense",
              )}
              {renderFinalSection(
                "Travel",
                finalTravel,
                receiptMatch?.travel.rowMatched,
                "travel",
              )}
              {removedRows.length > 0 && (
                <div style={removedBox}>
                  <div style={removedHead}>
                    <span>🗑️ 삭제한 항목 {fmt(removedRows.length)}건 — 엑셀과 영수증 PDF에서 빠져요</span>
                    <button type="button" style={calLink} onClick={() => setRemovedIds([])}>
                      모두 되돌리기
                    </button>
                  </div>
                  {removedRows.map((r) => (
                    <div key={r.id} style={removedRow}>
                      <span style={listDate}>{r.date || "날짜?"}</span>
                      <span style={listMerchant}>{r.merchant || "(가맹점명 없음)"}</span>
                      <span style={listAmount}>{money(r.amount, r.currency)}</span>
                      <button
                        type="button"
                        style={calLink}
                        onClick={() => setRemovedIds((prev) => prev.filter((x) => x !== r.id))}
                      >
                        되돌리기
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div style={phoneBox}>
                <div style={phoneHead}>
                  <span>🗓️ 출장 일비 (Travel Allowance)</span>
                  <InfoTip label="출장 일비 설명">
                    BPM에서 승인된 출장 날짜를 등록하면 날짜 수 × 60,000원이 Travel 엑셀 맨 아래에
                    출장 일비(Travel Allowance) 한 줄로 들어가요. 해외 출장은 나라와, 회사 시스템 환율로 바꾼 원화 금액을
                    적으면 출장마다 한 줄씩 들어가요. 영수증은 필요 없어요.
                  </InfoTip>
                </div>
                <div style={calBody} />
                {allowance && (
                  <div style={phoneItem}>
                    <div style={{ fontSize: 13.5, color: T.text }}>
                      {daysLabel(tripDays(trips.filter((t) => !t.abroad)))}
                    </div>
                    <div style={{ fontSize: 12.5, color: T.textMuted, marginTop: 2 }}>
                      {fmt(allowance.days)}일 × 60,000원 = <b style={{ color: T.text }}>{fmt(allowance.amount)}원</b>
                    </div>
                  </div>
                )}
                {overseas.map((r) => (
                  <div key={r.description} style={phoneItem}>
                    <div style={{ fontSize: 13.5, color: T.text }}>🌏 {r.description.replace("Overseas travel allowance - ", "")}</div>
                    <div style={{ fontSize: 12.5, color: T.textMuted, marginTop: 2 }}>
                      해외 일비 <b style={{ color: T.text }}>{fmt(r.amount)}원</b>
                    </div>
                  </div>
                ))}
                {trips.some((t) => t.abroad && !(t.abroad.country.trim() && t.abroad.krw > 0)) && (
                  <div style={{ fontSize: 12.5, color: T.warningText, marginTop: 4 }}>
                    나라나 원화 금액을 안 적은 해외 출장은 엑셀에서 빠져요.
                  </div>
                )}
                <button type="button" style={phoneAddBtn} onClick={() => setTripOpen(true)}>
                  {trips.length > 0 ? "출장 날짜 수정" : "+ 출장 날짜 등록"}
                </button>
              </div>
              <div style={phoneBox}>
                <div style={phoneHead}>
                  <span>🚗 자차 출장 (Car Allowance)</span>
                  <InfoTip label="Car Allowance 설명">
                    내 차로 다녀온 출장의 거리 × 단가를 계산해 Travel 엑셀 맨 아래에 유류비(KR-Fuel charge) 한 줄로
                    넣고, 지도·승인 메일 증빙이 담긴 Car_Allowance.xlsx를 따로 만들어요. 단가는 출발일 전국 평균
                    휘발유 가격으로 정해져요.
                  </InfoTip>
                </div>
                <div style={calBody} />
                {carTrips.length > 0 && (
                  <div style={phoneItem}>
                    <div style={{ fontSize: 13.5, color: T.text }}>
                      출장 {fmt(carReady.length)}건 · 유류비 <b>{fmt(fuel?.amount || 0)}원</b>
                    </div>
                    {carReady.length < carTrips.length && (
                      <div style={{ fontSize: 12.5, color: T.danger, marginTop: 2 }}>
                        덜 적은 출장 {fmt(carTrips.length - carReady.length)}건은 엑셀에서 빠져요.
                      </div>
                    )}
                    {fuel && !(carName.first.trim() && carName.last.trim()) && (
                      <div style={{ fontSize: 12.5, color: T.danger, marginTop: 2 }}>영문 이름이 비어 있어요.</div>
                    )}
                  </div>
                )}
                {carTrips.length === 0 && carDraft.length > 0 && (
                  <button
                    type="button"
                    style={{ ...phoneAddBtn, marginBottom: 8 }}
                    onClick={() => {
                      setCarTrips(carDraft);
                      setCarDraft([]);
                      setCarOpen(true);
                    }}
                  >
                    지난번에 적던 출장 {fmt(carDraft.length)}건 불러오기
                  </button>
                )}
                <button type="button" style={phoneAddBtn} onClick={() => setCarOpen(true)}>
                  {carTrips.length > 0 ? "출장 수정" : "+ 자차 출장 등록"}
                </button>
              </div>
              {
                <div style={phoneBox}>
                  <div style={phoneHead}>
                    <span>📱 통신비 · 하이패스</span>
                    <InfoTip label="통신비·하이패스 설명">
                      올린 영수증에 휴대폰 요금 명세서나 하이패스 영수증이 있으면 AI가 찾아 여기에 넣어요.
                      <br />· 통신비: 로밍을 뺀 금액을 최대 80,000원까지 한 줄, 로밍 요금은 따로 한 줄 (TELEPHONE
                      EXPENSES). 해외 통신비(중국 휴대폰 등)는 한도와 별개로 그 통화 그대로 한 줄.
                      <br />· 하이패스: 모두 더해 한 줄 (Parking and Toll Charges, Travel 엑셀).
                      <br />각 엑셀 맨 아래에 들어가고 영수증은 영수증 PDF 맨 뒤에 붙어요. 금액은 고칠 수 있고, 비우면
                      빠져요. 개인카드로 낸 통신비 영수증은 아래 버튼으로 직접 추가할 수도 있어요.
                    </InfoTip>
                  </div>
                  <div style={calBody} />
                  {phoneItems.map((p) => {
                    const empty = !(itemAmount(p) > 0);
                    return (
                      <div key={p.key} style={phoneItem}>
                        <div style={phoneFileRow}>
                          <span style={phoneFileName}>
                            {p.auto ? "✨ " : "🧾 "}
                            {p.file ? p.file.name : p.merchant}
                            <span style={{ color: T.textMuted, fontWeight: 400 }}>
                              {" "}
                              · {isTravelCategory(p.category) ? "하이패스 (Travel)" : "통신비 (Expense)"}
                            </span>
                          </span>
                          <button
                            type="button"
                            style={phoneRemove}
                            aria-label="삭제"
                            onClick={() => setPhoneItems((prev) => prev.filter((x) => x.key !== p.key))}
                          >
                            ✕
                          </button>
                        </div>
                        <div style={phoneFields}>
                          <input
                            type="date"
                            style={{ ...manualInput, flex: "0 0 150px" }}
                            value={p.date}
                            onChange={(e) => setPhoneField(p.key, "date", e.target.value)}
                          />
                          <input
                            style={{ ...manualInput, flex: 1, minWidth: 120 }}
                            placeholder="사용처 (예: SKT 9월 통신비)"
                            value={p.merchant}
                            onChange={(e) => setPhoneField(p.key, "merchant", e.target.value)}
                          />
                          <input
                            style={{
                              ...manualInput,
                              flex: "0 0 120px",
                              ...(empty ? { borderColor: T.dangerBorder, background: T.dangerBgSoft } : null),
                            }}
                            inputMode="decimal"
                            placeholder={p.currency === "KRW" ? "금액 (원)" : `금액 (${p.currency})`}
                            value={p.amount}
                            onChange={(e) => setPhoneField(p.key, "amount", e.target.value)}
                          />
                          {p.currency !== "KRW" && (
                            <span style={{ alignSelf: "center", fontSize: 13, color: T.textMuted }}>
                              {p.currency}
                            </span>
                          )}
                        </div>
                        {p.note && (
                          <div style={{ fontSize: 12, color: T.textMuted, marginTop: 4 }}>{p.note}</div>
                        )}
                      </div>
                    );
                  })}
                  <input
                    ref={phoneInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => {
                      addPhoneFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    style={phoneAddBtn}
                    onClick={() => phoneInputRef.current?.click()}
                  >
                    + 개인카드 통신비 영수증 추가
                  </button>
                </div>
              }
            </div>
            {!narrow && renderSide(false)}
            </div>

            <div style={{ ...modalActions, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ ...nameInline, marginRight: 0 }}>
                이름
                <input
                  style={nameInputInline}
                  placeholder="이용 기록에 남을 이름"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                />
              </label>
              <label style={nameInline}>
                사번
                <input
                  style={{ ...nameInputInline, width: 110 }}
                  placeholder="Service Objective"
                  value={empNo}
                  onChange={(e) => saveEmpNo(e.target.value)}
                />
              </label>
              <span style={{ ...nameInline, marginRight: "auto", gap: 4 }}>
                {((mode !== "excel" && receiptFiles.length > 0) || phoneReady.some((p) => p.file)) && (
                  <>
                    <span style={{ whiteSpace: "nowrap" }}>영수증 표시</span>
                    <span role="radiogroup" aria-label="영수증 맨 위 표시" style={segWrap}>
                      {(
                        [
                          ["none", "없음"],
                          ["row", "줄 번호"],
                          ["date", "날짜·금액"],
                        ] as const
                      ).map(([v, t]) => (
                        <button
                          key={v}
                          type="button"
                          role="radio"
                          aria-checked={stampMode === v}
                          style={stampMode === v ? segOn : seg}
                          onClick={() => setStampMode(v)}
                        >
                          {t}
                        </button>
                      ))}
                    </span>
                    <InfoTip label="영수증 표시 설명">
                      영수증 PDF 맨 위에 무엇을 찍을지 골라요. 영수증은 어느 쪽이든 엑셀과 같은 순서로 정리돼요.
                      <br />
                      <b>없음</b>: 아무것도 찍지 않아요.
                      <br />
                      <b>줄 번호</b>: <b>Travel 3 · Excel row 7</b>처럼 찍어요. 받은 뒤 엑셀에서 줄을 지우거나 끼워 넣으면 그 아래 번호가 모두
                      어긋나니, 그럴 땐 사이트에서 고친 뒤 다시 받아 주세요.
                      <br />
                      <b>날짜·금액</b>: <b>2026.10.06 · 127,000 KRW</b>처럼 찍어요. 엑셀 줄을 지워도 어긋나지 않아요. 같은 날 같은 금액이
                      두 건이면 승인번호 끝 네 자리도 붙여요.
                    </InfoTip>
                  </>
                )}
              </span>
              <button
                type="button"
                style={ghostBtn}
                onClick={() => setFinalOpen(false)}
              >
                닫기
              </button>
              <button
                type="button"
                style={cannotDownload ? primaryBtnDisabled : primaryBtn}
                disabled={cannotDownload}
                onClick={startCheck}
              >
                {mode !== "excel" && receiptFiles.length > 0
                  ? "확인 완료 · 다운로드 (엑셀 2 + 영수증 PDF 2)"
                  : phoneReady.length > 0
                    ? "확인 완료 · 다운로드 (엑셀 2 + 통신비 영수증)"
                    : "확인 완료 · 엑셀 다운로드"}
              </button>
            </div>
          </div>
        </div>
      )}

      {finalOpen && check && (
        <CheckDialog
          issues={checkIssues()}
          ai={check.ai}
          aiIssues={aiLeft(check.issues)}
          onSee={seeRow}
          onFix={(x) =>
            applyEdits([
              {
                id: x.id,
                category: x.category,
                description: x.description ? withRowDate(x.description, rowById.get(x.id)?.date) : "",
              },
            ])
          }
          onDismiss={(key) => setCheckOk((prev) => [...prev, key])}
          onDownload={() => {
            closeCheck();
            onDownloadClick();
          }}
          onClose={closeCheck}
        />
      )}

      {tripOpen && (
        <TravelAllowanceDialog
          trips={trips}
          month={(monthInfo.main || monthOf(new Date().toISOString().slice(0, 10))).replace(".", "-")}
          onSave={(t) => {
            setTrips(t);
            setTripOpen(false);
          }}
          onClose={() => setTripOpen(false)}
        />
      )}

      {carOpen && (
        <CarAllowanceDialog
          trips={carTrips}
          setTrips={setCarTrips}
          name={carName}
          setName={setCarName}
          onClose={() => setCarOpen(false)}
          status={carStatus}
        />
      )}

      {recImport === "drive" && (
        <RecordImportDialog
          title="🚗 자차 이동 넣기"
          intro="이어지는 이동은 출장 하나로 묶었어요. 거리는 자료에 적힌 값을 쓰고, 단가는 출장 출발일의 휘발유 가격으로 정해요."
          rows={driveRows}
          defaultMonths={[(monthOnly || monthInfo.main).replace(".", "-")]}
          onConfirm={importDrives}
          onClose={() => setRecImport(null)}
        />
      )}
      {recImport === "trip" && (
        <RecordImportDialog
          title="🗓️ 출장 날짜 넣기"
          intro="승인된 국내 출장만 골라 주세요. 하루 60,000원으로 계산해 Travel 엑셀에 한 줄로 들어가요."
          rows={tripRows}
          defaultMonths={[(monthOnly || monthInfo.main).replace(".", "-")]}
          onConfirm={(ids) => {
            setTrips((prev) => [...prev, ...ids.map((x) => ({ start: x.split("|")[0], end: x.split("|")[1] }))]);
            setRecImport(null);
          }}
          onClose={() => setRecImport(null)}
        />
      )}

      {nameAsk && (
        <div style={{ ...overlay, zIndex: 60 }}>
          <form
            style={nameDialog}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              confirmDownload(nameDraft, empDraft);
            }}
          >
            <h2 style={modalTitle}>이름을 적어 주세요</h2>
            <p style={modalSub}>
              한 번 적으면 이 브라우저가 기억해서 다음부터는 묻지 않아요.
            </p>
            <div style={nameDialogLabel}>이름 <span style={{ fontWeight: 400 }}>(이용 기록용)</span></div>
            <input
              autoFocus={!nameDraft}
              style={nameDialogInput}
              placeholder="예: 홍길동"
              maxLength={40}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
            />
            <div style={nameDialogNote}>비워 두면 이름 없이 <b>익명</b>으로 기록돼요.</div>
            <div style={nameDialogLabel}>사번 <span style={{ fontWeight: 400 }}>(선택 · 적으면 엑셀 Service Objective 칸에 모두 들어가요)</span></div>
            <input
              autoFocus={!!nameDraft}
              style={nameDialogInput}
              placeholder="예: 12345678"
              maxLength={20}
              value={empDraft}
              onChange={(e) => setEmpDraft(e.target.value.replace(/[^0-9A-Za-z-]/g, ""))}
            />
            <div style={{ ...modalActions, marginTop: 16 }}>
              <button type="button" style={ghostBtn} onClick={() => setNameAsk(false)}>
                취소
              </button>
              <button type="submit" style={primaryBtn}>
                확인 · 다운로드
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

// 다운로드 전 이름 창
const nameDialog: CSSProperties = {
  width: "100%",
  maxWidth: 420,
  background: T.surface,
  borderRadius: 14,
  padding: 24,
  boxShadow: T.shadowModal,
};
const nameDialogInput: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 12px",
  fontSize: 15,
  border: `1px solid ${T.border}`,
  borderRadius: T.radiusSm,
  outline: "none",
};
const nameDialogNote: CSSProperties = { fontSize: 12.5, color: T.textMuted, marginTop: 6 };
const nameDialogLabel: CSSProperties = { fontSize: 13, fontWeight: 700, color: T.textSub, margin: "12px 0 6px" };

const wrap: CSSProperties = {
  minHeight: "100vh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
};
const card: CSSProperties = {
  width: "100%",
  maxWidth: 620,
  background: T.surface,
  borderRadius: 16,
  padding: 32,
  boxShadow: "0 4px 24px rgba(0,0,0,0.06)",
};
const title: CSSProperties = { fontSize: 22, margin: 0, letterSpacing: -0.2 };
const subtitle: CSSProperties = {
  fontSize: 14,
  color: T.textMuted,
  lineHeight: 1.6,
  marginBottom: 24,
};
const navRow: CSSProperties = {
  display: "flex",
  gap: 8,
  flexWrap: "wrap",
  marginBottom: 20,
};
const navBtn: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "8px 14px",
  fontSize: 13.5,
  color: T.primary,
  background: T.primaryBg,
  border: `1px solid ${T.primaryBorder}`,
  borderRadius: 8,
  textDecoration: "none",
  fontWeight: 600,
};
const dropText: CSSProperties = { fontSize: 15, fontWeight: 600, color: T.textMuted };
const drop: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: `2px dashed ${T.borderStrong}`,
  borderRadius: 12,
  padding: "44px 16px",
  cursor: "pointer",
  marginBottom: 16,
  fontSize: 14,
  textAlign: "center",
  transition: "all 0.15s",
};
const dropActive: CSSProperties = {
  ...drop,
  border: `2px dashed ${T.primary}`,
  background: T.primaryBg,
};
function button(disabled: boolean): CSSProperties {
  return {
    width: "100%",
    padding: "12px 16px",
    borderRadius: 10,
    border: "none",
    background: disabled ? T.borderStrong : T.primary,
    color: T.surface,
    fontSize: 15,
    fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
    marginBottom: 12,
  };
}
const nameRow: CSSProperties = { marginBottom: 12 };
const nameLabel: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  color: T.textMuted,
};
const nameInput: CSSProperties = {
  padding: "8px 10px",
  borderRadius: 8,
  border: `1px solid ${T.border}`,
  fontSize: 13,
  fontWeight: 400,
};
const errBox: CSSProperties = {
  marginTop: 4,
  marginBottom: 12,
  padding: 12,
  borderRadius: 8,
  background: T.dangerBg,
  color: T.danger,
  fontSize: 13,
};
const busyImg: CSSProperties = { display: "block", width: "100%", maxWidth: 390, height: "auto", margin: "0 auto 14px", borderRadius: 10 };
const busyBox: CSSProperties = {
  marginTop: 4,
  marginBottom: 12,
  overflow: "hidden",
  borderRadius: 12,
  background: T.primaryBg,
  color: T.primary,
  fontSize: 13,
};
const resumeBox: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  flexWrap: "wrap",
  marginBottom: 16,
  padding: "12px 14px",
  borderRadius: 8,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  fontSize: 13.5,
};
const resumeBtnRow: CSSProperties = { display: "flex", gap: 8 };
const resumeBtn: CSSProperties = {
  padding: "8px 14px",
  borderRadius: 8,
  border: "none",
  background: T.primary,
  color: T.surface,
  fontWeight: 600,
  fontSize: 13.5,
  cursor: "pointer",
};
const resumeGhostBtn: CSSProperties = {
  padding: "8px 14px",
  borderRadius: 8,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textMuted,
  fontWeight: 600,
  fontSize: 13.5,
  cursor: "pointer",
};
const navBtnGhost: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "8px 10px",
  fontSize: 13,
  color: T.textMuted,
  textDecoration: "none",
  fontWeight: 600,
};
const bugId: CSSProperties = {
  fontFamily: "monospace",
  color: T.text,
};
const bugCopyBtn: CSSProperties = {
  padding: "6px 12px",
  borderRadius: 8,
  border: `1px solid ${T.primaryBorder}`,
  background: T.primaryBg,
  color: T.primary,
  fontSize: 12.5,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
const bugCopyBtnDone: CSSProperties = {
  ...bugCopyBtn,
  border: `1px solid ${T.successBorder}`,
  background: T.successBg,
  color: T.success,
};
const versionText: CSSProperties = {
  marginTop: 12,
  marginBottom: 0,
  textAlign: "center",
  fontSize: 12,
  color: T.textFaint,
};
const statBox: CSSProperties = {
  marginBottom: 12,
  padding: 14,
  borderRadius: 8,
  background: T.surfaceAlt,
  fontSize: 13,
  lineHeight: 1.9,
};
const doneBox: CSSProperties = {
  marginTop: 4,
  marginBottom: 12,
  padding: 14,
  borderRadius: 8,
  background: T.successBg,
  color: T.success,
  fontSize: 13,
  lineHeight: 1.6,
  border: `1px solid ${T.successBorder}`,
};
const hint: CSSProperties = {
  marginTop: 8,
  fontSize: 12,
  color: T.textFaint,
  lineHeight: 1.6,
};
const hiddenInput: CSSProperties = { display: "none" };
const mutedText: CSSProperties = { color: T.textFaint };
const warnText: CSSProperties = { color: T.warning };
const okText: CSSProperties = { color: T.success };
const linkBtn: CSSProperties = {
  border: "none",
  background: "none",
  color: T.primary,
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 600,
  textDecoration: "underline",
  padding: "0 4px",
};

const overlay: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.45)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  zIndex: 50,
};
const modal: CSSProperties = {
  width: "100%",
  maxWidth: 640,
  maxHeight: "85vh",
  display: "flex",
  flexDirection: "column",
  background: T.surface,
  borderRadius: 16,
  padding: 24,
  boxShadow: "0 12px 48px rgba(0,0,0,0.25)",
};
const modalTitle: CSSProperties = { fontSize: 18, margin: "0 0 6px" };
const modalSub: CSSProperties = {
  fontSize: 13,
  color: T.textMuted,
  marginBottom: 16,
};
const reviewList: CSSProperties = {
  overflowY: "auto",
  flex: 1,
  marginBottom: 16,
};
const sectionLabel: CSSProperties = {
  fontSize: 13,
  fontWeight: 700,
  color: T.text,
  margin: "12px 0 4px",
};
const sectionRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  margin: "16px 0 4px",
};
const sectionTools: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: 12,
  color: T.textFaint,
};
const miniBtn: CSSProperties = {
  border: `1px solid ${T.borderStrong}`,
  background: T.surface,
  borderRadius: 6,
  fontSize: 12,
  padding: "2px 8px",
  cursor: "pointer",
  color: T.textMuted,
};
const reviewItem: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: "12px 0",
  borderBottom: `1px solid ${T.divider}`,
};
const reviewInfo: CSSProperties = { display: "flex", flexDirection: "column" };
const reviewMerchant: CSSProperties = { fontSize: 14, fontWeight: 600 };
const reviewMeta: CSSProperties = {
  fontSize: 12,
  color: T.textFaint,
  marginTop: 2,
};
const reviewQuestion: CSSProperties = {
  fontSize: 13,
  color: T.text,
  marginTop: 4,
};
const gatewayNote: CSSProperties = {
  fontSize: 12,
  color: T.warning,
  marginTop: 4,
  lineHeight: 1.5,
};
const aiNote: CSSProperties = {
  fontSize: 12,
  color: T.primary,
  marginTop: 4,
  lineHeight: 1.5,
};
const aiSectionHint: CSSProperties = {
  fontSize: 12,
  color: T.textMuted,
  lineHeight: 1.5,
  marginBottom: 4,
};
const finalSummary: CSSProperties = {
  padding: 12,
  borderRadius: 8,
  background: T.surfaceAlt,
  fontSize: 13,
  lineHeight: 1.8,
  marginBottom: 8,
};
const finalWarnBox: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 8,
  background: T.dangerBg,
  color: T.danger,
  fontSize: 12.5,
  lineHeight: 1.5,
  marginBottom: 8,
};
// 여러 달이 섞였을 때 경고 / 한 달만 남겼을 때 안내
const monthBox: CSSProperties = {
  padding: "10px 12px",
  borderRadius: 8,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  color: T.warningText,
  fontSize: 12.5,
  lineHeight: 1.6,
  marginBottom: 8,
};
const monthInfoBox: CSSProperties = {
  ...monthBox,
  background: T.primaryBg,
  border: `1px solid ${T.primaryBorder}`,
  color: T.textSub,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
};
const monthBtns: CSSProperties = { display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" };
const monthBtn: CSSProperties = {
  padding: "5px 12px",
  borderRadius: 6,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textSub,
  fontSize: 12.5,
  fontWeight: 600,
  cursor: "pointer",
  flexShrink: 0,
};
const monthBtnPrimary: CSSProperties = {
  ...monthBtn,
  background: T.primary,
  borderColor: T.primary,
  color: "#fff",
};
const otherMonthText: CSSProperties = { fontSize: 12, color: T.warningText, fontWeight: 600 };
// Description 한 줄 + 캘린더 후보
const descWrap: CSSProperties = { marginTop: 6 };
const descRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 2,
  paddingRight: 4,
  borderRadius: 7,
  border: `1px dashed ${T.border}`,
  background: T.surface,
};
const descText: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flex: 1,
  minWidth: 0,
  textAlign: "left",
  padding: "5px 8px",
  border: "none",
  background: "none",
  color: T.textSub,
  fontSize: 12.5,
  cursor: "text",
};
const descLabel: CSSProperties = { fontSize: 10.5, fontWeight: 700, color: T.textFaint, flexShrink: 0 };
const descIcon: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  width: 22,
  height: 22,
  padding: 0,
  border: "none",
  borderRadius: 5,
  background: "none",
  color: T.textFaint,
  fontSize: 13,
  cursor: "pointer",
};
const descNote: CSSProperties = { fontSize: 11.5, color: T.textMuted, marginTop: 3 };
const rowDelete: CSSProperties = {
  flexShrink: 0,
  marginLeft: 6,
  padding: "1px 7px",
  borderRadius: 6,
  border: `1px solid ${T.divider}`,
  background: T.surface,
  color: T.textFaint,
  fontSize: 11,
  cursor: "pointer",
};
const removedBox: CSSProperties = {
  marginTop: 10,
  padding: "10px 12px",
  borderRadius: 10,
  border: `1px solid ${T.divider}`,
  background: T.surfaceAlt,
  fontSize: 12.5,
  color: T.textMuted,
};
const removedHead: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontWeight: 600 };
const removedRow: CSSProperties = { display: "flex", alignItems: "center", gap: 8, marginTop: 6 };
const descInput: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "5px 8px",
  borderRadius: 7,
  border: `1px solid ${T.primary}`,
  fontSize: 12.5,
};
const descWarn: CSSProperties = { fontSize: 11.5, color: T.warningText, fontWeight: 600, marginTop: 3 };
const sugRow: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 };
const sugText: CSSProperties = {
  fontSize: 12,
  lineHeight: 1.4,
  padding: "3px 9px",
  borderRadius: 8,
  border: `1px solid ${T.primaryBorder}`,
  background: T.surface,
  color: T.primary,
  cursor: "pointer",
  textAlign: "left",
  maxWidth: "100%",
  overflowWrap: "anywhere",
};
const sugOn: CSSProperties = { ...sugText, background: T.primary, color: T.surface, border: `1px solid ${T.primary}` };
const sugNew: CSSProperties = {
  fontSize: 10.5,
  fontWeight: 700,
  color: T.surface,
  background: T.dangerStrong,
  borderRadius: 6,
  padding: "1px 5px",
};
const sugSource: CSSProperties = {
  border: "none",
  background: T.surfaceAlt,
  borderRadius: 6,
  padding: "2px 7px",
  fontSize: 11.5,
  color: T.textMuted,
  cursor: "pointer",
  maxWidth: 190,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const sideTabs: CSSProperties = { display: "flex", borderBottom: `1px solid ${T.divider}`, background: T.surface, flexShrink: 0 };
const sideTab: CSSProperties = {
  whiteSpace: "nowrap",
  flex: 1,
  padding: "10px 6px",
  border: "none",
  borderBottom: "2px solid transparent",
  background: "none",
  fontSize: 13.5,
  color: T.textMuted,
  cursor: "pointer",
};
const sideTabOn: CSSProperties = { ...sideTab, color: T.primary, fontWeight: 700, borderBottom: `2px solid ${T.primary}` };
const dropCover: CSSProperties = {
  position: "absolute",
  inset: 8,
  zIndex: 20,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 12,
  border: `3px dashed ${T.primary}`,
  background: "rgba(238,243,253,0.93)",
  color: T.primary,
  fontSize: 18,
  fontWeight: 700,
  pointerEvents: "none",
};
const calChip: CSSProperties = {
  fontSize: 11.5,
  padding: "3px 8px",
  borderRadius: 999,
  border: `1px solid ${T.primaryBorder}`,
  background: T.surface,
  color: T.primary,
  cursor: "pointer",
  maxWidth: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const calAutoNote: CSSProperties = { fontSize: 11.5, color: T.primary, fontWeight: 600, marginTop: 4 };
const calBody: CSSProperties = { height: 10 };
const calBtn: CSSProperties = {
  padding: "7px 12px",
  borderRadius: 7,
  border: "none",
  background: T.primary,
  color: T.surface,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};
const calTitle: CSSProperties = { fontSize: 14, fontWeight: 700, color: T.text };
const calIntro: CSSProperties = { margin: "3px 0 12px", fontSize: 12.5, color: T.textMuted, lineHeight: 1.5 };
const calFocusBox: CSSProperties = { marginBottom: 10, padding: "6px 9px", borderLeft: `3px solid ${T.warning}`, background: T.warningBg, fontSize: 12.5, color: T.textSub, overflowWrap: "anywhere" };
const calHintBox: CSSProperties = { display: "flex", alignItems: "center", margin: "12px 0", borderRadius: 8, background: T.travelBg, border: `1px solid ${T.travelBorder}` };
const calHintBtn: CSSProperties = { flex: 1, minWidth: 0, padding: "9px 12px", border: "none", background: "none", textAlign: "left", fontSize: 13, color: T.text, cursor: "pointer", fontFamily: "inherit" };
const calHintX: CSSProperties = { padding: "9px 12px", border: "none", background: "none", color: T.textFaint, fontSize: 13, cursor: "pointer" };
const calDone: CSSProperties = { fontSize: 13, color: T.textSub };
const calDoneRow: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const calLink: CSSProperties = {
  marginLeft: "auto",
  border: "none",
  background: "none",
  padding: 0,
  fontSize: 12,
  color: T.textFaint,
  textDecoration: "underline",
  cursor: "pointer",
};
const calForeign: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 6,
  marginTop: 8,
  padding: "8px 10px",
  borderRadius: 8,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  fontSize: 12.5,
  color: T.warningText,
};
const calErr: CSSProperties = { marginTop: 8, fontSize: 12.5, color: T.danger, fontWeight: 600 };
// 실험실: 통신비 추가
const phoneBox: CSSProperties = {
  position: "relative",
  marginTop: 14,
  padding: 12,
  borderRadius: 10,
  border: `1px dashed ${T.borderStrong}`,
  background: T.surfaceAlt,
};
const phoneHead: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 14,
  fontWeight: 700,
  color: T.text,
};
const phoneItem: CSSProperties = {
  background: T.surface,
  border: `1px solid ${T.border}`,
  borderRadius: 8,
  padding: "8px 10px",
  marginBottom: 8,
};
const phoneFileRow: CSSProperties = { display: "flex", alignItems: "center", gap: 8, marginBottom: 6 };
const phoneFileName: CSSProperties = {
  flex: 1,
  minWidth: 0,
  fontSize: 12.5,
  color: T.textSub,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const phoneRemove: CSSProperties = {
  border: "none",
  background: "transparent",
  color: T.textFaint,
  cursor: "pointer",
  fontSize: 14,
};
const phoneFields: CSSProperties = { display: "flex", gap: 6, flexWrap: "wrap" };
const phoneAddBtn: CSSProperties = {
  width: "100%",
  padding: "9px 12px",
  borderRadius: 8,
  border: `1px solid ${T.primaryBorder}`,
  background: T.primaryBg,
  color: T.primary,
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
};
const finalSection: CSSProperties = { marginTop: 12 };
const receiptOk: CSSProperties = { fontSize: 11.5, color: T.success };
const memoRow: CSSProperties = { display: "flex", alignItems: "center", gap: 2, marginTop: 4 };
const memoForget: CSSProperties = {
  border: "none",
  background: "none",
  color: T.textFaint,
  fontSize: 11,
  cursor: "pointer",
  padding: "2px 4px",
};
const receiptCheck: CSSProperties = { fontSize: 12, color: T.warning, fontWeight: 600 };
const receiptMissingText: CSSProperties = {
  fontSize: 11.5,
  color: T.danger,
  fontWeight: 600,
};
const leftoverBox: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 8,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  fontSize: 12.5,
  marginBottom: 8,
};
const refundBox: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 8,
  background: T.successBg,
  border: `1px solid ${T.successBorder}`,
  fontSize: 12.5,
  marginBottom: 8,
};
const refundSummary: CSSProperties = { cursor: "pointer", fontWeight: 600, color: T.success };
const refundRow: CSSProperties = {
  padding: "4px 0",
  borderTop: `1px solid ${T.successBorder}`,
  color: T.success,
};
const leftoverSummary: CSSProperties = {
  cursor: "pointer",
  fontWeight: 600,
  color: T.warningText,
};
const leftoverRow: CSSProperties = {
  padding: "4px 0",
  borderTop: `1px solid ${T.warningBorder}`,
  color: T.warningText,
};
const finalHeader: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  fontSize: 13.5,
  fontWeight: 700,
  color: T.text,
  padding: "6px 0",
  borderBottom: `2px solid ${T.divider}`,
};
const finalRow: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "8px 0",
  borderBottom: `1px solid ${T.divider}`,
};
const finalRowWarn: CSSProperties = {
  ...finalRow,
  background: T.dangerBgSoft,
  borderLeft: `3px solid ${T.dangerStrong}`,
  paddingLeft: 6,
};
const finalRowOtherMonth: CSSProperties = {
  background: T.warningBg,
  borderLeft: `3px solid ${T.warning}`,
  paddingLeft: 6,
};
const finalRowTop: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "baseline",
  fontSize: 12.5,
};
const finalIdx: CSSProperties = {
  color: T.textFaint,
  minWidth: 18,
  fontVariantNumeric: "tabular-nums",
};
const finalSelect: CSSProperties = {
  width: "100%",
  padding: "5px 8px",
  borderRadius: 6,
  border: `1px solid ${T.border}`,
  fontSize: 12,
};
const select: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: 8,
  border: `1px solid ${T.borderStrong}`,
  fontSize: 13,
};
const learnRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 12,
  color: T.text,
  cursor: "pointer",
};
const learnTextOff: CSSProperties = { color: T.warning };
const modalActions: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
};
const ghostBtn: CSSProperties = {
  padding: "10px 18px",
  whiteSpace: "nowrap",
  flexShrink: 0,
  borderRadius: 10,
  border: `1px solid ${T.borderStrong}`,
  background: T.surface,
  color: T.textMuted,
  fontSize: 14,
  cursor: "pointer",
};
const primaryBtn: CSSProperties = {
  padding: "10px 18px",
  borderRadius: 10,
  border: "none",
  background: T.primary,
  color: T.surface,
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
};

const menuBtn: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 38,
  height: 38,
  borderRadius: 10,
  border: `1px solid ${T.divider}`,
  background: T.surface,
  color: T.textSub,
  cursor: "pointer",
};
const menuBtnOpen: CSSProperties = { ...menuBtn, background: T.surfaceAlt, borderColor: T.border };
const menuBackdrop: CSSProperties = { position: "fixed", inset: 0, zIndex: 40 };
const menuPanel: CSSProperties = {
  position: "absolute",
  right: 0,
  top: 44,
  zIndex: 41,
  width: 250,
  display: "flex",
  flexDirection: "column",
  padding: 6,
  background: T.surface,
  border: `1px solid ${T.divider}`,
  borderRadius: 12,
  boxShadow: "0 10px 32px rgba(0,0,0,0.12)",
};
const menuItem: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "10px 12px",
  borderRadius: 8,
  fontSize: 14,
  fontWeight: 600,
  color: T.text,
  textDecoration: "none",
};
const menuVer: CSSProperties = { marginLeft: "auto", fontSize: 12, fontWeight: 500, color: T.textFaint };
const menuBug: CSSProperties = {
  margin: "6px 2px 2px",
  padding: "10px 10px 12px",
  borderTop: `1px solid ${T.divider}`,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 6,
};
const menuBugTitle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: 13,
  fontWeight: 700,
  color: T.text,
};
const menuBugSub: CSSProperties = { fontSize: 12, color: T.textMuted, lineHeight: 1.6, whiteSpace: "nowrap" };
const readerLine: CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
  margin: "0 0 14px",
  fontSize: 13,
  fontWeight: 600,
  color: T.textSub,
};
const readerSwitch: CSSProperties = {
  marginLeft: "auto",
  border: "none",
  background: "none",
  padding: 0,
  fontSize: 12,
  fontWeight: 600,
  color: T.textFaint,
  textDecoration: "underline",
  cursor: "pointer",
};
const headerRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
  rowGap: 10,
  paddingBottom: 16,
  marginBottom: 18,
  borderBottom: `1px solid ${T.divider}`,
};
const footer: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
  marginTop: 24,
  paddingTop: 14,
  borderTop: `1px solid ${T.divider}`,
  fontSize: 12,
  color: T.textFaint,
};
const wechatIcon: CSSProperties = { borderRadius: 4, flexShrink: 0 };
const versionInline: CSSProperties = {
  marginLeft: "auto",
  color: T.textFaint,
  userSelect: "none",
};
const privacyNote: CSSProperties = { flex: 1, minWidth: 0, fontSize: 11, color: T.textFaint };
const modelBadge: CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: T.ai,
  background: T.surface,
  border: `1px solid ${T.aiBorder}`,
  borderRadius: 999,
  padding: "1px 8px",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};
const ocrMark: CSSProperties = {
  flexShrink: 0,
  fontSize: 10.5,
  fontWeight: 800,
  color: T.surface,
  background: T.ocr,
  borderRadius: 6,
  padding: "4px 5px",
  letterSpacing: 0.5,
};
const readModeLabel: CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: T.textMuted,
  marginBottom: 6,
};
const readModeSeg: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 6,
};
const segBase: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
  padding: "9px 12px",
  borderRadius: T.radiusSm,
  fontSize: 13.5,
  fontWeight: 700,
  cursor: "pointer",
  textAlign: "left",
};
const segOff: CSSProperties = {
  ...segBase,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textMuted,
};
const segOcrOn: CSSProperties = {
  ...segBase,
  border: `2px solid ${T.ocr}`,
  background: T.ocrBg,
  color: T.ocr,
};
const segAiOn: CSSProperties = {
  ...segBase,
  border: `2px solid ${T.ai}`,
  background: T.aiBg,
  color: T.ai,
};
const segSub: CSSProperties = { fontSize: 11.5, fontWeight: 500, opacity: 0.85 };
const readModeHintBase: CSSProperties = {
  marginTop: 6,
  padding: "7px 10px",
  borderRadius: T.radiusSm,
  fontSize: 12,
  lineHeight: 1.5,
};
const readModeHintOcr: CSSProperties = {
  ...readModeHintBase,
  background: T.ocrBg,
  color: T.ocr,
  border: `1px solid ${T.ocrBorder}`,
};
const readModeHintAi: CSSProperties = {
  ...readModeHintBase,
  background: T.aiBg,
  color: T.ai,
  border: `1px solid ${T.aiBorder}`,
};
const nameInline: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  marginRight: "auto",
  fontSize: 12.5,
  fontWeight: 600,
  color: T.textMuted,
};
const nameInputInline: CSSProperties = {
  padding: "8px 10px",
  borderRadius: T.radiusSm,
  border: `1px solid ${T.border}`,
  fontSize: 13,
  width: 190,
};
const reviewItemSelected: CSSProperties = {
  background: T.primaryBg,
  boxShadow: `inset 3px 0 0 ${T.primary}`,
  paddingLeft: 10,
  paddingRight: 6,
  borderRadius: 6,
};
const needBox: CSSProperties = {
  border: `1px solid ${T.warningBorder}`,
  background: T.surface,
  borderRadius: T.radius,
  padding: "4px 12px 8px",
  marginBottom: 12,
};
const needHead: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "8px 0 4px",
  fontSize: 14,
  fontWeight: 700,
  color: T.warningText,
};
const sameHint: CSSProperties = {
  fontSize: 12,
  color: T.primary,
  background: T.primaryBg,
  borderRadius: 6,
  padding: "3px 8px",
  alignSelf: "flex-start",
};
const finalRowSelected: CSSProperties = {
  background: T.primaryBg,
  boxShadow: `inset 3px 0 0 ${T.primary}`,
  paddingLeft: 8,
};
const finalBodyTwoCol: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 0.85fr)",
  gap: 16,
  flex: 1,
  minHeight: 0,
};
const seg: CSSProperties = {
  padding: "4px 9px",
  border: "none",
  borderRadius: 6,
  background: "transparent",
  color: T.textMuted,
  fontSize: 12.5,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
const segOn: CSSProperties = { ...seg, background: T.surface, color: T.primary, fontWeight: 700, boxShadow: "0 1px 3px rgba(0,0,0,0.12)" };
const segWrap: CSSProperties = { display: "inline-flex", gap: 2, padding: 2, borderRadius: 8, background: T.surfaceAlt, border: `1px solid ${T.border}` };
const previewPanel: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  marginBottom: 16,
  border: `1px solid ${T.divider}`,
  borderRadius: T.radius,
  background: T.surfaceAlt,
  overflow: "hidden",
};
const previewPanelCompact: CSSProperties = {
  ...previewPanel,
  marginBottom: 10,
  flexShrink: 0,
};
const previewHead: CSSProperties = {
  padding: "8px 12px",
  fontSize: 12.5,
  color: T.textSub,
  borderBottom: `1px solid ${T.divider}`,
  background: T.surface,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const previewBody: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: 12,
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "center",
};
const previewBodyCompact: CSSProperties = {
  ...previewBody,
  maxHeight: 220,
};
const previewEmpty: CSSProperties = {
  margin: "auto",
  fontSize: 12.5,
  color: T.textFaint,
  textAlign: "center",
  padding: 20,
};
const previewPair: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 8,
  width: "100%",
};
const previewImg: CSSProperties = {
  display: "block",
  width: "100%",
  height: "auto",
  background: T.surface,
  borderRadius: 6,
  boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
};
const aiToggleRow: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  margin: "10px 0 14px",
  padding: "10px 12px",
  borderRadius: 8,
  background: T.surfaceAlt,
  border: `1px solid ${T.divider}`,
  fontSize: 13,
  color: T.textSub,
  cursor: "pointer",
  lineHeight: 1.5,
};
const aiToggleBadge: CSSProperties = {
  fontSize: 11.5,
  color: T.textMuted,
  background: T.divider,
  borderRadius: 6,
  padding: "1px 6px",
};
const aiToggleHint: CSSProperties = { fontSize: 12, color: T.textFaint };
const primaryBtnDisabled: CSSProperties = {
  ...primaryBtn,
  background: T.borderStrong,
  cursor: "not-allowed",
};

const fileList: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  margin: "-6px 0 14px",
};
const fileChip: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "8px 10px",
  borderRadius: 8,
  background: T.surfaceAlt,
  fontSize: 13,
  color: T.textSub,
};
const removeBtn: CSSProperties = {
  border: "none",
  background: "transparent",
  color: T.textFaint,
  fontSize: 15,
  lineHeight: 1,
  cursor: "pointer",
  padding: 2,
};
const manualBox: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: "8px 10px",
  marginTop: 6,
  borderRadius: 8,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
};
const manualLabel: CSSProperties = {
  fontSize: 12,
  color: T.warning,
  fontWeight: 600,
};
const manualInput: CSSProperties = {
  padding: "7px 9px",
  borderRadius: 7,
  border: `1px solid ${T.border}`,
  fontSize: 13,
};
const listDetails: CSSProperties = {
  border: `1px solid ${T.divider}`,
  borderRadius: 10,
  background: T.surface,
  padding: "4px 8px",
};
const listSummary: CSSProperties = {
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 600,
  color: T.text,
  padding: "6px 2px",
};
const listWrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  marginTop: 4,
  maxHeight: 280,
  overflowY: "auto",
};
const listRow: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "baseline",
  fontSize: 12.5,
  padding: "4px 2px",
  borderTop: `1px solid ${T.divider}`,
};
const listDate: CSSProperties = {
  color: T.textFaint,
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
  minWidth: 116,
};
const listMerchant: CSSProperties = {
  flex: 1,
  color: T.text,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const listAmount: CSSProperties = {
  color: T.text,
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};
const listCat: CSSProperties = {
  color: T.textFaint,
  whiteSpace: "nowrap",
  maxWidth: 120,
  overflow: "hidden",
  textOverflow: "ellipsis",
};
