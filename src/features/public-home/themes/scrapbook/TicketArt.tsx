// One-colour pen sketches for recurring campus themes. No event data is
// encoded in the illustration or in the purely ornamental barcode.
type Sketch =
  | "greeting"
  | "lantern"
  | "tent"
  | "books"
  | "cap"
  | "ball"
  | "megaphone"
  | "music";

function chooseSketch(title: string, greeting: boolean): Sketch {
  if (greeting) return "greeting";
  if (/trung-thu|trang-ram|long-den/.test(title)) return "lantern";
  if (
    /sach|doc-sach|hoi-thao|sinh-hoat|tap-huan|chuyen-de|workshop/.test(title)
  )
    return "books";
  if (/tot-nghiep|hoc-bong|hoc-tap|tuyen-duong/.test(title)) return "cap";
  if (/am-nhac|van-nghe|giai-dieu|van-hoa|ca-hat/.test(title)) return "music";
  if (/bong-chuyen|bong-ro|bong-da|the-thao/.test(title)) return "ball";
  if (/tinh-nguyen|hien-mau|tiep-suc|trao-qua/.test(title)) return "greeting";
  if (/cau-lac-bo|clb|cam-trai|hoi-cho|ngay-hoi|giao-luu/.test(title))
    return "tent";
  return "megaphone";
}

const ink: Record<Sketch, string> = {
  ball: "M56 53a43 43 0 1 0 86 0 43 43 0 1 0-86 0ZM104 11q-22 16-7 42 19 1 31 31M97 53q-10 17-37 18M92 13q-17 16-6 40-14 10-29 9M77 19q-10 13-3 31l-18 3m13 31q32-5 39-24m-27 32q26-5 35-23m24-2q-9-22-34-24m36 10q-14-20-40-20M39 34l-15-9m14 24-26-1m30 14-19 5m130-39 15-13m-12 30 32-8m-28 24 18 4",
  megaphone:
    "M47 53q28-6 65-40c-5 18 0 43 13 57q-32-8-70 2c-5-3-7-10-8-19Zm1 1-10 2q-5 14 6 22l12-6m54-57c17-15 31 52 16 55m-15-30q11-6 13 4t-9 9M65 69l-6 28 12 1 5-20 5-1 1-10M146 17l13-13m-8 27 23-6m-23 20 17 6",
  lantern:
    "M9 38Q34 12 76 15l16-9M37 20l-8-7m30 2 13-9m-6 10 16 7M51 17v15m-8 0h17v5H43zM46 38c-26 2-29 38 0 40m12-40c25 0 30 36-1 40M46 39q-12 18 1 38h9q13-20 0-38zM43 79h17v5H43zM52 85v13m-5 3 4-10 5 10M43 46h15m-16 9h19m-20 8h19m-16 8h12M111 64q0-19 18-23 5-26 23-26c7 4-4 13-10 21 19-16 37-12 25 0l-23 12q13 1 9 14 19 8 20 23c10-4 12 12-1 11q-5 7-35 3l1-9-8 9h-9l2-20q-11-3-12-15ZM127 57h1m-17 6 4-1m-74 38q-22 5-37-2m8-6q-11-15 6-14m122-61 2-10m28 10 10-8m-4 25 16-2",
  tent: "M10 58q32 6 63-28Q104 23 119 4q15 19 59 26l3 17q-4 7-14 1-6 6-14 0-5 6-15 0-7 6-16 0-10 7-17 0-8 6-16 0-10 6-18-1l2-17q47 6 105 0M80 51l-7 45m101-45 5 44M17 59l6 13 8-13m3-1 12 10 2-15m5-3 13 6-3-14M91 94c4-19 20-19 22 0 1-27 24-26 25-1 4-18 21-19 22 1M111 71a8 8 0 1 0-16 0 8 8 0 0 0 16 0Zm22-4a8 8 0 1 0-16 0 8 8 0 0 0 16 0Zm19 5a7 7 0 1 0-14 0 7 7 0 0 0 14 0ZM188 23l5-12m3 22 13-10m-12 21 15-2",
  books:
    "M20 28q28-8 69 14 31-24 68-14l5 56q-39-11-73 12c-12-12-51-19-74-13zM89 42v53M32 39q30 0 46 12M31 53q26 0 46 11m-48 1q28 2 43 9m28-21q21-17 44-13m-41 21q15-11 37-10M121 6l9-2 13 69-3 12-6-9zM33 17l-8-9m24 7 1-11m120 17 11-10m-4 23 19-4m-17 16 12 5",
  greeting:
    "M30 30l108-11 6 63-109 8zM33 32l56 31 47-42m-62 35L36 87m68-34 39 28M157 65c-14-11-9-24 2-16 7-12 23-6 12 8l-7 10zM16 21l-8-8m18 2-3-9m122 6 8-9m4 25 16-5m6 18 13 1M11 74l-6 7m18 3-6 13",
  cap: "M10 43 92 13l82 25-77 32zM48 57v22q46 24 94-6V52M92 39l56 10 8 29m-9 15 7-15 6-1 7 15zM34 22l-7-8m19 0-4-9m107 10 5-10m8 19 13-8m5 32 12 4",
  music:
    "M53 54q-12-24 19-39c32-7 46 38 10 48L54 52Zm24 8-49 34-9-10 34-36M64 24l24 30m-32-21 23 23m-22-9 34-25M24 96c8 6 19 6 28-1m76-23-2-48 35-11 2 44c-15-5-22 14-8 14 7-1 8-4 8-13m-36 14c-19-8-25 15-9 14q11-3 9-14Zm43-55 12-8m-3 20 17-3m-16 14 13 5",
};

export function TicketArt({
  title,
  greeting,
}: {
  title: string;
  greeting: boolean;
}) {
  return (
    <svg
      className="sb-ticket-art"
      viewBox="0 0 216 106"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ink[chooseSketch(title, greeting)]} />
    </svg>
  );
}
