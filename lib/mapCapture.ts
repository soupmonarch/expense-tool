// 화면에 보이는 지도 칸만 그림으로 찍는다 (Chrome·Edge 의 탭 공유 + 영역 자르기).
// 카카오맵은 지도 이미지를 따로 내려받아 저장하는 것은 막지만, 사용자가 보고 있는 지도 화면을
// 로고를 남긴 채 캡처해 정산서에 넣는 것은 허용한다고 안내했다 (devtalk.kakao.com/t/api/153068).

export const canCapture = () =>
  typeof window !== "undefined" && "CropTarget" in window && !!navigator.mediaDevices?.getDisplayMedia;

export interface Capturer {
  shot: () => string; // 지금 보이는 지도 (JPEG data URL)
  stop: () => void;
}

export async function startCapture(el: HTMLElement): Promise<Capturer> {
  const target = await (window as any).CropTarget.fromElement(el);
  const stream = await navigator.mediaDevices
    .getDisplayMedia({
    video: { displaySurface: "browser" },
    audio: false,
    preferCurrentTab: true,
  } as any)
    .catch(() => {
      throw new Error("화면 공유를 허용해야 지도를 찍을 수 있어요. 직접 캡처해서 붙여 넣어도 돼요.");
    });
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const track: any = stream.getVideoTracks()[0];
    // 다른 탭이나 창을 고르면 여기서 실패하므로 엉뚱한 화면이 찍히지 않는다
    if (!track.cropTo) throw new Error("not this tab");
    await track.cropTo(target);
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    return {
      stop,
      shot: () => {
        const w = video.videoWidth;
        const h = video.videoHeight;
        const want = el.clientWidth / el.clientHeight;
        if (!w || !h || Math.abs(w / h - want) > want * 0.05)
          throw new Error("지도가 화면에 다 보이지 않아요. 창을 크게 한 뒤 다시 해 주세요.");
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d")!.drawImage(video, 0, 0);
        return c.toDataURL("image/jpeg", 0.88);
      },
    };
  } catch {
    stop();
    throw new Error("공유할 화면으로 '이 탭(Expense Tool)'을 골라 주세요.");
  }
}

// 붙여 넣은 그림을 엑셀에 넣기 좋은 크기로 줄인다 (긴 쪽 최대 1600px)
export async function shrinkImage(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.9);
}
