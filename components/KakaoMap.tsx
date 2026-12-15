"use client";

// 카카오 지도에 자동차 경로 하나를 그린다. (지도 SDK 는 처음 쓸 때 한 번만 불러온다)
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { T } from "@/lib/theme";
import type { Place } from "@/lib/carAllowance";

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
  path: number[];
}
export interface KakaoMapHandle {
  el: () => HTMLDivElement | null;
  show: (r: MapRoute) => Promise<void>; // 지도 그림이 다 뜨면 끝난다
}

const KakaoMap = forwardRef<KakaoMapHandle, { route: MapRoute | null }>(function KakaoMap({ route }, ref) {
  const box = useRef<HTMLDivElement | null>(null);
  const map = useRef<any>(null);
  const drawn = useRef<any[]>([]);
  const [err, setErr] = useState<string | null>(null);

  async function show(r: MapRoute) {
    const maps = await loadSdk();
    if (!box.current) return;
    const at = (p: Place) => new maps.LatLng(p.y, p.x);
    if (!map.current) map.current = new maps.Map(box.current, { center: at(r.from), level: 8 });
    const m = map.current;
    m.relayout();
    drawn.current.forEach((d) => d.setMap(null));
    const line: any[] = [];
    for (let i = 0; i + 1 < r.path.length; i += 2) line.push(new maps.LatLng(r.path[i + 1], r.path[i]));
    if (line.length === 0) line.push(at(r.from), at(r.to));
    const bounds = new maps.LatLngBounds();
    [at(r.from), at(r.to), ...line].forEach((p) => bounds.extend(p));
    const label = (p: Place, text: string, color: string) => {
      const d = document.createElement("div");
      d.textContent = `${text} ${p.name}`;
      d.style.cssText = `background:${color};color:#fff;font:700 12px/1 sans-serif;padding:6px 9px;border-radius:14px;box-shadow:0 1px 4px rgba(0,0,0,.4);white-space:nowrap`;
      return new maps.CustomOverlay({ position: at(p), content: d, yAnchor: 1.2, map: m });
    };
    drawn.current = [
      new maps.Polyline({ path: line, strokeWeight: 6, strokeColor: "#2d6cdf", strokeOpacity: 0.9, map: m }),
      label(r.from, "출발", "#1e874b"),
      label(r.to, "도착", "#c0392b"),
    ];
    await new Promise<void>((res) => {
      const done = () => {
        maps.event.removeListener(m, "tilesloaded", done);
        clearTimeout(timer);
        res();
      };
      const timer = setTimeout(done, 3000);
      maps.event.addListener(m, "tilesloaded", done);
      m.setBounds(bounds, 60, 60, 40, 60);
    });
  }

  useImperativeHandle(ref, () => ({ el: () => box.current, show }));
  useEffect(() => {
    if (!route) return;
    setErr(null);
    show(route).catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.path, route?.from.name, route?.to.name]);

  return (
    <div>
      <div ref={box} style={{ ...frame, ...(err ? { display: "none" } : null) }} />
      {err && <div style={errBox}>{err} 네이버지도·카카오맵 화면을 캡처해서 아래 구간 칸에 붙여 넣어도 돼요.</div>}
    </div>
  );
});
export default KakaoMap;

const frame: CSSProperties = {
  width: "100%",
  height: 360,
  borderRadius: 0, // 모서리를 깎으면 지도의 로고가 잘린다
  border: `1px solid ${T.border}`,
  background: T.surfaceAlt,
  overflow: "hidden",
};
const errBox: CSSProperties = {
  fontSize: 12.5,
  color: T.warningText,
  background: T.warningBg,
  border: `1px solid ${T.warningBorder}`,
  borderRadius: 8,
  padding: "8px 10px",
};
