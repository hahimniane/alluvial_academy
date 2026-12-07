"use client";

import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { tr } from "@/lib/i18n";
import { EMPTY_FILTERS, filtersForMonth, sameMonth, type Filters } from "@/lib/adminNoShow";
import { AccessPrompt } from "../AccessPrompt";
import { SnackView, useSnack } from "../ui";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { AlertsView } from "./AlertsView";
import { DroppedOutView } from "./DroppedOutView";
import { useAlerts } from "./useAlerts";

/** Class Presence (NoShowAlertsScreen) inside the Flutter dashboard. */
export function NoShowAlertsAdmin() {
  const { access } = useEmbeddedAdmin("noShowAlerts");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("Class Presence")} />;
  return <ClassPresence />;
}

type View = "didNotShow" | "droppedOut";

function ClassPresence() {
  const alerts = useAlerts();
  const { snack, say } = useSnack();
  const [view, setView] = useState<View>("didNotShow");
  const [month, setMonth] = useState<Date | null>(null);
  const [filters, setFiltersState] = useState<Filters>(EMPTY_FILTERS);
  const setFilters = (update: (f: Filters) => Filters) => setFiltersState(update);

  const changeMonth = (next: Date | null) => {
    if (sameMonth(next, month)) return;
    setMonth(next);
    setFiltersState((f) => filtersForMonth(f, next));
    void alerts.load(next);
  };

  return (
    <main className="flex h-screen flex-col bg-[#F8FAFC] text-[#1E293B]">
      <header className="flex h-14 shrink-0 items-center bg-white px-4 shadow-[0_0.5px_0_rgba(0,0,0,0.12)]">
        <h1 className="flex-1 text-base font-semibold text-[#1E293B]">{tr("Class Presence")}</h1>
        <button
          type="button"
          disabled={alerts.loading}
          onClick={() => void alerts.load(month)}
          title={tr("Refresh")}
          aria-label={tr("Refresh")}
          className="grid h-10 w-10 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9] disabled:opacity-40"
        >
          <RefreshCw size={20} />
        </button>
      </header>
      <nav className="flex shrink-0 gap-2 bg-white px-4 pt-2" role="tablist">
        {(
          [
            ["didNotShow", "Did not show up"],
            ["droppedOut", "Dropped out"],
          ] as const
        ).map(([value, label]) => {
          const selected = view === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setView(value)}
              className={`border-b-[2.5px] px-3.5 py-2.5 text-[13px] ${selected ? "border-[#2563EB] font-bold text-[#2563EB]" : "border-transparent font-medium text-[#64748B]"}`}
            >
              {tr(label)}
            </button>
          );
        })}
      </nav>
      {view === "droppedOut" ? (
        <DroppedOutView say={say} />
      ) : (
        <AlertsView
          loading={alerts.loading}
          enriching={alerts.enriching}
          error={alerts.error}
          reports={alerts.reports}
          teachers={alerts.teachers}
          students={alerts.students}
          month={month}
          filters={filters}
          setFilters={setFilters}
          onMonth={changeMonth}
          onRetry={() => void alerts.load(month)}
          patchReport={alerts.patchReport}
          say={say}
        />
      )}
      <SnackView snack={snack} />
    </main>
  );
}
