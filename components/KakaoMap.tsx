"use client";

// 왼쪽에 경로 목록(시간·거리·통행료), 오른쪽 카카오 지도에 그 경로들을 그린다. (지도 SDK 는 처음 쓸 때 한 번만 불러온다)
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { T } from "@/lib/theme";
import type { Place, RouteOption } from "@/lib/carAllowance";

export const MAP_KEY = process.env.NEXT_PUBLIC_KAKAO_JS_KEY || "";

let loading: Promise<any> | null = null;
function loadSdk(): Promise<any> {
  const w = window as any;
  if (w.kakao?.maps?.Map) return Promise.resolve(w.kakao.maps);
  if (!MAP_KEY) return Promise.reject(new Error("카카오 지도 키가 없어요."));
  loading ??= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=${encodeURIComponent(MAP_KEY)}`;
    s.onload = () => w.kakao.maps.load(() => res(w.kakao.maps));
    s.onerror = () => {
      loading = null;
      rej(new Error("카카오 지도를 불러오지 못했어요."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export interface MapRoute {
  from: Place;
  to: Place;
  routes: RouteOption[];
  pick: number;
  at?: string;
}
export interface KakaoMapHandle {
  el: () => HTMLDivElement | null; // 목록과 지도를 함께 담은 칸 (이대로 찍는다)
  show: (r: MapRoute) => Promise<void>; // 지도 그림이 다 뜨면 끝난다
}

const won = (n: number) => n.toLocaleString("ko-KR");
export const timeText = (sec: number) => {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}`;
};
export const distText = (m: number) => (m < 1000 ? `${m}m` : `${(Math.floor(m / 100) / 10).toFixed(1)}km`);

function tagOf(routes: RouteOption[], i: number): string {
  const r = routes[i];
  const tags = i === 0 ? ["추천"] : [];
  if (routes.length > 1) {
    if (r.seconds === Math.min(...routes.map((x) => x.seconds))) tags.push("최단 시간");
    if (r.meters === Math.min(...routes.map((x) => x.meters))) tags.push("최단 거리");
    if (r.toll === 0 && routes.some((x) => x.toll > 0)) tags.push("무료 도로");
  }
  return tags.join(" · ") || `경로 ${i + 1}`;
}

// 시간·거리 말풍선을 놓을 자리: 다른 경로와 가장 멀리 떨어진 점
function bubbleSpot(routes: RouteOption[], i: number): [number, number] | null {
  const sample = (p: number[]) => {
    const n = p.length / 2;
    const out: [number, number][] = [];
    for (let k = 1; k < 40; k++) {
      const j = Math.floor((n * k) / 40);
      if (j < n) out.push([p[j * 2], p[j * 2 + 1]]);
    }
    return out;
  };
  const mine = sample(routes[i].path);
  const others = routes.filter((_, k) => k !== i).flatMap((r) => sample(r.path));
  if (others.length === 0) return mine[Math.floor(mine.length / 2)] ?? null;
  let best: [number, number] | null = null;
  let far = -1;
  for (const p of mine) {
    const d = Math.min(...others.map((o) => (o[0] - p[0]) ** 2 + (o[1] - p[1]) ** 2));
    if (d > far) [best, far] = [p, d];
  }
  return best;
}

