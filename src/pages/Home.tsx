import { Suspense, lazy, type RefObject } from "react";
import { useOutletContext } from "react-router-dom";
import { Loading } from "../components/Feedback";
import {
  PublicHeader,
  PublicFooter,
} from "../features/public-home/PublicHeader";
import {
  LoadMore,
  PublicFilters,
  PublicSearch,
  feedbackFor,
} from "../features/public-home/PublicControls";
import { usePublicTheme } from "../features/public-home/usePublicTheme";
import { usePublicEvents } from "../features/public-home/usePublicEvents";
import "../features/public-home/public-home.css";

const themes = {
  calendar: lazy(() => import("../features/public-home/themes/calendar")),
  scrapbook: lazy(() => import("../features/public-home/themes/scrapbook")),
  clay: lazy(() => import("../features/public-home/themes/clay")),
};

export default function Home() {
  const main = useOutletContext<RefObject<HTMLElement | null>>();
  const { theme, selectTheme } = usePublicTheme();
  const model = usePublicEvents();
  const Theme = themes[theme];
  return (
    <div className="public-home" data-theme={theme}>
      <a className="skip-link" href="#main">
        Đến nội dung chính
      </a>
      <PublicHeader theme={theme} selectTheme={selectTheme} />
      <main ref={main} id="main" tabIndex={-1}>
        <Suspense fallback={<Loading />}>
          <Theme
            events={model.events}
            matchingEvents={model.matchingEvents}
            now={model.now}
            calendarAnchor={model.calendarAnchor}
            weekStart={model.weekStart}
            setWeekStart={model.setWeekStart}
            selectedDay={model.selectedDay}
            setSelectedDay={model.setSelectedDay}
            search={<PublicSearch model={model} submit={theme === "clay"} />}
            filters={<PublicFilters model={model} />}
            feedback={feedbackFor(model)}
            loadMore={
              model.hasMore && !model.error ? <LoadMore model={model} /> : null
            }
          />
        </Suspense>
      </main>
      <PublicFooter />
    </div>
  );
}
