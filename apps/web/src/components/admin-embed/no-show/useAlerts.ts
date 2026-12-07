"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HISTORY_LIMIT, LATEST_LIMIT, applyEnrichment, mergeHistory, monthEnd, type NoShowReport, type Person } from "@/lib/adminNoShow";
import { enrichReports, fetchLatestReports, fetchPeople, fetchReportsBetween } from "./noShowIo";

/**
 * _NoShowAlertsScreenState._load and its three background passes: people for
 * the filters, the 500-row history (latest view only) and the shift/session
 * enrichment. A newer load makes every older pass drop its answer.
 */
export function useAlerts() {
  const [loading, setLoading] = useState(true);
  const [enriching, setEnriching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<NoShowReport[]>([]);
  const [teachers, setTeachers] = useState<Person[]>([]);
  const [students, setStudents] = useState<Person[]>([]);
  const generation = useRef(0);
  const teachersLoaded = useRef(false);

  const load = useCallback(async (month: Date | null) => {
    const gen = ++generation.current;
    setLoading(true);
    setEnriching(false);
    setError(null);
    try {
      const base = month === null ? await fetchLatestReports(LATEST_LIMIT) : await fetchReportsBetween(month, monthEnd(month));
      if (gen !== generation.current) return;
      setReports(base);
      setLoading(false);
      setEnriching(base.length > 0);

      if (!teachersLoaded.current) {
        void Promise.all([fetchPeople("teacher"), fetchPeople("student")])
          .then(([t, s]) => {
            if (gen !== generation.current) return;
            setTeachers(t);
            setStudents(s);
            teachersLoaded.current = t.length > 0;
          })
          .catch(() => {});
      }
      if (month === null) {
        void fetchLatestReports(HISTORY_LIMIT)
          .then((history) => {
            if (gen !== generation.current) return;
            setReports((current) => mergeHistory(history, current));
          })
          .catch(() => {});
      }
      void enrichReports(base)
        .then((enriched) => {
          if (gen !== generation.current) return;
          setReports((current) => applyEnrichment(current, enriched));
          setEnriching(false);
        })
        .catch(() => {
          if (gen !== generation.current) return;
          setEnriching(false);
        });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  }, []);

  const patchReport = useCallback((key: (r: NoShowReport) => boolean, change: (r: NoShowReport) => NoShowReport) => {
    setReports((current) => current.map((r) => (key(r) ? change(r) : r)));
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  return { loading, enriching, error, reports, teachers, students, load, patchReport };
}
