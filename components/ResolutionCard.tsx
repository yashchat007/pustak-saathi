"use client";

import { ArrowRightIcon, htmlLangFor } from "@/components/Icons";
import {
  GOAL_MINUTE_OPTIONS,
  getWeekDaysProgress,
  type GoalMinutes,
  type ResolutionState,
} from "@/components/reading-goal";
import { companionCopy } from "@/lib/companion-copy";
import { OUTPUT_LANGUAGES } from "@/lib/languages";
import { readerCopy } from "@/lib/reader-copy";

type ResolutionCardProps = {
  state: ResolutionState;
  todayStamp: string;
  language: string;
  busy?: boolean;
  onChangeGoal: (mins: GoalMinutes) => void;
  onContinue: () => void;
};

function parseDateStamp(stamp: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(stamp);
  if (!match) {
    return null;
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function ResolutionCard({
  state,
  todayStamp,
  language,
  busy = false,
  onChangeGoal,
  onContinue,
}: ResolutionCardProps) {
  const copy = companionCopy(language);
  const rCopy = readerCopy(language);
  const anchorDate = parseDateStamp(todayStamp);
  const todayMinutes = todayStamp ? Math.round(state.dailyMinutes[todayStamp] ?? 0) : 0;
  const goalRatio = Math.min(1, todayMinutes / Math.max(1, state.goalMinutes));
  const ringRadius = 34;
  const circumference = 2 * Math.PI * ringRadius;
  const dashOffset = circumference * (1 - goalRatio);
  const weekdays = anchorDate
    ? getWeekDaysProgress(state, anchorDate)
    : Array.from({ length: 7 }, (_, index) => ({
        stamp: `day-${index}`,
        index,
        minutes: 0,
        active: false,
        isToday: false,
      }));
  const last = state.lastBook;
  const lastLangMeta = last ? OUTPUT_LANGUAGES[last.language] : null;
  const completedTotal = Object.values(state.completedChapters ?? {}).reduce(
    (sum, list) => sum + list.length,
    0,
  );

  return (
    <section className="resolution-strip stagger-3" aria-label={copy.resolutionBadge}>
      <div className="resolution-ring-wrap">
        <svg className="goal-ring-svg" viewBox="0 0 84 84" aria-hidden="true">
          <circle className="goal-ring-track" cx="42" cy="42" r={ringRadius} />
          <circle
            className={goalRatio >= 1 ? "goal-ring-fill is-complete" : "goal-ring-fill"}
            cx="42"
            cy="42"
            r={ringRadius}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="goal-ring-center">
          <strong>{todayMinutes}</strong>
          <span>/ {state.goalMinutes} {copy.minutesUnit}</span>
        </div>
      </div>

      <div className="resolution-body">
        <div className="resolution-head-line">
          <h2 className="resolution-title">{copy.resolutionTitle}</h2>
          <span className="resolution-meta-line">
            {rCopy.dailyRingLabel}
            {completedTotal > 0 ? ` · ${completedTotal} ${rCopy.chaptersCompleted}` : ""}
          </span>
        </div>

        <div className="resolution-controls-row">
          <div className="goal-pills" role="group" aria-label={copy.dailyGoalLabel}>
            {GOAL_MINUTE_OPTIONS.map((mins) => {
              const active = state.goalMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  className={active ? "goal-pill is-active" : "goal-pill"}
                  aria-pressed={active}
                  onClick={() => onChangeGoal(mins)}
                >
                  {mins}m
                </button>
              );
            })}
          </div>

          <div className="weekday-dots" aria-hidden="true">
            {weekdays.map((day) => (
              <span
                key={day.stamp}
                className={[
                  "weekday-dot",
                  day.active ? "is-active" : "",
                  day.isToday ? "is-today" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {copy.weekdays[day.index]}
              </span>
            ))}
          </div>
        </div>
      </div>

      {last ? (
        <div className="continue-strip">
          <div className="continue-meta">
            <span className="continue-label">{copy.continueTitle}</span>
            <div className="continue-title-row">
              <strong className="continue-book-title">{last.title}</strong>
              {lastLangMeta ? (
                <span className="script-tag" lang={htmlLangFor(last.language)}>
                  {lastLangMeta.nativeName}
                </span>
              ) : null}
              {typeof last.chapterIdx === "number" ? (
                <span className="continue-chapter-tag">
                  {rCopy.chapterLabel} {last.chapterIdx + 1}
                  {typeof last.pageIdx === "number" ? ` · p.${last.pageIdx + 1}` : ""}
                </span>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            className="button secondary btn-sm continue-btn"
            disabled={busy}
            onClick={onContinue}
          >
            <span>{copy.continueButton}</span>
            <ArrowRightIcon size={14} />
          </button>
        </div>
      ) : null}
    </section>
  );
}
