// 브라우저 전용: 녹음 파일을 작은 조각으로 나눠 글로 받아쓴다.
// Vercel 은 한 번에 4.5MB 까지만 받으므로 16kHz 모노로 줄이고 조용한 곳에서 자른다.
const RATE = 16_000;
const PART = 110 * RATE; // 약 3.5MB
const MAX_MINUTES = 30;
const MAX_BYTES = 100_000_000;

export const isAudio = (f: File) =>
  f.type.startsWith("audio/") || /\.(m4a|mp3|wav|aac|ogg|oga|opus|flac|webm|amr|3gp|3ga)$/i.test(f.name);

function wav(pcm: Float32Array): Blob {
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const tag = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return new Blob([v.buffer], { type: "audio/wav" });
}

const loudness = (a: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
};

// 말 중간이 잘리지 않게 마지막 12초 안에서 가장 조용한 0.2초를 찾아 자른다
export function cutPoints(a: Float32Array): number[] {
  const out = [0];
  const step = RATE / 5;
  while (a.length - out[out.length - 1] > PART) {
    const end = out[out.length - 1] + PART;
    let best = end;
    let low = Infinity;
    for (let i = end - 12 * RATE; i + step <= end; i += step) {
      const l = loudness(a, i, i + step);
      if (l < low) [low, best] = [l, i + step / 2];
    }
    out.push(best);
  }
  return [...out, a.length];
}

export async function transcribe(file: File, onProgress: (s: string) => void): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error(`녹음이 너무 커요. ${MAX_MINUTES}분 이내로 나눠서 넣어 주세요.`);
  onProgress("녹음을 여는 중…");
  let audio: AudioBuffer;
  try {
    // 16kHz 로 줄여서 연다 (긴 녹음도 메모리를 적게 쓴다)
    audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("이 녹음 파일은 열 수 없어요. m4a, mp3, wav로 바꿔서 넣어 주세요.");
  }
  if (audio.duration > MAX_MINUTES * 60) throw new Error(`녹음이 ${MAX_MINUTES}분보다 길어요. 나눠서 넣어 주세요.`);
  const pcm = audio.getChannelData(0);
  for (let c = 1; c < audio.numberOfChannels; c++) {
    const more = audio.getChannelData(c);
    for (let i = 0; i < pcm.length; i++) pcm[i] += more[i];
  }
  if (audio.numberOfChannels > 1) for (let i = 0; i < pcm.length; i++) pcm[i] /= audio.numberOfChannels;

  const cuts = cutPoints(pcm);
  const n = cuts.length - 1;
  const texts: string[] = Array(n).fill("");
  let next = 0;
  let done = 0;
  const work = async () => {
    while (next < n) {
      const k = next++;
      const part = pcm.subarray(cuts[k], cuts[k + 1]);
      // 거의 아무 소리도 없는 조각은 보내지 않는다 (없는 말을 지어내지 않게)
      if (loudness(part, 0, part.length) > 0.0005) {
        for (let tries = 0; ; tries++) {
          const res = await fetch("/api/transcribe", { method: "POST", body: wav(part) }).catch(() => null);
          const data = await res?.json().catch(() => ({}));
          if (res?.ok) {
            texts[k] = data.text || "";
            break;
          }
          if (tries > 0 || res?.status === 503) throw new Error(data?.error || "녹음을 받아쓰지 못했어요.");
        }
      }
      onProgress(`받아쓰는 중… ${++done}/${n}`);
    }
  };
  onProgress(`받아쓰는 중… 0/${n}`);
  await Promise.all([work(), work(), work()]);
  // 한 문장을 한 줄로 (원문 보기와 확인에 쓴다)
  return texts
    .join("\n")
    .replace(/([.?!。？！])\s+/g, "$1\n")
    .trim();
}
