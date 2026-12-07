"use client";

import { httpsCallable } from "firebase/functions";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { functions } from "@/lib/firebase";
import {
  AI_AGES,
  AI_COUNTS,
  AI_DIFFICULTIES,
  BAYANAH_CALLABLES,
  batchPayload,
  callableMessage,
  draftQuestionsPayload,
  draftView,
  draftsFromResult,
  type AiDraft,
} from "@/lib/adminBayanah";
import { TEAL } from "./BayanahAdmin";
import { FilledBtn, Modal, Spinner, TextBtn } from "./ui";

const SELECT = "h-10 rounded border-b border-[#79747E] bg-transparent px-1 text-base outline-none focus:border-[#0386FF]";

/** Draft questions with AI, then keep the ones you like (_AiDraftDialog). Nothing is saved until Add. */
export function BayanahAiDraftDialog({ eventId, durationMs, onClose }: { eventId: string; durationMs: number; onClose: (added: number | null) => void }) {
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState(8);
  const [age, setAge] = useState<string>("children aged 8-12");
  const [difficulty, setDifficulty] = useState<string>("easy");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<AiDraft[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  const generate = async () => {
    if (topic.trim().length < 3) {
      setError("Say what the questions should be about.");
      return;
    }
    setLoading(true);
    setError("");
    setDrafts([]);
    setPicked(new Set());
    try {
      const res = await httpsCallable(functions, BAYANAH_CALLABLES.draftQuestions)(draftQuestionsPayload(eventId, topic, count, age, difficulty));
      const next = draftsFromResult(res.data);
      setDrafts(next);
      setPicked(new Set(next.map((_, i) => i))); // keep all by default
    } catch (e) {
      const isCallable = typeof (e as { code?: unknown })?.code === "string" && String((e as { code: string }).code).startsWith("functions/");
      setError(isCallable ? callableMessage(e, "The AI could not draft questions right now.") : "The AI could not draft questions right now. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const savePicked = async () => {
    if (picked.size === 0) return;
    setSaving(true);
    try {
      const res = await httpsCallable(functions, BAYANAH_CALLABLES.saveQuestionsBatch)(batchPayload(eventId, drafts, picked, durationMs));
      const saved = (res.data as { saved?: unknown } | null)?.saved;
      onClose(typeof saved === "number" ? Math.trunc(saved) : 0);
    } catch (e) {
      setError(callableMessage(e, "Could not save those questions."));
      setSaving(false);
    }
  };

  const allPicked = picked.size === drafts.length;

  return (
    <Modal
      onDismiss={() => onClose(null)}
      radius="rounded-[18px]"
      width="max-w-[608px]"
      title={
        <span className="flex items-center gap-2">
          <Sparkles size={24} className="text-[#7C3AED]" aria-hidden />
          Draft questions with AI
        </span>
      }
      actions={
        <>
          <TextBtn onClick={() => onClose(null)} disabled={saving}>
            Cancel
          </TextBtn>
          <FilledBtn onClick={() => void savePicked()} disabled={picked.size === 0 || saving} color={TEAL}>
            {saving ? <Spinner className="border-white" /> : `Add ${picked.size} question${picked.size === 1 ? "" : "s"}`}
          </FilledBtn>
        </>
      }
    >
      <div className="pt-2">
        <label className="relative block">
          <span className="absolute -top-2 left-2.5 z-10 bg-white px-1 text-xs text-[#49454F]">What should the questions be about?</span>
          <textarea
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. the life of Prophet Ibrahim, for our Bayanah"
            className="w-full resize-none rounded border border-[#79747E] bg-white px-3 py-3 text-base outline-none focus:border-2 focus:border-[#0386FF]"
          />
        </label>
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <select aria-label="How many questions" value={count} onChange={(e) => setCount(Number(e.target.value))} className={SELECT}>
            {AI_COUNTS.map((n) => (
              <option key={n} value={n}>
                {n} questions
              </option>
            ))}
          </select>
          <select aria-label="Age group" value={age} onChange={(e) => setAge(e.target.value)} className={SELECT}>
            {AI_AGES.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
          <select aria-label="Difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className={SELECT}>
            {AI_DIFFICULTIES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
          <FilledBtn onClick={() => void generate()} disabled={loading} color="#7C3AED">
            {loading ? <Spinner size={14} className="border-white" /> : <Sparkles size={16} aria-hidden />}
            {loading ? "Writing…" : "Generate"}
          </FilledBtn>
        </div>
        {error ? <p className="mt-2.5 font-semibold text-[#B91C1C]">{error}</p> : null}
        {drafts.length > 0 ? (
          <>
            <div className="mt-3.5 flex items-center">
              <p className="flex-1 font-extrabold">
                {picked.size} of {drafts.length} selected
              </p>
              <TextBtn onClick={() => setPicked(allPicked ? new Set() : new Set(drafts.map((_, i) => i)))}>{allPicked ? "Clear all" : "Select all"}</TextBtn>
            </div>
            {drafts.map((d, i) => {
              const view = draftView(d);
              const selected = picked.has(i);
              return (
                <label
                  key={i}
                  className="mb-2 flex cursor-pointer items-start gap-4 rounded-xl border px-4 py-2"
                  style={{ backgroundColor: selected ? "#F0FDFA" : "#FAFAF9", borderColor: selected ? TEAL : "#E2E8F0" }}
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={(e) =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(i);
                        else next.delete(i);
                        return next;
                      })
                    }
                    className="mt-1 h-[18px] w-[18px] shrink-0 accent-[#0386FF]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{view.question}</span>
                    <span className="mt-1 block">
                      {view.options.map((o, j) => (
                        <span
                          key={j}
                          className="block text-[12.5px]"
                          style={j === view.correct ? { fontWeight: 800, color: "#166534" } : { fontWeight: 400, color: "#475569" }}
                        >
                          {j === view.correct ? "✓" : "·"} {o}
                        </span>
                      ))}
                    </span>
                  </span>
                </label>
              );
            })}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
