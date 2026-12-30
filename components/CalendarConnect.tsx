"use client";

// 캘린더 고르기·연결 칸: iSungrow(CalDAV, 저장 안 함) / Apple(iCloud 앱 암호) / 삼성·Google(OAuth).
// 연결한 뒤 '일정 불러오기'를 누르면 onLoad 가 결제 기간의 일정을 읽는다.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { T } from "@/lib/theme";
import InfoTip from "@/components/InfoTip";

export type CalProvider = "isungrow" | "apple" | "google";
export const CAL_LABEL: Record<CalProvider, string> = { isungrow: "iSungrow", apple: "Apple", google: "삼성·Google" };
// 로고 파일(public/)이 있는 캘린더만 적는다. 없으면 이름만 나온다.
const CAL_LOGO: Partial<Record<CalProvider, string>> = { isungrow: "/isungrow.png", apple: "/apple.png", google: "/samsung.png" };

export function CalLogo({ p, size = 16 }: { p: CalProvider; size?: number }) {
  const src = CAL_LOGO[p];
  if (!src) return null;
  return <img src={src} alt="" width={size} height={size} style={{ borderRadius: 4, flexShrink: 0, boxShadow: "0 0 0 1px rgba(0,0,0,0.1)", verticalAlign: "-3px", marginRight: 5 }} />;
}

interface Status {
  ready: { apple: boolean; google: boolean };
  apple: string | null;
  google: boolean;
}

export default function CalendarConnect({
  loading,
  loaded,
  onLoad,
  onRemoved,
}: {
  loading: boolean;
  loaded: CalProvider[]; // 지금 일정을 불러와 둔 캘린더
  onRemoved: (p: CalProvider) => void;
  onLoad: (p: CalProvider, login?: { user: string; password: string }) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<CalProvider>("isungrow");
  const [status, setStatus] = useState<Status | null>(null);
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const check = useCallback(async () => {
    try {
      const res = await fetch("/api/calendar/connections", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setStatus(data);
    } catch (e) {
      setErr((e as Error).message || "캘린더 연결 상태를 확인하지 못했어요.");
    }
  }, []);
  useEffect(() => {
    void check();
    // Google 로그인 새 창이 끝나면 알려 준다. 못 받는 브라우저를 위해 화면으로 돌아올 때도 확인한다.
    const ch = "BroadcastChannel" in window ? new BroadcastChannel("expense-calendar") : null;
    if (ch) ch.onmessage = () => void check();
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      ch?.close();
      window.removeEventListener("focus", onFocus);
    };
  }, [check]);

  function pick(p: CalProvider) {
    setTab(p);
    setUser("");
    setPass("");
    setErr("");
  }
  async function load(p: CalProvider, login?: { user: string; password: string }) {
    setErr("");
    if (await onLoad(p, login)) setPass("");
    else if (p !== "isungrow") void check(); // 연결이 끊어졌으면 다시 연결 칸을 보여 준다
  }
  async function send(method: "POST" | "DELETE", url: string, body: object) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `실패 (${res.status})`);
      setPass("");
      setUser("");
      await check();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const wait = busy || loading;
  const full = !!user.trim() && !!pass.trim() && !wait;
  const loginForm = (idLabel: string, passLabel: string, button: string, submit: () => void) => (
    <form
      style={form}
      onSubmit={(e) => {
        e.preventDefault();
        if (full) submit();
      }}
    >
      <input style={input} placeholder={idLabel} aria-label={idLabel} autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} />
      <input style={input} type="password" placeholder={passLabel} aria-label={passLabel} autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
      <button type="submit" style={full ? btn : btnOff} disabled={!full}>
        {wait ? "확인 중…" : button}
      </button>
    </form>
  );
  const connected = (p: "apple" | "google", who: string) => (
    <div style={form}>
      <span style={{ fontSize: 13, color: T.textSub }}>✅ {who} 연결됨</span>
      <button type="button" style={wait ? btnOff : btn} disabled={wait} onClick={() => void load(p)}>
        {loading ? "불러오는 중…" : loaded.includes(p) ? "다시 불러오기" : "일정 불러오기"}
      </button>
      <button type="button" style={link} disabled={wait} onClick={async () => {
          if (await send("DELETE", "/api/calendar/connections", { provider: p })) onRemoved(p);
        }}>
        연결 지우기
      </button>
    </div>
  );
  const notReady = <div style={small}>아직 준비 중이에요. 관리자가 설정을 마치면 쓸 수 있어요.</div>;

  const help: Record<CalProvider, ReactNode> = {
    isungrow: (
      <>
        <ol style={steps}>
          <li><b>Calendar</b> 탭으로 이동</li>
          <li>좌측 하단 <b>캘린더 설정</b> 클릭</li>
          <li><b>동기화</b> 탭 선택</li>
          <li><b>다른 캘린더로 동기화</b> 선택</li>
          <li>사용 중인 기기를 <b>Windows</b>로 선택하고 <b>CalDAV 계정 가져오기</b> 클릭</li>
          <li>뜨는 <b>ID</b>와 <b>비밀번호</b>를 복사해 아래 칸에 붙여넣기</li>
        </ol>
        값은 가져올 때마다 바뀌고 사람마다 달라요. 비밀번호는 저장하지 않아요.
      </>
    ),
    apple: (
      <>
        <ol style={steps}>
          <li><b>account.apple.com</b>에 로그인</li>
          <li><b>로그인 및 보안 → 앱 암호</b> 선택 (이중 인증이 켜져 있어야 보여요)</li>
          <li><b>+</b>를 눌러 이름을 적고 암호 만들기</li>
          <li>나온 영어 16글자를 아래 칸에 붙여넣기</li>
        </ol>
        Apple 계정 비밀번호는 넣지 마세요. 앱 암호는 암호화해서 저장하고, Apple 화면에서 언제든 없앨 수 있어요.
      </>
    ),
    google: (
      <>
        <b>갤럭시(삼성 캘린더)</b>
        <ol style={steps}>
          <li>삼성 캘린더에서 <b>☰ → 설정(⚙)</b>으로 이동해 Google 계정을 추가하고 동기화 켜기</li>
          <li>일정을 만들 때 저장할 캘린더를 <b>Google 계정</b>으로 고르기</li>
          <li>아래 <b>Google 계정 연결</b> 누르기</li>
          <li>&lsquo;Google에서 확인하지 않은 앱&rsquo;이 뜨면 <b>계속</b> 누르기 (안 보이면 <b>고급</b>을 먼저)</li>
        </ol>
        이미 <b>내 휴대전화</b>나 <b>삼성 계정</b>에 저장한 일정은 읽을 수 없어요. 일정은 보기만 하고 바꾸지 않아요.
      </>
    ),
  };

  return (
    <div>
      <div role="tablist" aria-label="캘린더 종류" style={tabs}>
        {(Object.keys(CAL_LABEL) as CalProvider[]).map((p) => (
          <button key={p} type="button" role="tab" aria-selected={tab === p} disabled={wait} style={tab === p ? tabOn : tabOff} onClick={() => pick(p)}>
            <CalLogo p={p} />
            {CAL_LABEL[p]}
            {loaded.includes(p) || (p === "apple" && status?.apple) || (p === "google" && status?.google) ? " ✓" : ""}
          </button>
        ))}
      </div>
      <div style={{ ...small, display: "flex", alignItems: "center", gap: 6, margin: "10px 0" }}>
        <span>
          <CalLogo p={tab} />
          {CAL_LABEL[tab]} 연결 방법
        </span>
        <InfoTip label={`${CAL_LABEL[tab]} 캘린더 연결 설명`}>
          {help[tab]}
          <div style={{ marginTop: 8 }}>
            결제 시간과 가까운 일정이 줄마다 <b>📅 후보</b>로 나와요. 한글·중국어 제목과 장소는 영어로 바꾸려고 OpenAI에 보내요.
          </div>
        </InfoTip>
      </div>
      {tab === "isungrow" && loginForm("ID", "비밀번호", "일정 불러오기", () => void load("isungrow", { user: user.trim(), password: pass.trim() }))}
      {tab !== "isungrow" && !status && !err && <div style={small}>확인하는 중…</div>}
      {tab === "apple" &&
        status &&
        (status.apple
          ? connected("apple", status.apple)
          : status.ready.apple
            ? loginForm("Apple 계정 이메일", "앱 암호 16글자", "연결하기", () => void send("POST", "/api/calendar/apple", { user, password: pass }))
            : notReady)}
      {tab === "google" &&
        status &&
        (status.google ? (
          connected("google", "Google 계정")
        ) : status.ready.google ? (
          <button
            type="button"
            style={btn}
            onClick={() => {
              setErr("");
              // 새 창에서 로그인한다 (이 화면의 작업이 사라지지 않게)
              if (!window.open("/api/calendar/google/start", "expense-google", "width=520,height=680"))
                setErr("새 창이 막혔어요. 브라우저에서 팝업을 허용하고 다시 눌러 주세요.");
            }}
          >
            Google 계정 연결
          </button>
        ) : (
          notReady
        ))}
      {err && <div style={{ marginTop: 8, fontSize: 12.5, color: T.danger, fontWeight: 600 }}>{err}</div>}
    </div>
  );
}

