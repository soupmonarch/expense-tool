// 엑셀 Description(O열) 문장 만들기. 회사 규칙: 반드시 영어 + 목적 + 날짜, 짧게.
//   기본:      "Business meal (2026.12.01)"  (가맹점명이 영어면 " - STARBUCKS" 를 붙인다)
//   캘린더:    "Meeting with A (2026.12.01)", "Transportation to Gangnam Station - A (2026.12.01)"
// 브라우저(검토 화면)와 서버(엑셀 생성)가 같이 쓰므로 Node 전용 기능을 쓰지 않는다.

import { alipayShop, embeddedShop, hasNoMeaning } from "./gateways";

const PURPOSE: Record<string, string> = {
  "KR-Tax and Surcharge - Other": "Tax and surcharge",
  "KR-Employee Training - External Training": "External training",
  "KR-Employee Training - External Instructor": "External instructor fee",
  "KR-Personnel Costs - Team Building": "Team building",
  "KR-Personnel Costs - Medical Examination": "Medical examination",
  "KR-Personnel Costs - Other Benefits": "Employee benefits",
  "KR-Personnel Costs - Employee Welfare Expenses": "Employee welfare",
  "KR-Employee Supplemental Insurance": "Employee insurance",
  "KR-Social Security Expenses": "Social security",
  "KR-Insurance - Property Insurance": "Property insurance",
  "KR-Insurance - Product Insurance": "Product insurance",
  "KR-Insurance - Vehicle Insurance": "Vehicle insurance",
  "KR-Lease Expenses - Warehouse rental": "Warehouse rent",
  "KR-Lease Expenses - Vehicle Rental": "Vehicle lease",
  "KR-Lease Expenses -Building and land rental": "Office rent",
  "KR-Office Expenses - Property Management Fees": "Property management fee",
  "KR-Freight": "Freight",
  "KR-Office Expenses - Courier and Postage Fees": "Courier and postage",
  "KR-ARTICLE OF CONSUMPTION-EXCIPIENT": "Consumables",
  "KR-Fuel charge": "Fuel",
  "KR-Office Expenses - Office Supplies": "Office supplies",
  "KR-TELEPHONE EXPENSES": "Telephone bill",
  "KR-Utilities - Electricity": "Electricity",
  "KR-Agency Fees - Audit Fees": "Audit fee",
  "KR-Agency Fees - Consultation Fees": "Consultation fee",
  "KR-Maintenance Costs - Maintenance Outsourcing Fees": "Maintenance service",
  "KR-Agency Fees - CERTIFICATION FEE": "Certification fee",
  "KR-Advertising and Promotion Expenses": "Advertising and promotion",
  "KR-EXHIBITION FEES": "Exhibition fee",
  "KR-Business Entertainment Expenses": "Business meal",
  "KR-Office Expenses - Software Costs": "Software subscription",
  "KR-Office Expenses - Printing Costs": "Printing",
  "KR-RECRUITING FEE": "Recruiting fee",
  "KR-Fixed assets": "Fixed asset purchase",
  "KR-Travel Costs - Travel Allowance": "Travel allowance",
  "KR-Overseas Business Travel - Airfare": "Flight",
  "KR-Overseas Business Travel - Accommodation": "Hotel",
  "KR-Overseas Business Travel - Other Transportation": "Transportation",
  "KR-Domestic Business Travel - Airfare": "Flight",
  "KR-Domestic Business Travel - Accommodation": "Hotel",
  "KR-Domestic Business Travel - Parking and Toll Charges": "Parking and toll",
  "KR-Domestic Business Travel - Other Transportation": "Transportation",
  "KR-Domestic Business Travel - Car Rental": "Car rental",
};

