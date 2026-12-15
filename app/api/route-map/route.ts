import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Car Allowance 지도 (카카오). REST 키를 브라우저에 보이지 않으려고 서버가 대신 부른다.
//   GET ?q=회사이름                    → {places: [{name, address, x, y}]}
//   GET ?from=x,y&to=x,y              → {meters, path: [x, y, x, y, …]}
// 검색어와 좌표는 저장하지 않는다.

const XY = /^\d{2,3}(\.\d+)?,\d{2}(\.\d+)?$/;

async function kakao(url: string) {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) throw Object.assign(new Error("서버에 카카오 키가 없어요."), { status: 503 });
  const res = await fetch(url, {
    headers: { Authorization: `KakaoAK ${key}` },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    console.error("kakao error", res.status, (await res.text()).slice(0, 300));
    const msg =
      res.status === 429
        ? "오늘 카카오 무료 사용량을 다 썼어요. 거리를 직접 적어 주세요."
        : `카카오에서 답을 받지 못했어요 (${res.status}).`;
    throw Object.assign(new Error(msg), { status: 502 });
  }
  return res.json();
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  try {
    const q = (p.get("q") || "").trim().slice(0, 80);
    if (q) {
      const enc = encodeURIComponent(q);
      const kw = await kakao(`https://dapi.kakao.com/v2/local/search/keyword.json?size=8&query=${enc}`);
      let docs: any[] = kw.documents || [];
      // 회사 이름으로 안 나오면 주소로 한 번 더
      if (docs.length === 0)
        docs = (await kakao(`https://dapi.kakao.com/v2/local/search/address.json?size=8&query=${enc}`)).documents || [];
      return NextResponse.json({
        places: docs.map((d) => ({
          name: String(d.place_name || d.address_name || ""),
          address: String(d.road_address_name || d.road_address?.address_name || d.address_name || ""),
          x: Number(d.x),
          y: Number(d.y),
        })),
      });
    }
    const from = p.get("from") || "";
    const to = p.get("to") || "";
    if (!XY.test(from) || !XY.test(to))
      return NextResponse.json({ error: "장소를 먼저 골라 주세요." }, { status: 400 });
    const data = await kakao(
      `https://apis-navi.kakaomobility.com/v1/directions?priority=RECOMMEND&origin=${from}&destination=${to}`,
    );
    const route = data.routes?.[0];
    if (!route || route.result_code !== 0) {
      // 출발지와 도착지가 5m 안이면 104
      if (route?.result_code === 104) return NextResponse.json({ meters: 0, path: [] });
      return NextResponse.json({ error: "자동차 길을 찾지 못했어요. 거리를 직접 적어 주세요." }, { status: 404 });
    }
    const all: number[] = [];
    for (const s of route.sections || []) for (const r of s.roads || []) all.push(...(r.vertexes || []));
    // 화면에 선을 그릴 만큼만 솎아 낸다 (최대 약 1,500점, 끝점은 유지)
    const n = all.length / 2;
    const step = Math.max(1, Math.ceil(n / 1500));
    const path: number[] = [];
    for (let i = 0; i < n; i++) if (i % step === 0 || i === n - 1) path.push(all[i * 2], all[i * 2 + 1]);
    return NextResponse.json({ meters: Number(route.summary?.distance) || 0, path });
  } catch (e: any) {
    return NextResponse.json({ error: e?.status ? e.message : "지도 서비스에 연결하지 못했어요." }, { status: e?.status || 502 });
  }
}