const small: CSSProperties = { fontSize: 12.5, color: T.textMuted };
const tabs: CSSProperties = { display: "flex", gap: 2, padding: 2, borderRadius: 8, background: T.surfaceAlt, border: `1px solid ${T.border}` };
const tabOff: CSSProperties = { flex: 1, padding: "7px 6px", border: "none", borderRadius: 6, background: "transparent", color: T.textMuted, fontSize: 13, cursor: "pointer", whiteSpace: "nowrap" };
const tabOn: CSSProperties = { ...tabOff, background: T.surface, color: T.primary, fontWeight: 700, boxShadow: "0 1px 3px rgba(0,0,0,0.12)" };
const steps: CSSProperties = { margin: "4px 0 8px", paddingLeft: 20 };
const form: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" };
const input: CSSProperties = { flex: "1 1 140px", minWidth: 0, padding: "7px 9px", borderRadius: 7, border: `1px solid ${T.borderStrong}`, background: T.surface, color: T.text, fontSize: 13 };
const btn: CSSProperties = { padding: "7px 12px", borderRadius: 7, border: "none", background: T.primary, color: T.surface, fontSize: 13, fontWeight: 600, cursor: "pointer" };
const btnOff: CSSProperties = { ...btn, background: T.borderStrong, cursor: "not-allowed" };
const link: CSSProperties = { marginLeft: "auto", border: "none", background: "none", padding: 0, fontSize: 12, color: T.textFaint, textDecoration: "underline", cursor: "pointer" };
