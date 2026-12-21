"use client";

// Car Allowance(자차 출장) 창. 검토 창 위에 열리고, 적는 대로 바로 저장된다(이 브라우저에만).
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { T } from "@/lib/theme";
import {
  OPINET_PAGE,
  TIER_START,
  evidenceMissing,
  mapGap,
  missingOf,
  rateOf,
  tripAmount,
  tripKm,
  withRoutes,
  type CarTrip,
  type Leg,
  type Place,
} from "@/lib/carAllowance";
import { canCapture, startCapture } from "@/lib/mapCapture";
import KakaoMap, { MAP_KEY, type KakaoMapHandle, type MapRoute } from "./KakaoMap";
import { Field, LegRow, PasteBox, PlaceInput, getJson, hasXY, samePlace } from "./CarAllowanceParts";
import * as S from "./carAllowanceStyles";

const won = (n: number) => n.toLocaleString("ko-KR");
const HOME_KEY = "expense_tool_home";
const emptyLeg = (): Leg => ({ meters: null });

export interface EnglishName {
  first: string;
  last: string;
}

function newTrip(): CarTrip {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    start: "",
    end: "",
    purpose: "",
    route: "",
    visits: "",
    places: [{ name: "" }, { name: "" }, { name: "" }], // 출발 → 방문 → 돌아옴
    legs: [emptyLeg(), emptyLeg()],
    price: null,
    mails: [],
    fuelShots: [],
  };
}

