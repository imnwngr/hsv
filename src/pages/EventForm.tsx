import { useAdminLifetime } from "../features/admin/Auth";
import { AutoGrowingTextarea } from "../components/AutoGrowingTextarea";
import { EventAppearance } from "../components/EventAppearance";
import { DEFAULT_THEME, normalizeTheme } from "../lib/eventTheme";
import "../styles/materials.css";
import { MusicEditor } from "../components/MusicEditor";
import { uploadMusic, discardMusic } from "../features/events/music";
import { RichQuoteEditor } from "../components/RichQuoteEditor";
import { LocationMethodIcon } from "../components/LocationMethodIcon";
import { useEffect, useState } from "react";
import { useForm, type FieldPath, type FieldPathValue } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useBlocker, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  getEvent,
  listGuests,
  listInvitations,
  saveEvent,
} from "../features/events/api";
import { mapLink, slug } from "../lib/domain";
import { eventSchema, codeSchema } from "../lib/validation";
import { errorMessage } from "../lib/supabase";
import type { ClubEvent, EventInput, Guest, Invitation } from "../types/domain";
import { Empty, ErrorState, Loading } from "../components/Feedback";
import { GuestSelection } from "../features/guests/GuestSelection";
import { InvitationManager } from "../features/invitations/InvitationManager";
import { Confirm } from "../components/Confirm";
import { EditorNavigation } from "../components/EditorNavigation";
import { AttendanceEditor } from "../features/attendance/AttendanceEditor";
import { isDefaultAttendance } from "../features/attendance/configPolicy";
import {
  attendanceDate,
  attendanceMethods,
  attendanceTime,
  attendanceTimeOnEvent,
} from "../features/attendance/model";
import { RangePicker } from "../components/RangePicker";
import { AgendaEditor } from "../components/AgendaEditor";
import { ImageEditor } from "../components/ImageEditor";
import { uploadVenueImage, discardVenueImage } from "../features/events/images";
export default function EventForm() {
  const { eventCode } = useParams();
  const eq = useQuery({
    queryKey: ["event", eventCode],
    enabled: !!eventCode,
    queryFn: () => getEvent(eventCode!),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const guests = useQuery({ queryKey: ["guests"], queryFn: listGuests });
  const iq = useQuery({
    queryKey: ["invitations", eq.data?.id],
    enabled: !!eq.data?.id,
    queryFn: () => listInvitations(eq.data!.id),
  });
  if (
    guests.isPending ||
    (eventCode && (eq.isPending || (eq.data && iq.isPending)))
  )
    return <Loading />;
  const error = guests.error || eq.error || iq.error;
  if (error) return <ErrorState error={error} />;
  if (eventCode && !eq.data) return <Empty>Không tìm thấy sự kiện.</Empty>;
  return (
    <EventEditor
      key={eq.data?.updated_at ?? "new"}
      event={eq.data ?? undefined}
      guests={guests.data!}
      invitations={iq.data ?? []}
    />
  );
}
function EventEditor({
  event,
  guests,
  invitations,
}: {
  event?: ClubEvent;
  guests: Guest[];
  invitations: Invitation[];
}) {
  const active = useAdminLifetime();
  const navigate = useNavigate(),
    cache = useQueryClient();
  const initialMethod =
    event?.location_method === "place" ||
    (!event?.maps_url && Boolean(event?.place_id))
      ? "place"
      : "url";
  const initial: EventInput = {
    event_type: "invitation",
    code: "",
    title: "",
    description: "",
    description_rich: null,
    music_path: null,
    quote_one: "",
    quote_two: null,
    starts_at: "",
    ends_at: "",
    status: "draft",
    venue_name: "",
    address: "",
    directions: "",
    latitude: null,
    longitude: null,
    place_id: "",
    ...event,
    theme: normalizeTheme(event?.theme ?? DEFAULT_THEME),
    location_method: initialMethod,
    maps_url:
      initialMethod === "url"
        ? event?.maps_url || (event ? mapLink(event) : "") || ""
        : (event?.maps_url ?? ""),
    agenda: event?.agenda ?? [],
    venue_image_path: event?.venue_image_path ?? null,
    attendance_config: event?.attendance_config ?? null,
    default_invitation_id: event?.default_invitation_id ?? null,
  };
  const form = useForm<EventInput>({
    resolver: zodResolver(eventSchema),
    defaultValues: initial,
  });
  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors, isDirty },
  } = form;
  const [selected, setSelected] = useState(invitations.map((i) => i.guest_id));
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const selectionDirty =
    JSON.stringify([...selected].sort()) !==
    JSON.stringify(invitations.map((i) => i.guest_id).sort());
  const dirty =
    isDirty || selectionDirty || imageFile !== null || musicFile !== null;
  const blocker = useBlocker(dirty && !saving);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty && !saving) e.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, saving]);
  const change = <K extends FieldPath<EventInput>>(
    key: K,
    value: FieldPathValue<EventInput, K>,
  ) => setValue(key, value, { shouldDirty: true, shouldValidate: true });
  const changeEventTime = (key: "starts_at" | "ends_at", value: string) => {
    const previous = form.getValues();
    const next = { ...previous, [key]: value };
    const durationMinutes = previous.attendance_config?.duration_minutes ?? 15;
    change(key, value);
    if (
      !previous.attendance_config ||
      !attendanceMethods(previous.attendance_config).self_checkin ||
      !attendanceDate(
        "round_one",
        next.starts_at,
        next.ends_at,
        durationMinutes,
      )
    )
      return;
    const config = { ...previous.attendance_config };
    for (const round of ["round_one", "round_two"] as const) {
      if (
        attendanceDate(
          round,
          previous.starts_at,
          previous.ends_at,
          durationMinutes,
        ) !==
        attendanceDate(round, next.starts_at, next.ends_at, durationMinutes)
      )
        config[round] = attendanceTimeOnEvent(
          attendanceTime(config[round]),
          round,
          next.starts_at,
          next.ends_at,
          durationMinutes,
        );
    }
    change("attendance_config", config);
  };
  const field = (
    name: "title" | "code" | "venue_name" | "address" | "place_id" | "maps_url",
    label: string,
  ) => (
    <label>
      {label}
      <input
        {...register(name)}
        aria-label={label}
        aria-invalid={!!errors[name]}
      />
      {errors[name] && (
        <span className="field-error">{errors[name]?.message}</span>
      )}
    </label>
  );
  const location = watch("location_method");
  const congratulation = watch("event_type") === "congratulation";
  const retainedLocationInvalid = (
    [
      "venue_name",
      "address",
      "directions",
      "place_id",
      "maps_url",
      "latitude",
      "longitude",
    ] as const
  ).some((key) => Boolean(errors[key]));
  const url = mapLink(watch());
  return (
    <section className="editor" inert={saving}>
      <Link to="/admin/">Về danh sách quản trị</Link>
      <h1>{event ? "Chỉnh sửa sự kiện" : "Thêm sự kiện"}</h1>
      <p className="editor-intro">
        Chuẩn bị nội dung, chương trình và danh sách khách mời. Mọi thay đổi chỉ
        được áp dụng khi lưu.
      </p>
      <EditorNavigation congratulation={congratulation} />
      <form
        noValidate
        onSubmitCapture={(e) => {
          if (e.currentTarget.querySelector('[data-time-invalid="true"]')) {
            e.preventDefault();
            e.stopPropagation();
            toast.error("Vui lòng hoàn tất giờ hợp lệ trước khi lưu.");
          }
        }}
        onSubmit={handleSubmit(async (values) => {
          if (event && !values.code) {
            form.setError("code", {
              message: "Mã sự kiện đã tạo không được để trống.",
            });
            return;
          }
          if (!event && !values.code)
            values.code = slug(values.title).slice(0, 80).replace(/-+$/, "");
          const parsedCode = codeSchema.safeParse(values.code);
          if (!parsedCode.success) {
            form.setError("code", {
              message: parsedCode.error.issues[0].message,
            });
            return;
          }
          setSaving(true);
          let uploaded: string | null = null;
          let musicUploaded: string | null = null;
          let savedSuccessfully = false;
          try {
            if (imageFile) {
              uploaded = await uploadVenueImage(imageFile);
              values.venue_image_path = uploaded;
            }
            if (!active.current) return;
            if (musicFile) {
              musicUploaded = await uploadMusic(musicFile);
              values.music_path = musicUploaded;
            }
            if (!active.current) return;
            const saved = await saveEvent(values, selected, event);
            if (!active.current) return;
            savedSuccessfully = true;
            setMusicFile(null);
            if (event?.music_path && event.music_path !== saved.music_path) {
              try {
                await discardMusic(event.music_path);
              } catch {
                toast.error(
                  "Đã lưu; nhạc cũ còn trong danh sách dọn nhạc tạm.",
                );
              }
            }
            setImageFile(null);
            if (
              event?.venue_image_path &&
              event.venue_image_path !== saved.venue_image_path
            ) {
              try {
                await discardVenueImage(event.venue_image_path);
              } catch {
                toast.error("Sự kiện đã lưu; cần dọn ảnh cũ chưa dùng.");
              }
            }
            if (!active.current) return;
            form.reset({ ...initial, ...saved });
            setSelected(selected);
            // Refetching the old code after a rename would remove this editor
            // before it can navigate. The destination fetches the new code.
            void cache.invalidateQueries({
              refetchType: saved.code === event?.code ? "active" : "none",
            });
            toast.success("Đã lưu sự kiện");
            navigate(`/admin/edit/${saved.code}`, { replace: true });
          } catch (error) {
            if (!active.current) return;
            if (musicUploaded && !savedSuccessfully) {
              try {
                await discardMusic(musicUploaded);
              } catch {
                toast.error("Nhạc upload còn trong danh sách dọn nhạc tạm.");
              }
            }
            if (uploaded) {
              try {
                await discardVenueImage(uploaded);
              } catch {
                toast.error(
                  "Ảnh upload chưa gắn được ghi nhận để dọn lại trong danh sách ảnh tạm.",
                );
              }
            }
            toast.error(errorMessage(error));
          } finally {
            setSaving(false);
          }
        })}
      >
        <fieldset id="editor-basics">
          <legend>Thông tin sự kiện</legend>
          <fieldset className="event-type-picker">
            <legend>Loại thiệp</legend>
            <div className="event-type-options">
              {(["invitation", "congratulation"] as const).map((type) => (
                <label
                  key={type}
                  className={`event-type-option ${watch("event_type") === type ? "selected" : ""}`}
                >
                  <input
                    type="radio"
                    {...register("event_type", {
                      onChange: () => void form.trigger(),
                    })}
                    value={type}
                  />
                  <span>
                    <strong>
                      {type === "invitation" ? "Thiệp mời" : "Thiệp chúc"}
                    </strong>
                    <small>
                      {type === "invitation"
                        ? "Mời tham dự, có thời gian và địa điểm."
                        : "Gửi lời chúc, không cần thời gian hay địa điểm."}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            {congratulation && (
              <p className="notice" role="status">
                Thời gian và địa điểm đã nhập được giữ lại khi lưu, nhưng không
                xuất hiện trên Thiệp chúc. Chọn lại Thiệp mời để tiếp tục chỉnh
                sửa.
              </p>
            )}
            {congratulation && retainedLocationInvalid && (
              <div className="notice" role="alert">
                <p>
                  Dữ liệu địa điểm đang giữ chưa hợp lệ. Thiệp chúc không yêu
                  cầu địa điểm; hãy sửa hoặc xóa phần đã nhập rồi chọn lại Thiệp
                  chúc.
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => change("event_type", "invitation")}
                >
                  Quay lại sửa địa điểm
                </button>
              </div>
            )}
          </fieldset>
          <div className="editor-identity-fields">
            <label>
              Tên sự kiện *
              <AutoGrowingTextarea
                {...register("title")}
                value={watch("title")}
                aria-label="Tên sự kiện *"
                aria-invalid={!!errors.title}
              />
              {errors.title && (
                <span className="field-error">{errors.title.message}</span>
              )}
            </label>
            {field("code", "Mã sự kiện")}
          </div>
          {!event && (
            <small className="field-hint">
              Để trống để tạo mã từ tên khi lưu lần đầu; nếu trùng hãy chỉnh mã.
            </small>
          )}
        </fieldset>
        <EventAppearance
          value={watch("theme")}
          type={watch("event_type")}
          onChange={(v) => change("theme", v)}
        />
        <fieldset id="editor-content">
          <legend>Nội dung & nhạc nền</legend>
          <RichQuoteEditor
            label="Mô tả"
            value={
              watch("description_rich") ??
              (watch("description")
                ? {
                    type: "doc",
                    content: watch("description")
                      .split("\n")
                      .map((text) => ({
                        type: "paragraph",
                        content: text ? [{ type: "text", text }] : [],
                      })),
                  }
                : null)
            }
            onChange={(v) => {
              change("description_rich", v);
              change("description", "");
            }}
          />
          {errors.description_rich && (
            <span className="field-error">
              {String(errors.description_rich.message)}
            </span>
          )}
          <MusicEditor
            file={musicFile}
            path={watch("music_path")}
            onChange={(file, remove) => {
              setMusicFile(file);
              if (remove) change("music_path", null);
            }}
          />
          <label>
            Quote 1 — Nội dung
            <textarea rows={4} maxLength={5000} {...register("quote_one")} />
          </label>
          {watch("quote_one")?.trim() && (
            <blockquote className="quote-one-preview">
              {watch("quote_one")}
            </blockquote>
          )}
          <RichQuoteEditor
            value={watch("quote_two")}
            onChange={(v) => change("quote_two", v)}
          />
          {errors.quote_two && (
            <span className="field-error">
              {String(errors.quote_two.message)}
            </span>
          )}
        </fieldset>
        {!congratulation && (
          <fieldset id="editor-time">
            <legend>Thời gian</legend>
            <RangePicker
              label="Thời gian sự kiện"
              dateTime
              start={watch("starts_at") ?? ""}
              end={watch("ends_at") ?? ""}
              onStart={(v) => changeEventTime("starts_at", v)}
              onEnd={(v) => changeEventTime("ends_at", v)}
              error={errors.starts_at?.message || errors.ends_at?.message}
            />
            <p className="footnote">Giờ Việt Nam (UTC+7), 00:00–23:59.</p>
          </fieldset>
        )}
        {!congratulation && (
          <fieldset id="editor-venue">
            <legend>Địa điểm</legend>
            <fieldset>
              <legend>Chọn phương thức liên kết địa điểm</legend>
              <div className="location-choices">
                {(["url", "place"] as const).map((v) => (
                  <label
                    className={`location-choice ${location === v ? "selected" : ""}`}
                    key={v}
                  >
                    <input
                      type="radio"
                      aria-label={
                        v === "url" ? "Google Maps URL" : "Google Place ID"
                      }
                      name="location-method"
                      checked={location === v}
                      onChange={() => change("location_method", v)}
                    />
                    <LocationMethodIcon method={v} />
                    <span>
                      <strong>
                        {v === "url" ? "Google Maps URL" : "Google Place ID"}
                      </strong>
                      <small>
                        {v === "url"
                          ? "Dán liên kết chia sẻ từ Google Maps, kể cả link rút gọn."
                          : "Dùng mã định danh chính xác của địa điểm trên Google Maps."}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="field-hint">
              {location === "url"
                ? "Mở Google Maps → Chia sẻ → Sao chép liên kết HTTPS."
                : "Nhập Place ID; nút xem trước giúp kiểm tra đúng địa điểm."}
            </p>
            {location === "url" && field("maps_url", "Google Maps URL *")}
            {location === "place" && field("place_id", "Google Place ID *")}
            <div className="form-grid">
              {field("venue_name", "Tên địa điểm")}
              {field("address", "Địa chỉ")}
            </div>
            <label>
              Hướng dẫn vị trí
              <textarea {...register("directions")} />
            </label>
            {url && (
              <a href={url} target="_blank" rel="noopener noreferrer">
                Xem trước vị trí trên Google Maps
              </a>
            )}
          </fieldset>
        )}
        {!congratulation && (
          <ImageEditor
            file={imageFile}
            path={watch("venue_image_path")}
            disabled={saving}
            onChange={(file, remove) => {
              setImageFile(file);
              if (remove) change("venue_image_path", null);
            }}
          />
        )}
        <AgendaEditor
          items={watch("agenda") ?? []}
          onChange={(v) => change("agenda", v)}
        />
        {errors.agenda && (
          <p className="field-error" role="alert">
            Thông tin chương trình chưa hợp lệ.
          </p>
        )}
        <GuestSelection
          guests={guests}
          selected={selected}
          onChange={setSelected}
        />
        <fieldset id="editor-publish">
          <legend>Thiệp hiển thị khi mở sự kiện</legend>
          <label>
            Người hoặc đơn vị nhận thiệp
            <select
              value={watch("default_invitation_id") ?? ""}
              onChange={(e) =>
                change("default_invitation_id", e.target.value || null)
              }
            >
              <option value="">Hiển thị trang giới thiệu sự kiện</option>
              {invitations
                .filter((i) => selected.includes(i.guest_id))
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
            </select>
          </label>
          <p className="field-hint">
            Thiệp này sẽ được mở từ danh sách sự kiện công khai. Chỉ chọn được
            người hoặc đơn vị đã có thiệp được lưu trong sự kiện.
          </p>
          <div className="publication-summary">
            <p className={`status ${event?.status ?? "draft"}`}>
              {event?.status === "published"
                ? "Đã công khai"
                : "Chưa công khai"}
            </p>
            <p className="field-hint">
              Bản nháp chỉ dành cho quản trị. Đổi trạng thái tại danh sách sự
              kiện; Lưu nội dung không tự công khai.
            </p>
          </div>
          {event && <a href="#invitation-links">Đến danh sách thiệp</a>}
        </fieldset>
        {!congratulation && (
          <AttendanceEditor
            value={watch("attendance_config")}
            event={watch()}
            saved={event}
            onChange={(v) =>
              change(
                "attendance_config",
                !event?.attendance_config &&
                  isDefaultAttendance(v, watch("starts_at"), watch("ends_at"))
                  ? null
                  : v,
              )
            }
            error={errors.attendance_config?.message}
          />
        )}
        {dirty && (
          <div className="save-bar dirty-save-bar">
            <span>Có thay đổi chưa lưu</span>
            <button disabled={saving}>
              {saving ? "Đang lưu…" : "Lưu sự kiện"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => {
                form.reset();
                setMusicFile(null);
                setImageFile(null);
                setSelected(invitations.map((i) => i.guest_id));
              }}
            >
              Hủy thay đổi
            </button>
          </div>
        )}
      </form>
      {event && (
        <InvitationManager
          invitations={invitations}
          code={event.code}
          eventId={event.id}
          type={event.event_type}
        />
      )}
      {!event && (
        <section id="invitation-links">
          <h2>Liên kết thiệp</h2>
          <p>Lưu sự kiện và danh sách khách mời để tạo liên kết.</p>
        </section>
      )}
      {blocker.state === "blocked" && (
        <Confirm
          title="Rời trang khi chưa lưu?"
          onClose={() => blocker.reset()}
          onConfirm={() => blocker.proceed()}
        >
          Thay đổi chưa lưu sẽ bị mất.
        </Confirm>
      )}
    </section>
  );
}
