import { NextRequest, NextResponse } from "next/server";
import { isChatLogId, markChatUndone } from "@/lib/chatLog";

export const runtime = "nodejs";

// POST: 사용자가 되돌린 말 표시 (AI 가 잘못 알아들었을 수 있는 말을 찾기 위해)
export async function POST(req: NextRequest) {
  const { id } = await req.json().catch(() => ({ id: "" }));
  if (!isChatLogId(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  await markChatUndone(id);
  return NextResponse.json({ ok: true });
}