export default function CarAllowanceDialog({
  trips,
  setTrips,
  name,
  setName,
  onClose,
  status = null,
}: {
  trips: CarTrip[];
  setTrips: Dispatch<SetStateAction<CarTrip[]>>;
  name: EnglishName;
  setName: (n: EnglishName) => void;
  onClose: () => void;
  status?: string | null; // 내 기록에서 넣은 출장의 장소·경로를 찾는 중
}) {
  const [openId, setOpenId] = useState<string | null>(trips.find((t) => missingOf(t).length > 0)?.id ?? null);
  const total = trips.filter((t) => missingOf(t).length === 0).reduce((s, t) => s + tripAmount(t), 0);
  const unfinished = trips.filter((t) => missingOf(t).length > 0).length;

  // 아직 지도 그림이 없는 구간 전부 (경로를 찾은 것만)
  const waiting = trips.flatMap((t) =>
    t.legs.flatMap((l, i) =>
      l.routes && !l.image && hasXY(t.places[i]) && hasXY(t.places[i + 1])
        ? [{ id: t.id, i, route: { from: t.places[i], to: t.places[i + 1], routes: l.routes, pick: l.pick ?? 0, at: l.at } }]
        : [],
    ),
  );
  const [bulk, setBulk] = useState<{ done: number; all: number } | null>(null);
  const [bulkErr, setBulkErr] = useState<string | null>(null);
  const bulkMap = useRef<KakaoMapHandle | null>(null);
  async function captureEverything() {
    const list = waiting;
    setBulkErr(null);
    setOpenId(null);
    setBulk({ done: 0, all: list.length });
    let cap: Awaited<ReturnType<typeof startCapture>> | null = null;
    try {
      await new Promise((res) => setTimeout(res, 150)); // 지도 칸이 화면에 생길 때까지
      const el = bulkMap.current?.el();
      if (!el) throw new Error("지도를 열지 못했어요. 다시 해 주세요.");
      el.scrollIntoView({ block: "center" });
      cap = await startCapture(el);
      for (const [n, w] of list.entries()) {
        await bulkMap.current!.show(w.route);
        el.scrollIntoView({ block: "center" });
        await new Promise((res) => setTimeout(res, 900));
        const image = cap.shot();
        setTrips((prev) =>
          prev.map((t) =>
            t.id === w.id ? { ...t, legs: t.legs.map((l, j) => (j === w.i ? { ...l, image, fromApi: true } : l)) } : t,
          ),
        );
        setBulk({ done: n + 1, all: list.length });
      }
    } catch (e) {
      setBulkErr((e as Error).message);
    } finally {
      cap?.stop();
      setBulk(null);
    }
  }

  function add() {
    const t = newTrip();
    setTrips((prev) => [...prev, t]);
    setOpenId(t.id);
  }

  return (
    <div style={S.overlay}>
      <div style={S.box} role="dialog" aria-label="Car Allowance">
        <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
          <h2 style={{ fontSize: 17, margin: 0, flex: 1 }}>🚗 Car Allowance (자차 출장)</h2>
          <button type="button" style={S.iconBtn} aria-label="닫기" onClick={onClose}>
            ✕
          </button>
        </div>
        <div style={S.notice}>
          <b>승인된 출장만</b> 적어 주세요. 거리 × 단가가 Travel 엑셀에 유류비 한 줄로 들어가고, 증빙은{" "}
          <b>Car_Allowance.xlsx</b>로 따로 만들어져요. 적은 내용은 이 브라우저에만 저장돼요.
        </div>

        <Field label="영문 이름">
          <div style={{ display: "flex", gap: 8 }}>
            <input
              style={S.input}
              placeholder="이름 (예: Gildong)"
              aria-label="영문 이름"
              value={name.first}
              maxLength={40}
              onChange={(e) => setName({ ...name, first: e.target.value })}
            />
            <input
              style={S.input}
              placeholder="성 (예: Hong)"
              aria-label="영문 성"
              value={name.last}
              maxLength={40}
              onChange={(e) => setName({ ...name, last: e.target.value })}
            />
          </div>
        </Field>

        {status && <div style={{ ...S.hint, color: T.primary }}>🔎 {status}</div>}
        {MAP_KEY && canCapture() && (bulk || (trips.length > 1 && waiting.length > 0)) && (
          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              style={{ ...S.primary, width: "100%" }}
              disabled={!!bulk || !!status}
              onClick={captureEverything}
            >
              {bulk
                ? `지도를 찍는 중… ${bulk.done}/${bulk.all} (화면을 그대로 두세요)`
                : `📸 모든 출장의 지도 ${waiting.length}장 한 번에 찍기`}
            </button>
            {!bulk && (
              <div style={S.hint}>
                장소가 맞는지 먼저 확인해 주세요. 화면 공유를 물으면 <b>이 탭</b>을 허용하면 돼요.
              </div>
            )}
            {bulk && (
              <div style={{ marginTop: 10 }}>
                <KakaoMap ref={bulkMap} route={null} />
              </div>
            )}
          </div>
        )}
        {bulkErr && (
          <div role="alert" style={S.error}>
            {bulkErr}
          </div>
        )}

        {trips.map((t, i) => {
          const lost = t.src ? t.places.filter((p) => p.name && !hasXY(p)).length : 0;
          const gaps = t.legs.filter((l) => mapGap(l) !== null).length;
          const miss = missingOf(t);
          const ev = evidenceMissing(t);
          const open = openId === t.id;
          const color = miss.length ? T.danger : ev.length ? T.warningText : T.success;
          return (
            <div key={t.id} style={S.card}>
              <div style={S.cardHead}>
                <button type="button" style={S.cardBtn} aria-expanded={open} onClick={() => setOpenId(open ? null : t.id)}>
                  <b>
                    {open ? "▾" : "▸"} 출장 {i + 1}
                  </b>
                  <span style={{ color: T.textMuted }}>
                    {" "}
                    {t.start ? t.start.slice(5).replace("-", ".") : "날짜 없음"}
                    {tripAmount(t) > 0 &&
                      ` · ${won(tripKm(t))}km × ${rateOf(t.start, t.price)}원 = ${won(tripAmount(t))}원`}
                  </span>
                  <div style={{ fontSize: 12, marginTop: 2, color }}>
                    {miss.length
                      ? `아직 필요해요: ${miss.join(", ")}`
                      : ev.length
                        ? `증빙이 빠졌어요: ${ev.join(", ")}`
                        : "✅ 다 적었어요"}
                  </div>
                  {!status && lost > 0 && (
                    <div style={{ fontSize: 12, marginTop: 2, color: T.warningText }}>
                      지도에서 못 찾은 장소가 {lost}곳 있어요. 열어서 직접 골라 주세요.
                    </div>
                  )}
                  {gaps > 0 && (
                    <div style={{ fontSize: 12, marginTop: 2, color: T.warningText }}>
                      지도 거리와 많이 다른 구간이 {gaps}개 있어요. 장소가 맞는지 확인해 주세요.
                    </div>
                  )}
                </button>
                <button
                  type="button"
                  style={S.iconBtn}
                  aria-label={`출장 ${i + 1} 삭제`}
                  onClick={() => {
                    if (window.confirm(`출장 ${i + 1}을 지울까요? 되돌릴 수 없어요.`))
                      setTrips((prev) => prev.filter((x) => x.id !== t.id));
                  }}
                >
                  🗑
                </button>
              </div>
              {open && (
                <TripEditor
                  trip={t}
                  update={(f) => setTrips((prev) => prev.map((x) => (x.id === t.id ? f(x) : x)))}
                />
              )}
            </div>
          );
        })}
        <button type="button" style={S.addBtn} onClick={add}>
          + 출장 추가
        </button>

        <div style={S.foot}>
          <span style={{ flex: 1, fontSize: 13.5 }}>
            유류비 합계 <b>{won(total)}원</b>
            {unfinished > 0 && (
              <span style={{ color: T.danger, fontSize: 12.5 }}> · 덜 적은 출장 {unfinished}건은 엑셀에서 빠져요</span>
            )}
          </span>
          <button type="button" style={S.primary} onClick={onClose}>
            확인
          </button>
        </div>
      </div>
    </div>
  );
}

