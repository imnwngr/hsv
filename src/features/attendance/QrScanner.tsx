import { useEffect, useRef, useState } from "react";
import { decodeQrImage } from "./decodeQr";
import { qrPurpose } from "./qr";
import { attendanceErrorMessage } from "./attendanceErrors";
export default function QrScanner({
  mode = "self",
  onToken,
  onError,
}: {
  mode?: "self" | "staff";
  onToken: (token: string) => void;
  onError: (message: string, permissionDenied?: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onToken),
    failure = useRef(onError);
  callback.current = onToken;
  failure.current = onError;
  const [ready, setReady] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const resumeVideo = useRef<(() => void) | null>(null);
  useEffect(() => {
    let stopped = false,
      stream: MediaStream | null = null,
      timer = 0;
    const stop = () => {
      stopped = true;
      resumeVideo.current = null;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      stream = null;
      if (video.current) video.current.srcObject = null;
    };
    const hide = () => {
      if (!stopped && document.hidden) {
        stop();
        failure.current(
          mode === "staff"
            ? "Camera đã dừng khi rời tab. Bấm bắt đầu để quét lại."
            : "Camera đã dừng khi rời tab. Bắt đầu lại để lấy vị trí mới.",
        );
      }
    };
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error("unsupported");
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
          },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const element = video.current;
        if (!element) {
          stop();
          return;
        }
        for (const track of stream.getTracks()) {
          track.onended = () => {
            if (stopped) return;
            stop();
            failure.current("Camera đã dừng. Kiểm tra quyền và mở lại camera.");
          };
        }
        element.srcObject = stream;
        const canvas = document.createElement("canvas"),
          context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw Error("canvas");
        const detect = () => {
          if (stopped) return;
          if (document.hidden) {
            hide();
            return;
          }
          try {
            if (element.videoWidth && element.videoHeight) {
              const scale = Math.min(1, 640 / element.videoWidth);
              canvas.width = Math.round(element.videoWidth * scale);
              canvas.height = Math.round(element.videoHeight * scale);
              context.drawImage(element, 0, 0, canvas.width, canvas.height);
              let malformed = false;
              const token = decodeQrImage(
                context.getImageData(0, 0, canvas.width, canvas.height),
                () => {
                  malformed = true;
                },
              );
              if (malformed && !token) {
                stop();
                failure.current(attendanceErrorMessage("invalid_token"));
                return;
              }
              if (token) {
                stop();
                if (qrPurpose(token) === mode) callback.current(token);
                else failure.current(attendanceErrorMessage("wrong_qr_type"));
                return;
              }
            }
            timer = window.setTimeout(detect, 180);
          } catch {
            if (stopped) return;
            stop();
            failure.current("Không đọc được hình ảnh. Vui lòng mở lại camera.");
          }
        };
        let playing = false;
        const play = async () => {
          if (stopped || playing) return;
          playing = true;
          try {
            await element.play();
            if (stopped) return;
            setNeedsTap(false);
            setReady(true);
            resumeVideo.current = null;
            detect();
          } catch (error) {
            if (stopped) return;
            if (
              error instanceof DOMException &&
              error.name === "NotAllowedError"
            ) {
              setNeedsTap(true);
            } else {
              stop();
              failure.current(
                "Không phát được hình ảnh camera. Đóng ứng dụng đang dùng camera rồi thử lại.",
              );
            }
          } finally {
            playing = false;
          }
        };
        resumeVideo.current = () => void play();
        await play();
      } catch (error) {
        if (stopped) return;
        stop();
        const name = error instanceof DOMException ? error.name : "";
        const permissionDenied =
          name === "NotAllowedError" || name === "SecurityError";
        failure.current(
          permissionDenied
            ? mode === "staff"
              ? "Trình duyệt hoặc thiết bị đang chặn camera. Hãy cấp quyền camera cho trang này trong cài đặt trình duyệt và thiết bị."
              : "Trình duyệt hoặc thiết bị đang chặn camera. Kiểm tra quyền website và cài đặt thiết bị theo hướng dẫn bên dưới."
            : name === "NotFoundError"
              ? mode === "staff"
                ? "Không tìm thấy camera. Hãy dùng thiết bị có camera để quét."
                : "Không tìm thấy camera. Mở thiệp trên thiết bị có camera rồi thử lại."
              : name === "NotReadableError" || name === "AbortError"
                ? "Camera đang bận hoặc không khởi động được. Đóng ứng dụng đang dùng camera rồi thử lại."
                : "Không mở được camera. Kiểm tra camera, kết nối HTTPS và thử lại.",
          permissionDenied,
        );
      }
    };
    // If React immediately tears down the effect, do not open a second
    // physical stream or emit duplicate permission prompts.
    queueMicrotask(() => {
      if (stopped) return;
      if (document.hidden) hide();
      else void start();
    });
    document.addEventListener("visibilitychange", hide);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [mode]);
  return (
    <div>
      <p role="status">
        {ready
          ? mode === "staff"
            ? "Đưa QR cá nhân của sinh viên vào giữa khung hình, giữ máy ổn định."
            : "Đưa QR đang trình chiếu vào giữa khung hình, giữ máy ổn định."
          : needsTap
            ? "Camera đã được cho phép. Chạm nút bên dưới để bắt đầu hiển thị video."
            : "Đang mở camera…"}
      </p>
      {needsTap && (
        <button
          type="button"
          className="attendance-resume-camera"
          onClick={() => resumeVideo.current?.()}
        >
          Bật video camera
        </button>
      )}
      <video
        ref={video}
        className="attendance-camera"
        muted
        playsInline
        aria-label={
          mode === "staff"
            ? "Camera quét QR sinh viên"
            : "Camera quét QR điểm danh"
        }
      />
    </div>
  );
}