const KakaoMap = forwardRef<KakaoMapHandle, { route: MapRoute | null; onPick?: (i: number) => void }>(function KakaoMap(
  { route, onPick },
  ref,
) {
  const all = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const map = useRef<any>(null);
  const drawn = useRef<any[]>([]);
  const [view, setView] = useState<MapRoute | null>(route); // 목록에 보이는 구간 (지도와 같이 바뀐다)
  const [err, setErr] = useState<string | null>(null);

  async function show(r: MapRoute) {
    setView(r);
    const maps = await loadSdk();
    if (!box.current) return;
    const at = (p: Place) => new maps.LatLng(p.y, p.x);
    if (!map.current) map.current = new maps.Map(box.current, { center: at(r.from), level: 8 });
    const m = map.current;
    m.relayout();
    drawn.current.forEach((d) => d.setMap(null));
    drawn.current = [];
    const bounds = new maps.LatLngBounds();
    bounds.extend(at(r.from));
    bounds.extend(at(r.to));
    const overlay = (position: any, text: string, css: string, yAnchor: number, zIndex: number) => {
      const d = document.createElement("div");
      d.textContent = text;
      d.style.cssText = `font:700 12px/1 sans-serif;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.35);${css}`;
      drawn.current.push(new maps.CustomOverlay({ position, content: d, yAnchor, zIndex, map: m }));
    };
    r.routes.forEach((o, i) => {
      const on = i === r.pick;
      const path: any[] = [];
      for (let k = 0; k + 1 < o.path.length; k += 2) path.push(new maps.LatLng(o.path[k + 1], o.path[k]));
      path.forEach((p) => bounds.extend(p));
      drawn.current.push(
        new maps.Polyline({
          path,
          strokeWeight: on ? 7 : 5,
          strokeColor: on ? "#2d6cdf" : "#7d8794",
          strokeOpacity: on ? 0.95 : 0.75,
          zIndex: on ? 3 : 1,
          map: m,
        }),
      );
      const spot = bubbleSpot(r.routes, i);
      if (spot)
        overlay(
          new maps.LatLng(spot[1], spot[0]),
          `${timeText(o.seconds)} · ${distText(o.meters)}`,
          on
            ? "background:#2d6cdf;color:#fff;padding:6px 8px;border-radius:6px"
            : "background:#fff;color:#4a5360;padding:5px 7px;border-radius:6px;border:1px solid #7d8794",
          1.3,
          on ? 5 : 4,
        );
    });
    const end = (p: Place, text: string, color: string) =>
      overlay(at(p), `${text} ${p.name}`, `background:${color};color:#fff;padding:6px 9px;border-radius:14px`, 1.2, 6);
    end(r.from, "출발", "#1e874b");
    end(r.to, "도착", "#c0392b");
    await new Promise<void>((res) => {
      const done = () => {
        maps.event.removeListener(m, "tilesloaded", done);
        clearTimeout(timer);
        res();
      };
      const timer = setTimeout(done, 3000);
      maps.event.addListener(m, "tilesloaded", done);
      m.setBounds(bounds, 50, 50, 35, 50);
    });
  }

  useImperativeHandle(ref, () => ({ el: () => all.current, show }));
  useEffect(() => {
    if (!route) return;
    setErr(null);
    show(route).catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.routes, route?.pick, route?.from.name, route?.to.name]);

  return (
    <div>
      <div ref={all} style={frame}>
        {view && (
          <div style={panel}>
            <div style={{ padding: "10px 12px", borderBottom: `1px solid ${T.border}`, lineHeight: 1.6 }}>
              <div style={ends}>
                <b style={{ color: "#1e874b" }}>출발</b> {view.from.name}
              </div>
              <div style={ends}>
                <b style={{ color: "#c0392b" }}>도착</b> {view.to.name}
              </div>
            </div>
            <div style={{ flex: 1 }}>
              {view.routes.map((o, i) => {
                const on = i === view.pick;
                return (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onPick?.(i)}
                    style={{ ...option, ...(on ? { background: T.primaryBg, boxShadow: `inset 4px 0 0 ${T.primary}` } : {}) }}
                  >
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: on ? T.primary : T.textMuted }}>
                      {tagOf(view.routes, i)}
                    </div>
                    <div style={{ margin: "3px 0 2px" }}>
                      <b style={{ fontSize: 17 }}>{timeText(o.seconds)}</b>
                      <b style={{ fontSize: 14, marginLeft: 8 }}>{distText(o.meters)}</b>
                    </div>
                    <div style={{ fontSize: 11.5, color: T.textMuted }}>
                      통행료 {o.toll > 0 ? `${won(o.toll)}원` : "없음"}
                    </div>
                  </button>
                );
              })}
            </div>
            {view.at && <div style={asOf}>{view.at} 교통 기준</div>}
          </div>
        )}
        <div ref={box} style={{ flex: "1 1 300px", minHeight: 260, ...(err ? { display: "none" } : null) }} />
      </div>
      {err && <div style={errBox}>{err} 네이버지도·카카오맵 화면을 캡처해서 구간 칸에 붙여 넣어도 돼요.</div>}
    </div>
  );
});
export default KakaoMap;

const frame: CSSProperties = {
  display: "flex",
  flexWrap: "wrap", // 휴대폰에서는 목록 아래에 지도
  width: "100%",
  boxSizing: "border-box",
  minHeight: 400,
  border: `1px solid ${T.border}`, // 모서리를 깎으면 지도의 로고가 잘린다
  background: T.surface,
  overflow: "hidden",
};
const panel: CSSProperties = {
  flex: "0 0 196px",
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  borderRight: `1px solid ${T.border}`,
  color: T.text,
};
const ends: CSSProperties = { fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const option: CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  border: "none",
  borderBottom: `1px solid ${T.border}`,
  background: "transparent",
  color: T.text,
  padding: "10px 12px 10px 14px",
  cursor: "pointer",
};
const asOf: CSSProperties = { fontSize: 11, color: T.textMuted, padding: "8px 12px" };
const errBox: CSSProperties = {
  fontSize: 12.5,
  color: T.warningText,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  borderRadius: 8,
  padding: "8px 10px",
  marginTop: 8,
};