function TripEditor({ trip: t, update }: { trip: CarTrip; update: (f: (t: CarTrip) => CarTrip) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [priceMsg, setPriceMsg] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(null); // 지도에 보여 줄 구간
  const [home, setHome] = useState<Place | null>(null);
  const map = useRef<KakaoMapHandle | null>(null);
  const set = (patch: Partial<CarTrip>) => update((x) => ({ ...x, ...patch }));

  useEffect(() => {
    try {
      setHome(JSON.parse(localStorage.getItem(HOME_KEY) || "null"));
    } catch {
      /* ignore */
    }
  }, []);

  // 출발일 → 그날 전국 평균 휘발유 가격
  async function loadPrice(date: string) {
    setPriceMsg("유가를 찾는 중…");
    let price: number | null = null;
    try {
      price = (await getJson(`/api/fuel-price?date=${date}`)).price ?? null;
    } catch {
      /* 아래 안내로 */
    }
    update((x) => (x.start === date && !x.priceManual ? { ...x, price } : x));
    setPriceMsg(price ? null : "이 날짜의 유가를 찾지 못했어요. 오피넷에서 보고 직접 적어 주세요.");
  }

  function setStart(d: string) {
    update((x) => ({ ...x, start: d, end: !x.end || x.end < d ? d : x.end, price: null, priceManual: false }));
    if (/^20\d{2}-\d{2}-\d{2}$/.test(d)) loadPrice(d);
  }

  async function measure(a: Place, b: Place) {
    if (!hasXY(a) || !hasXY(b)) return;
    setErr(null);
    try {
      const r = await getJson(`/api/route-map?from=${a.x},${a.y}&to=${b.x},${b.y}`);
      update((x) => ({
        ...x,
        legs: x.legs.map((l, i) =>
          !l.routes && samePlace(x.places[i], a) && samePlace(x.places[i + 1], b)
            ? withRoutes(l, r)
            : l,
        ),
      }));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  // 전에 적어 둔 출장을 열면 빠진 경로 목록을 채운다
  useEffect(() => {
    t.legs.forEach((l, i) => !l.routes && measure(t.places[i], t.places[i + 1]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 장소가 바뀌면 그 앞뒤 구간만 다시 계산한다 (나머지 구간의 거리·지도는 남긴다)
  function changePlaces(places: Place[]) {
    const legs = places.slice(1).map((to, i) => {
      const k = t.legs.findIndex((_, j) => samePlace(t.places[j], places[i]) && samePlace(t.places[j + 1], to));
      if (k >= 0 && to.name && places[i].name) return t.legs[k];
      // 장소만 바로잡은 것이면 승인받은 자료의 거리는 그대로 둔다
      const doc = places.length === t.places.length ? t.legs[i].docMeters : undefined;
      return doc !== undefined ? { meters: doc, docMeters: doc } : emptyLeg();
    });
    set({ places, legs });
    setShown(null);
    legs.forEach((l, i) => !l.routes && measure(places[i], places[i + 1]));
  }
  const setPlace = (i: number, p: Place) => {
    const next = t.places.map((x, j) => (j === i ? p : x));
    // 출발지를 고르면 돌아오는 곳도 같은 곳으로 채운다
    if (i === 0 && !t.places[t.places.length - 1].name) next[next.length - 1] = p;
    changePlaces(next);
  };
  const saveHome = (i: number, p: Place) => {
    const h = { ...p, name: "Home" };
    setHome(h);
    try {
      localStorage.setItem(HOME_KEY, JSON.stringify(h));
    } catch {
      /* ignore */
    }
    // 이 출장에서 같은 곳은 모두 Home 으로
    changePlaces(t.places.map((x, j) => (j === i || samePlace(x, p) ? h : x)));
  };
  const setLeg = (i: number, f: (l: Leg) => Leg) =>
    update((x) => ({ ...x, legs: x.legs.map((l, j) => (j === i ? f(l) : l)) }));

  const routeOf = (i: number): MapRoute | null => {
    const l = t.legs[i];
    return l?.routes && hasXY(t.places[i]) && hasXY(t.places[i + 1])
      ? { from: t.places[i], to: t.places[i + 1], routes: l.routes, pick: l.pick ?? 0, at: l.at }
      : null;
  };
  // 다른 경로를 고르면 거리도 바뀐다. 전에 찍은 지도는 맞지 않으므로 지운다 (직접 붙인 그림은 둔다)
  const pickRoute = (i: number, pick: number) =>
    setLeg(i, (l) =>
      l.routes?.[pick] && pick !== l.pick
        ? { ...l, pick, meters: l.docMeters ?? l.routes[pick].meters, ...(l.fromApi ? { image: undefined, fromApi: false } : {}) }
        : l,
    );
  const drawable = t.legs.map((_, i) => i).filter((i) => routeOf(i));
  const current = shown !== null && routeOf(shown) ? shown : (drawable[0] ?? null);

  // 버튼 한 번으로 구간을 차례로 보여 주며 화면의 지도를 찍는다
  async function captureAll() {
    const el = map.current?.el();
    if (!el || !map.current) return;
    setErr(null);
    setBusy("capture");
    let cap: Awaited<ReturnType<typeof startCapture>> | null = null;
    try {
      el.scrollIntoView({ block: "center" });
      cap = await startCapture(el);
      for (const i of drawable) {
        await map.current.show(routeOf(i)!);
        el.scrollIntoView({ block: "center" });
        await new Promise((res) => setTimeout(res, 900)); // 그려진 화면이 영상에 들어올 시간
        const image = cap.shot();
        setLeg(i, (l) => ({ ...l, image, fromApi: true }));
      }
      setShown(drawable[drawable.length - 1]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      cap?.stop();
      setBusy(null);
    }
  }

  // 이동 경로·방문한 곳을 장소에서 영어로 채운다
  async function fillEnglish() {
    setErr(null);
    setBusy("english");
    try {
      const city = (p: Place) => {
        const [a = "", b = ""] = (p.address || "").split(" ");
        return /^(서울|부산|대구|인천|광주|대전|울산|세종)/.test(a) ? a : b.replace(/(시|군)$/, "");
      };
      const cities = t.places.map(city).filter(Boolean);
      const lastPlace = t.places[t.places.length - 1];
      const visited = [...t.places.slice(1, -1), ...(samePlace(t.places[0], lastPlace) ? [] : [lastPlace])];
      const names = [...new Set(visited.map((p) => p.name).filter((n) => n && n !== "Home"))];
      const ask = async (texts: string[], kind: string): Promise<Record<string, string>> => {
        if (texts.length === 0) return {};
        const r = await getJson("/api/calendar/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texts, kind }),
        });
        return r.names || {};
      };
      const [c, n] = await Promise.all([ask(cities, "calendar"), ask(names, "merchant")]);
      const route = cities.map((x) => c[x] || x).filter((x, i, a) => x !== a[i - 1]);
      set({
        ...(route.length ? { route: route.join("->") } : {}),
        ...(names.length ? { visits: names.map((x) => n[x] || x).join(", ") } : {}),
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const rate = rateOf(t.start, t.price);
  return (
    <div style={{ padding: "4px 14px 14px" }}>
      <Field label="1. 출장 날짜">
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="date" style={S.input} aria-label="시작일" value={t.start} onChange={(e) => setStart(e.target.value)} />
          ~
          <input
            type="date"
            style={S.input}
            aria-label="종료일"
            value={t.end}
            min={t.start}
            onChange={(e) => set({ end: e.target.value })}
          />
        </div>
        {t.start && (
          <div style={{ ...S.hint, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            출발일 휘발유 전국 평균
            <input
              style={{ ...S.input, width: 96, padding: "4px 8px" }}
              type="number"
              step="0.01"
              aria-label="휘발유 가격"
              value={t.price ?? ""}
              onChange={(e) => {
                setPriceMsg(null);
                set({ price: Number(e.target.value) || null, priceManual: true });
              }}
            />
            원/L
            {rate !== null && (
              <b style={{ color: T.text }}>
                → km당 {rate}원{t.start < TIER_START && " (7월 전 출장은 330원 고정)"}
              </b>
            )}
            <a href={OPINET_PAGE} target="_blank" rel="noreferrer" style={{ color: T.primary }}>
              오피넷에서 확인
            </a>
          </div>
        )}
        {priceMsg && <div style={{ ...S.hint, color: T.warningText }}>{priceMsg}</div>}
      </Field>

      <Field label="2. 다녀온 곳 (순서대로)">
        {t.places.map((p, i) => (
          <div key={i}>
            <div style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
              <span style={S.tag}>{i === 0 ? "출발" : i === t.places.length - 1 ? "도착" : `방문 ${i}`}</span>
              <PlaceInput place={p} home={home} onPick={(x) => setPlace(i, x)} onSaveHome={(x) => saveHome(i, x)} />
              {i > 0 && i < t.places.length - 1 && t.places.length > 3 && (
                <button
                  type="button"
                  style={S.iconBtn}
                  aria-label={`방문 ${i} 삭제`}
                  onClick={() => changePlaces(t.places.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              )}
            </div>
            {i < t.places.length - 1 && (
              <LegRow
                key={`${p.name}|${t.places[i + 1].name}`}
                leg={t.legs[i]}
                active={current === i}
                canShow={!!routeOf(i)}
                onShow={() => setShown(i)}
                onChange={(f) => setLeg(i, f)}
                onError={setErr}
              />
            )}
          </div>
        ))}
        <button
          type="button"
          style={S.smallBtn}
          onClick={() => changePlaces([...t.places.slice(0, -1), { name: "" }, t.places[t.places.length - 1]])}
        >
          + 방문한 곳 추가
        </button>
        <div style={S.hint}>구간마다 1km 미만은 버려요. 실제 다닌 길과 다르면 거리를 직접 고쳐 주세요.</div>
      </Field>

      {current !== null && (
        <Field label={`3. 지도 — ${t.places[current].name} → ${t.places[current + 1].name}`}>
          <KakaoMap ref={map} route={routeOf(current)} onPick={(n) => busy === null && pickRoute(current, n)} />
          <div style={S.hint}>{t.legs[current].docMeters !== undefined
              ? "거리는 넣은 자료에 적힌 값으로 계산해요. 경로를 누르면 지도 그림만 바뀌어요."
              : "실제로 다닌 경로를 누르면 그 거리로 계산해요."}{" "}
            시간은 지금 교통 상황 기준이에요.
          </div>
          {MAP_KEY && (
            <div style={{ marginTop: 8 }}>
              {canCapture() ? (
                <>
                  <button type="button" style={S.primary} disabled={busy !== null} onClick={captureAll}>
                    {busy === "capture" ? "지도를 찍는 중… 화면을 그대로 두세요" : `📸 지도 ${drawable.length}장 엑셀에 넣기`}
                  </button>
                  <div style={S.hint}>
                    브라우저가 화면 공유를 물으면 <b>이 탭</b>을 허용해 주세요. 지도 부분만 찍고 바로 끝나요.
                  </div>
                </>
              ) : (
                <div style={S.hint}>
                  이 브라우저는 자동으로 찍을 수 없어요. Chrome이나 Edge를 쓰거나, 캡처해서 구간 칸에 붙여 넣어 주세요.
                </div>
              )}
            </div>
          )}
        </Field>
      )}

      <Field label="4. 엑셀에 들어갈 내용 (영어)">
        <input
          style={{ ...S.input, marginBottom: 6 }}
          placeholder="목적 (예: ESS Meeting)"
          aria-label="목적"
          value={t.purpose}
          maxLength={120}
          onChange={(e) => set({ purpose: e.target.value })}
        />
        <input
          style={{ ...S.input, marginBottom: 6 }}
          placeholder="이동 경로 (예: Gwacheon->Daegu->Gwacheon)"
          aria-label="이동 경로"
          value={t.route}
          maxLength={200}
          onChange={(e) => set({ route: e.target.value })}
        />
        <input
          style={{ ...S.input, marginBottom: 6 }}
          placeholder="방문한 곳 (예: ABC Electric, XYZ Energy)"
          aria-label="방문한 곳"
          value={t.visits}
          maxLength={300}
          onChange={(e) => set({ visits: e.target.value })}
        />
        <button
          type="button"
          style={S.smallBtn}
          disabled={busy !== null || !t.places.some((p) => p.name)}
          onClick={fillEnglish}
        >
          {busy === "english" ? "바꾸는 중…" : "✨ 이동 경로·방문한 곳을 영어로 채우기"}
        </button>
      </Field>

      <Field label="5. 출장 승인 메일 캡처">
        <PasteBox images={t.mails} onChange={(f) => update((x) => ({ ...x, mails: f(x.mails) }))} onError={setErr} />
      </Field>
      <Field label="6. 오피넷 화면 캡처 (선택)">
        <PasteBox
          images={t.fuelShots}
          onChange={(f) => update((x) => ({ ...x, fuelShots: f(x.fuelShots) }))}
          onError={setErr}
        />
        <div style={S.hint}>넣지 않아도 날짜·가격·출처는 엑셀에 글로 들어가요.</div>
      </Field>
      {err && (
        <div role="alert" style={S.error}>
          {err}
        </div>
      )}
    </div>
  );
}