// 이동 관련 분류: 캘린더 일정이 있으면 "… to 목적지" 로 쓴다.
const TRAVEL_TO = new Set([
  "KR-Overseas Business Travel - Other Transportation",
  "KR-Domestic Business Travel - Other Transportation",
  "KR-Overseas Business Travel - Airfare",
  "KR-Domestic Business Travel - Airfare",
  "KR-Domestic Business Travel - Parking and Toll Charges",
  "KR-Domestic Business Travel - Car Rental",
  "KR-Fuel charge",
]);

// 엑셀에 쓰는 날짜 모양 "2026.12.01"
export function descDate(d?: string): string {
  const m = String(d || "").match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (!m) return "";
  return `${m[1]}.${m[2].padStart(2, "0")}.${m[3].padStart(2, "0")}`;
}

// 영어(라틴 문자)·숫자·기호로만 된 글자인지
export function isEnglish(s: string): boolean {
  return /[A-Za-z]/.test(s) && !/[^\x20-\x7EÀ-ɏ]/.test(s);
}

// Description 에 쓸 가게 이름. 중국 출장 결제는 "ALIPAY*MEITUAN", "ALP*DIDI TAXI" 처럼 찍히므로
// 앞의 알리페이 표시는 빼고, 뜻 없는 이름(QRCode7032 등)은 아예 넣지 않는다.
// (엑셀의 가맹점명, 영수증 짝짓기에는 원래 이름을 그대로 쓴다)
export function shopName(merchant?: string): string {
  const full = String(merchant || "").replace(/\s+/g, " ").trim();
  const shop = alipayShop(full);
  if (shop === null) return embeddedShop(full) ?? full;
  return hasNoMeaning(shop) ? "" : shop;
}

export function purposeOf(category: string): string {
  if (PURPOSE[category]) return PURPOSE[category];
  if (!category.startsWith("KR-")) return "Expense"; // 미분류
  const m = category.replace(/^KR-/, "").split(" - ");
  return m[m.length - 1]?.trim() || "Expense";
}

function withDate(text: string, date?: string): string {
  const d = descDate(date);
  return d ? `${text} (${d})` : text;
}

// 캘린더 없이 쓰는 기본 문장
export function defaultDescription(row: { category: string; merchant?: string; date?: string }): string {
  const merchant = shopName(row.merchant);
  let text = purposeOf(row.category);
  if (merchant && isEnglish(merchant) && merchant.length <= 30) text += ` - ${merchant}`;
  return withDate(text, row.date);
}

// 일정 제목에서 '미팅·회의·with' 같은 말을 떼어 상대(회사·사람) 이름만 남긴다.
export function counterpartOf(title: string): string {
  return title
    .replace(/[\[(（【][^\])）】]*[\])）】]/g, " ")
    .replace(/\b(meeting|mtg|meet|call|discussion|visit|lunch|dinner|with|w\/|weekly|daily|monthly|sync)\b/gi, " ")
    .replace(/(미팅|회의|면담|방문|점심|저녁|식사|와의|님|会议|拜访|会面|午餐|晚餐)/g, " ")
    .replace(/(^|\s)(와|과)(\s|$)/g, " ")
    .replace(/[\s,·/:|-]+/g, " ")
    .trim();
}

export function isOnlineLocation(loc: string): boolean {
  return /^https?:\/\//i.test(loc.trim()) || /zoom|teams|dingtalk|meeting\.|webex|google meet/i.test(loc);
}

// 캘린더 일정 하나로 만든 문장. 상대·장소는 영어로 바꾼 이름(names)이 있으면 그걸 쓴다.
export function calendarDescription(
  row: { category: string; date?: string },
  ev: { title: string; location?: string },
  names: Record<string, string> = {},
): string {
  const who = names[ev.title] || counterpartOf(ev.title) || ev.title.trim();
  const rawLoc = (ev.location || "").trim();
  const loc = rawLoc && !isOnlineLocation(rawLoc) ? names[rawLoc] || rawLoc : "";
  const placeOk = loc && loc.length <= 40;
  let text: string;
  if (TRAVEL_TO.has(row.category)) {
    const mode = purposeOf(row.category);
    text = placeOk ? `${mode} to ${loc} - ${who}` : `${mode} to meeting with ${who}`;
  } else if (row.category === "KR-Business Entertainment Expenses" || !PURPOSE[row.category]) {
    // 일정 제목에 점심·저녁이 있으면 그대로 살린다.
    const meal = /dinner|저녁|晚餐|晚宴/i.test(ev.title) ? "Dinner" : /lunch|점심|午餐/i.test(ev.title) ? "Lunch" : "Meeting";
    text = `${meal} with ${who}`;
  } else {
    text = `${purposeOf(row.category)} for meeting with ${who}`;
  }
  return withDate(text, row.date);
}

