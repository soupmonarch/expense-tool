import { NextRequest, NextResponse } from "next/server";
import OpenAI, { toFile } from "openai";
import { NO_KEY } from "@/lib/aiCall";
import { VOICE_AI_MODEL } from "@/lib/aiModel";
import { recordAiUsage } from "@/lib/aiUsage";

export const runtime = "nodejs";
export const maxDuration = 60;

// 녹음 한 조각(16kHz 모노 WAV, 2분 이내)을 글로 받아쓴다. 소리와 글은 저장하지 않는다.
export async function POST(req: NextRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: NO_KEY }, { status: 503 });
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length < 100 || buf.length > 4_300_000 || buf.toString("latin1", 0, 4) !== "RIFF")
    return NextResponse.json({ error: "녹음을 읽을 수 없어요." }, { status: 400 });
  const model = process.env.OPENAI_VOICE_MODEL || VOICE_AI_MODEL;
  try {
    const client = new OpenAI({ apiKey, timeout: 55_000, maxRetries: 0 });
    const ask = async (hints: object) =>
      client.audio.transcriptions.create({
        model,
        file: await toFile(buf, "part.wav", { type: "audio/wav" }),
        prompt: "업무 메모 녹음이다. 만난 회사와 사람, 식사, 출장, 날짜, 금액 이야기가 나온다.",
        ...hints,
      } as any);
    let r: { text?: string };
    try {
      r = await ask({ languages: ["ko", "en", "zh"] });
    } catch (e) {
      if ((e as { status?: number }).status !== 400) throw e;
      r = await ask({}); // 언어 힌트를 받지 않는 모델이면 빼고 다시
    }
    // 받아쓰기는 시간으로 값을 매기므로 토큰 대신 초를 적는다
    await recordAiUsage("voice", model, { prompt_tokens: (buf.length - 44) / 32_000 });
    return NextResponse.json({ text: String(r.text || "").slice(0, 10_000) });
  } catch (e) {
    console.error("transcribe failed:", (e as Error).message?.slice(0, 200));
    return NextResponse.json({ error: "녹음을 받아쓰지 못했어요. 잠시 뒤 다시 해 주세요." }, { status: 502 });
  }
}
