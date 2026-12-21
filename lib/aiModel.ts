// AI 모델 공통 설정 (분류용 · 영수증 인식용).
// gpt-5-mini 는 2026-12-11 종료 예정이라 기본값을 gpt-5.6-luna 로 바꿨다.
// luna: 5.6 세대의 가장 가벼운 모델, 이미지 입력 지원, gpt-5-mini 보다 저렴.
// Vercel 환경변수 OPENAI_MODEL(분류) / OPENAI_VISION_MODEL(영수증)로 바꿀 수 있다.
export const DEFAULT_AI_MODEL = "gpt-5.6-luna";

// '내 기록 넣기'·제출 전 점검·글로 고치기용. 어떤 형식의 글이든 이해해야 해서 한 단계 똑똑한 모델을 쓴다.
// Vercel 환경변수 OPENAI_RECORD_MODEL 로 바꿀 수 있다.
export const RECORD_AI_MODEL = "gpt-6.1-terra";

// 녹음 받아쓰기용 (OPENAI_VOICE_MODEL 로 바꿀 수 있다). 1분에 $0.0045.
export const VOICE_AI_MODEL = "gpt-transcribe";

// ⚠️ 모델을 바꿀 때(위 기본값 또는 Vercel 환경변수) 꼭 같이 고칠 것
//   1) AI_PRICE: 새 모델의 100만 토큰당 달러 [입력, 출력]. 없으면 관리자 "전체 사용량"에 "가격 모름"으로 뜨고
//      예상 비용 합계에서 빠진다. 지난 기록의 비용 계산에 쓰이므로 이전 모델 가격은 지우지 않는다.
//   2) KRW_PER_USD: 환율이 많이 달라졌으면 함께 수정.
//   가격은 OpenAI 공식 가격표에서 확인한다. (아래 값은 2026-12-21 공식 가격표에서 확인)
export const AI_PRICE: Record<string, [number, number]> = {
  "gpt-5.6-luna": [0.2, 1.2],
  "gpt-6-luna": [0.1, 0.5],
  "gpt-6.1-terra": [1, 5],
  "gpt-6.2-sol": [2, 10],
  "gpt-transcribe": [75, 0], // 토큰이 아니라 초: 100만 초당 $75 = 1분에 $0.0045
};
export const KRW_PER_USD = 1400;

// GPT-5·6·o 계열(추론 모델)은 temperature 를 보내면 400 오류가 나므로
// reasoning_effort 를 대신 보낸다.
export function isReasoningModel(model: string): boolean {
  return /^(gpt-[5-9]|o\d)/i.test(model);
}