// '내 기록'에서 찾은 일로 만든 문장. 이동·출장 기록은 결제의 목적(주차, 택시 …)을 앞에 붙인다.
export function recordDescription(
  row: { category: string; date?: string },
  r: { kind: string; text: string; toEn: string; place: string },
): string {
  if (r.kind !== "drive" && r.kind !== "trip") return withDate(r.text, row.date);
  const to = r.toEn || r.place;
  return withDate(`${purposeOf(row.category)} - ${r.text}${to && !r.text.includes(to) ? `, ${to}` : ""}`.slice(0, 120), row.date);
}

// 새로고침(↻) 버튼용: 같은 결제를 다른 모양의 영어 문장으로. 첫 번째가 기본 문장이다.
// names 에는 한글·중국어 가맹점·일정 이름을 영어로 바꾼 값이 들어온다.
export function descriptionVariants(
  row: { category: string; merchant?: string; date?: string },
  ev: { title: string; location?: string } | undefined,
  names: Record<string, string> = {},
): string[] {
  const merchant = shopName(row.merchant);
  const shop = isEnglish(merchant) ? merchant : names[merchant] || "";
  const at = shop && shop.length <= 40 ? shop : "";
  const purpose = purposeOf(row.category);
  const meal = row.category === "KR-Business Entertainment Expenses";
  const list: string[] = [];
  const add = (text: string) => list.push(withDate(text, row.date));

  if (ev) {
    list.push(calendarDescription(row, ev, names));
    const who = names[ev.title] || counterpartOf(ev.title) || ev.title.trim();
    const rawLoc = (ev.location || "").trim();
    const loc = rawLoc && !isOnlineLocation(rawLoc) ? names[rawLoc] || rawLoc : "";
    const when = /dinner|저녁|晚餐|晚宴/i.test(ev.title) ? "dinner" : /lunch|점심|午餐/i.test(ev.title) ? "lunch" : "";
    if (TRAVEL_TO.has(row.category)) {
      add(`${purpose} to meet ${who}`);
      if (loc) add(`${purpose} to ${loc} for ${who} meeting`);
      add(`Business trip ${purpose.toLowerCase()} - ${who}`);
    } else if (meal) {
      add(when ? `Business ${when} with ${who}` : `Business meeting with ${who}`);
      add(`Meal expense for ${who} ${when || "meeting"}`);
      if (at) add(`${when ? when[0].toUpperCase() + when.slice(1) : "Meeting"} with ${who} at ${at}`);
      add(`Business entertainment - ${who}`);
    } else {
      add(`${purpose} - ${who} meeting`);
      add(`${purpose} related to meeting with ${who}`);
    }
  } else {
    list.push(defaultDescription(row));
    if (meal) {
      if (at) add(`Business meal at ${at}`);
      add("Meal expense");
      if (at) add(`Meal expense - ${at}`);
      add("Business entertainment expense");
    } else if (!row.category.startsWith("KR-")) {
      if (at) add(`Business expense - ${at}`);
      add("Business expense");
    } else {
      if (at) add(`${purpose} - ${at}`);
      add(`${purpose} for business`);
      if (at) add(`${purpose} at ${at}`);
      add(`Business expense - ${purpose.toLowerCase()}`);
    }
  }
  return [...new Set(list)];
}
