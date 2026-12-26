"use client";

import { ArrowRightIcon, TargetGoalIcon, htmlLangFor } from "@/components/Icons";
import {
  GOAL_MINUTE_OPTIONS,
  getWeekDaysProgress,
  type GoalMinutes,
  type ResolutionState,
} from "@/components/reading-goal";
import { companionCopy } from "@/lib/companion-copy";
import { OUTPUT_LANGUAGES } from "@/lib/languages";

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
  const anchorDate = parseDateStamp(todayStamp);
  const todayMinutes = todayStamp ? Math.round(state.dailyMinutes[todayStamp] ?? 0) : 0;
  const goalPct = Math.min(100, Math.round((todayMinutes / Math.max(1, state.goalMinutes)) * 100));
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

  function handleSpotMove(event: React.PointerEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }

  return (
    <section
      className="resolution-card stagger-3"
      aria-label={copy.resolutionBadge}
      onPointerMove={handleSpotMove}
    >
      <div className="resolution-top">
        <div className="resolution-heading-group">
          <span className="resolution-badge">
            <TargetGoalIcon size={13} />
            <span>{copy.resolutionBadge}</span>
          </span>
          <h2 className="resolution-title">{copy.resolutionTitle}</h2>
        </div>

        <div className="resolution-progress-pill">
          <span className="resolution-today-label">{copy.todayMinutesLabel}:</span>
          <strong>
            {todayMinutes}/{state.goalMinutes}
          </strong>
          <span>{copy.minutesUnit}</span>
        </div>
      </div>

      <div className="resolution-meter" aria-hidden="true">
        <span
          className={goalPct >= 100 ? "resolution-meter-fill is-complete" : "resolution-meter-fill"}
          style={{ transform: `scaleX(${Math.max(0.03, goalPct / 100)})` }}
        />
      </div>

      <div className="resolution-bottom">
        <div className="resolution-goal-picker" role="group" aria-label={copy.dailyGoalLabel}>
          <span className="resolution-sub-label">{copy.dailyGoalLabel}</span>
          <div className="goal-pills">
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
                  {mins}
                </button>
              );
            })}
          </div>
          <span className="resolution-unit">{copy.minutesUnit}</span>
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
