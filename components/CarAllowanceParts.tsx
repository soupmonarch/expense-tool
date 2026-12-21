"use client";

// Car Allowance 창의 작은 부품들: 장소 찾기, 구간 거리, 그림 붙여 넣기
import { useEffect, useRef, useState, type ReactNode } from "react";
import { T } from "@/lib/theme";
import { legKm, mapGap, type Leg, type Place } from "@/lib/carAllowance";
import { shrinkImage } from "@/lib/mapCapture";
import * as S from "./carAllowanceStyles";

export const hasXY = (p: Place) => typeof p.x === "number" && typeof p.y === "number";
export const samePlace = (a: Place, b: Place) => a.name === b.name && a.x === b.x && a.y === b.y;

export async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `실패 (${res.status})`);
  return data;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, color: T.textSub }}>{label}</div>
      {children}
    </div>
  );
}

export function PlaceInput({
  place,
  home,
  onPick,
  onSaveHome,
}: {
  place: Place;
  home: Place | null;
  onPick: (p: Place) => void;
  onSaveHome: (p: Place) => void;
}) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Place[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function search() {
    const text = q.trim();
    if (!text) return;
    setMsg("찾는 중…");
    setList(null);
    try {
      const { places } = await getJson(`/api/route-map?q=${encodeURIComponent(text)}`);
      setList(places);
      setMsg(places.length ? null : "찾는 곳이 없어요. 주소로 찾아 보거나 이름만 넣어 주세요.");
    } catch (e) {
      setList([]);
      setMsg((e as Error).message);
    }
  }
  const pick = (p: Place) => {
    setQ("");
    setList(null);
    setMsg(null);
    onPick(p);
  };

  if (place.name)
    return (
      <div style={S.picked}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>{place.name}</b>
          {place.address && place.name !== "Home" && (
            <span style={{ color: T.textMuted, fontSize: 12 }}> {place.address}</span>
          )}
        </div>
        {place.name !== "Home" && hasXY(place) && (
          <button type="button" style={S.linkBtn} onClick={() => onSaveHome(place)}>
            집으로 저장
          </button>
        )}
        <button type="button" style={S.linkBtn} onClick={() => onPick({ name: "" })}>
          바꾸기
        </button>
      </div>
    );
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          style={S.input}
          placeholder="회사 이름이나 주소"
          value={q}
          maxLength={80}
          aria-label="장소 찾기"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              search();
            }
          }}
        />
        <button type="button" style={S.smallBtn} onClick={search}>
          찾기
        </button>
        {home && (
          <button type="button" style={S.smallBtn} onClick={() => pick(home)}>
            🏠 집
          </button>
        )}
      </div>
      {msg && <div style={S.hint}>{msg}</div>}
      {list && (
        <div style={S.results}>
          {list.map((p, i) => (
            <button key={i} type="button" style={S.resultBtn} onClick={() => pick(p)}>
              <b>{p.name}</b> <span style={{ color: T.textMuted }}>{p.address}</span>
            </button>
          ))}
          {list.length === 0 && q.trim() && (
            <button type="button" style={S.resultBtn} onClick={() => pick({ name: q.trim() })}>
              “{q.trim()}” 이름만 넣기 (거리는 직접 적기)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const kmText = (m: number | null) => (m === null ? "" : String(Math.floor(m / 100) / 10));

export function LegRow({
  leg,
  active,
  canShow,
  onShow,
  onChange,
  onError,
}: {
  leg: Leg;
  active: boolean;
  canShow: boolean;
  onShow: () => void;
  onChange: (f: (l: Leg) => Leg) => void;
  onError: (m: string | null) => void;
}) {
  const [text, setText] = useState(kmText(leg.meters));
  const typed = useRef(false);
  // 지도에서 계산한 값이 들어오면 칸을 바꾼다 (직접 적는 중이면 그대로)
  useEffect(() => {
    if (!typed.current) setText(kmText(leg.meters));
    typed.current = false;
  }, [leg.meters]);

  return (
    <div style={S.legBox}>
      <span style={{ color: T.textFaint }}>↓</span>
      <input
        style={{ ...S.input, width: 72, padding: "4px 8px" }}
        inputMode="decimal"
        placeholder="거리"
        aria-label="구간 거리(km)"
        value={text}
        onChange={(e) => {
          const v = e.target.value.replace(/[^0-9.]/g, "");
          const n = Number(v);
          const meters = v && Number.isFinite(n) ? Math.round(n * 1000) : null;
          typed.current = meters !== leg.meters;
          setText(v);
          onChange((l) => ({ ...l, meters }));
        }}
      />
      <span>
        km{leg.meters !== null && <b> → {legKm(leg)}km</b>}
        {leg.meters !== null && legKm(leg) === 0 && <span style={{ color: T.textMuted }}> (반영 안 함)</span>}
        {mapGap(leg) !== null && (
          <span style={{ color: T.warningText }}> ⚠️ 지도는 {kmText(mapGap(leg))}km</span>
        )}
      </span>
      {canShow && (
        <button type="button" style={{ ...S.linkBtn, fontWeight: active ? 700 : 400 }} onClick={onShow}>
          {active ? "지도 보는 중" : "지도 보기"}
        </button>
      )}
      <div style={{ flex: 1 }} />
      <PasteBox
        small
        images={leg.image ? [leg.image] : []}
        onError={onError}
        onChange={(f) => onChange((l) => ({ ...l, image: f(l.image ? [l.image] : []).slice(-1)[0], fromApi: false }))}
      />
    </div>
  );
}

// 캡처한 그림을 Ctrl+V 로 붙여 넣는 칸 (파일 고르기·끌어다 놓기도 됨)
export function PasteBox({
  images,
  onChange,
  onError,
  small,
}: {
  images: string[];
  onChange: (f: (prev: string[]) => string[]) => void;
  onError: (m: string | null) => void;
  small?: boolean;
}) {
  const file = useRef<HTMLInputElement | null>(null);
  async function take(list: File[]) {
    const pics = list.filter((f) => f.type.startsWith("image/"));
    if (pics.length === 0) return onError("그림이 아니에요. 화면을 캡처(Win+Shift+S)한 뒤 붙여 넣어 주세요.");
    onError(null);
    try {
      const urls = await Promise.all(pics.map(shrinkImage));
      onChange((prev) => [...prev, ...urls]);
    } catch {
      onError("그림을 읽지 못했어요. PNG나 JPG로 다시 해 주세요.");
    }
  }
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      {images.map((src, i) => (
        <span key={i} style={{ position: "relative", lineHeight: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt="붙인 그림"
            style={{ height: small ? 40 : 84, maxWidth: 200, border: `1px solid ${T.border}`, borderRadius: 4 }}
          />
          <button
            type="button"
            style={S.thumbX}
            aria-label="그림 지우기"
            onClick={() => onChange((prev) => prev.filter((_, j) => j !== i))}
          >
            ✕
          </button>
        </span>
      ))}
      {(!small || images.length === 0) && (
        <div
          tabIndex={0}
          role="group"
          aria-label="그림 붙여 넣기"
          style={{ ...S.paste, ...(small ? { padding: "6px 8px", fontSize: 11.5 } : { flex: 1, minWidth: 180 }) }}
          onPaste={(e) => {
            e.preventDefault();
            take(Array.from(e.clipboardData.files));
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            take(Array.from(e.dataTransfer.files));
          }}
        >
          {small ? "지도 Ctrl+V" : "여기를 누르고 Ctrl+V로 붙여 넣기"}{" "}
          <button type="button" style={S.linkBtn} onClick={() => file.current?.click()}>
            파일
          </button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            multiple={!small}
            hidden
            onChange={(e) => {
              take(Array.from(e.target.files || []));
              e.target.value = "";
            }}
          />
        </div>
      )}
    </div>
  );
}
