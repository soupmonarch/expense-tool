// 결제대행사(PSP) 키워드. 가맹점명이 이 목록 중 하나에만 해당하면(더 구체적인
// 정보가 없으면) 무엇을 결제했는지 알 수 없으므로 항상 사용자에게 수동 분류를
// 요청하고, 그 결과는 절대 학습하지 않는다.
export const PAYMENT_GATEWAY_KEYWORDS: string[] = [
  "alipay",
  "알리페이",
  "wechat",
  "weixin",
  "微信",
  "财付通",
  "tenpay",
  "위챗페이",
  "위챗",
  "paypal",
  "페이팔",
  "google pay",
  "googlepay",
  "구글페이",
  "apple pay",
  "applepay",
  "애플페이",
  "naver pay",
  "naverpay",
  "네이버페이",
  "네이버파이낸셜",
  "kakao pay",
  "kakaopay",
  "카카오페이",
  "payco",
  "페이코",
  "toss",
  "tosspayments",
  "토스페이",
  "토스페이먼츠",
  "smilepay",
  "스마일페이",
  "ssgpay",
  "ssg페이",
  "쓱페이",
  "coupay",
  "쿠페이",
  "11pay",
  "11페이",
  "lpay",
  "엘페이",
  "inicis",
  "이니시스",
  "kcp",
  "nicepay",
  "나이스페이",
  "danal",
  "다날",
  "settlebank",
  "세틀뱅크",
  "mobilians",
  "모빌리언스",
  "결제대행",
  "전자결제",
  "전자지급결제",
];

// 중국 출장 결제는 "ALIPAY*DIDI TAXI", "ALP*Railways", "WEIXIN*STARBUCKS" 처럼 알리페이·위챗페이
// 뒤에 실제 가게 이름이 붙는다. 뒤에 뜻 있는 이름이 있으면 결제대행사로 보지 않고 그 가게로 분류·학습한다.
const ALIPAY_PREFIX = /^\s*(alipay|alp|알리페이|weixin|wechat|wxp|微信|위챗)\s*[*＊]\s*/i;
// 뒤에 붙어도 무엇을 샀는지 알 수 없는 이름 (QRCode7032, OTHERRETAIL657, 숫자만)
const NO_MEANING = /^(qr\s*code|other\s*retail)?[\d\s*＊#._-]*$/i;
// 한 이름으로 음식·호텔 등 여러 가지를 결제하는 곳: 매번 확인한다.
const ALWAYS_ASK = /meituan|美团|美團/i;

// 알리페이 접두어 뒤의 가게 이름. 접두어가 없으면 null.
export function alipayShop(merchant: string): string | null {
  return ALIPAY_PREFIX.test(merchant) ? merchant.replace(ALIPAY_PREFIX, "").trim() : null;
}

export const hasNoMeaning = (shop: string): boolean => NO_MEANING.test(shop);

// 결제대행사 이름 앞뒤에 구분자(_ - * 공백 등)로 실제 가게 이름이 붙은 경우 그 가게 이름.
// 예) "카카오T대리_카카오페이" → "카카오T대리", "네이버페이 - 무신사" → "무신사".
// "카카오페이_0"(숫자뿐), "구글페이먼트"(붙어 있는 한 단어)처럼 가게를 알 수 없으면 null.
const SEP = "[\\s_\\-*＊·/()（）\\[\\]]";
const SEP_END = new RegExp(`${SEP}$`);
const SEP_START = new RegExp(`^${SEP}`);
const SEP_RUN = new RegExp(`${SEP}+`, "g");
const NOT_A_SHOP = /^(pay|payment|payments|페이|결제|\(?주\)?|주식회사|inc|ltd|co)$/i;
export function embeddedShop(merchant: string): string | null {
  const h = String(merchant || "").toLowerCase();
  const keys = [...PAYMENT_GATEWAY_KEYWORDS].sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const k = key.toLowerCase();
    const at = h.indexOf(k);
    if (at < 0) continue;
    const before = h.slice(0, at);
    const after = h.slice(at + k.length);
    if ((before && !SEP_END.test(before)) || (after && !SEP_START.test(after))) continue;
    const rest = `${merchant.slice(0, at)} ${merchant.slice(at + k.length)}`.replace(SEP_RUN, " ").trim();
    const letters = (rest.match(/[a-z가-힣\u4e00-\u9fff]/gi) || []).length;
    if (!rest || letters < 2 || hasNoMeaning(rest) || NOT_A_SHOP.test(rest)) return null;
    return rest;
  }
  return null;
}

// 가맹점명(merchant name)만 검사한다. 업종명(MCC)까지 검사하면 일반 가맹점이
// 과도하게 게이트웨이로 분류될 수 있으므로 검사 대상에서 제외한다.
export function isPaymentGateway(merchant: string | undefined | null): boolean {
  if (!merchant) return false;
  const h = String(merchant).toLowerCase().replace(/\s+/g, " ").trim();
  if (!h) return false;
  if (ALWAYS_ASK.test(h)) return true;
  const shop = alipayShop(h);
  if (shop !== null) return hasNoMeaning(shop) || isPaymentGateway(shop);
  const inner = embeddedShop(h);
  if (inner !== null) return isPaymentGateway(inner);
  return PAYMENT_GATEWAY_KEYWORDS.some((k) => h.includes(k.toLowerCase()));
}

// 약한 휴리스틱: 고정 목록에 없더라도 이름에 결제/페이류 토큰이 들어가면
// "결제대행사일 수도" 있다고 보고, 검토 팝업에서 사용자에게 PSP 여부를 물어본다.
// (확정이 아니라 제안용 — 사용자가 체크하면 그때 학습되어 다음부터 자동 인식)
const SUSPECT_TOKENS: string[] = [
  "페이",
  "pay",
  "결제",
  "페이먼츠",
  "payment",
  "핀테크",
  "fintech",
  "간편결제",
  "전자금융",
];

export function looksLikeGateway(merchant: string | undefined | null): boolean {
  if (!merchant) return false;
  const h = String(merchant).toLowerCase().replace(/\s+/g, " ").trim();
  if (!h) return false;
  if (isPaymentGateway(h)) return true;
  const shop = alipayShop(h);
  if (shop !== null) return looksLikeGateway(shop);
  const inner = embeddedShop(h);
  if (inner !== null) return looksLikeGateway(inner);
  return SUSPECT_TOKENS.some((k) => h.includes(k));
}

// 검토 팝업/관리 페이지에서 "PSP로 표시"를 의미하는 분류 sentinel 값.
export const PSP_MARK = "__GATEWAY__";

// 분류 기록(history)에서 '삭제'를 나타내는 표시값 (학습 데이터 / 결제대행사 삭제).
export const DELETED_MARK = "__DELETED__";
export const DELETED_GATEWAY_MARK = "__DELETED_GATEWAY__";

// 분류 기록의 category 값을 화면 표시용 문구로 바꾼다.
export function historyLabel(category: string): string {
  if (category === PSP_MARK) return "결제대행사로 등록";
  if (category === DELETED_MARK) return "🗑 학습 데이터 삭제";
  if (category === DELETED_GATEWAY_MARK) return "🗑 결제대행사 삭제";
  return category;
}
