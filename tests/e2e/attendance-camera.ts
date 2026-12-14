import type { Page } from "@playwright/test";
import { encodeQr } from "../../src/features/attendance/qr";

// Encode real symbols and let the app decode captured frames. No device, permission,
// geolocation service or external endpoint is used, even when camera access fails.
export async function fixtureCamera(page: Page, token: string) {
  await page.addInitScript(
    ({ matrix }) => {
      const runtime = window as unknown as {
        qrVisible: boolean;
        cameraStarts: number;
        cameraStops: number;
        geoCalls: number;
        denyGeo: boolean;
        geoErrorCode?: 1 | 2 | 3;
        denyCamera: boolean;
        cameraError?: string;
        blockVideoOnce?: boolean;
      };
      runtime.qrVisible = false;
      runtime.cameraStarts = 0;
      runtime.cameraStops = 0;
      runtime.geoCalls = 0;
      const originalPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (
          runtime.blockVideoOnce &&
          this.getAttribute("aria-label") === "Camera quét QR điểm danh"
        ) {
          runtime.blockVideoOnce = false;
          return Promise.reject(
            new DOMException("Playback needs a gesture", "NotAllowedError"),
          );
        }
        return originalPlay.call(this);
      };
      Object.defineProperty(navigator, "geolocation", {
        value: {
          getCurrentPosition: (
            success: (v: unknown) => void,
            failure: (v: unknown) => void,
          ) => {
            runtime.geoCalls++;
            if (runtime.denyGeo || runtime.geoErrorCode)
              failure({ code: runtime.geoErrorCode ?? 1 });
            else
              success({
                coords: { latitude: 10, longitude: 105, accuracy: 5 },
                timestamp: Date.now(),
              });
          },
        },
      });
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: async () => {
          runtime.cameraStarts++;
          if (runtime.denyCamera)
            throw new DOMException("Denied", "NotAllowedError");
          if (runtime.cameraError)
            throw new DOMException("Camera unavailable", runtime.cameraError);
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 410;
          const ctx = canvas.getContext("2d")!;
          const paint = () => {
            ctx.fillStyle = "white";
            ctx.fillRect(0, 0, 410, 410);
            ctx.fillStyle = "black";
            if (runtime.qrVisible) {
              matrix.forEach((row, y) =>
                row.forEach((v, x) => {
                  if (v) ctx.fillRect((x + 4) * 10, (y + 4) * 10, 10, 10);
                }),
              );
            } else {
              ctx.font = "16px sans-serif";
              ctx.fillText("Video mô phỏng để kiểm thử", 95, 200);
            }
          };
          paint();
          const interval = setInterval(paint, 80),
            stream = canvas.captureStream(15);
          stream.getTracks().forEach((track) => {
            const stop = track.stop.bind(track);
            track.stop = () => {
              runtime.cameraStops++;
              clearInterval(interval);
              stop();
            };
          });
          return stream;
        },
      });
    },
    { matrix: encodeQr(token) },
  );
}

export async function renderFixtureQr(page: Page, visible = true) {
  await page.evaluate((value) => {
    (window as unknown as { qrVisible: boolean }).qrVisible = value;
  }, visible);
}

export function fixtureDeviceCalls(page: Page) {
  return page.evaluate(() => {
    const { cameraStarts, cameraStops, geoCalls } = window as unknown as {
      cameraStarts: number;
      cameraStops: number;
      geoCalls: number;
    };
    return { cameraStarts, cameraStops, geoCalls };
  });
}
