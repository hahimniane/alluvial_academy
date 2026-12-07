"use client";

import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import { CheckCircle2, Circle, ImageIcon, ImageOff, X } from "lucide-react";
import { useRef, useState } from "react";
import { functions, storage } from "@/lib/firebase";
import {
  BAYANAH_CALLABLES,
  BAYANAH_IMAGE_MAX_BYTES,
  bayanahImageContentType,
  bayanahImagePath,
  bayanahImageTooBigMessage,
  callableMessage,
  choiceSlots,
  dartRound,
  initialSeconds,
  questionDraftError,
  saveQuestionPayload,
  type BayanahQuestion,
} from "@/lib/adminBayanah";
import { TEAL } from "./BayanahAdmin";
import { FilledBtn, Modal, Spinner, TextBtn } from "./ui";

const OUTLINED = "w-full rounded border border-[#79747E] bg-white px-3 text-base outline-none focus:border-2 focus:border-[#0386FF]";

function Floating({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="relative block">
      <span className="absolute -top-2 left-2.5 z-10 bg-white px-1 text-xs text-[#49454F]">{label}</span>
      {children}
    </label>
  );
}

/** Add / edit one question (_QuestionDialog). */
export function BayanahQuestionDialog({
  eventId,
  existing,
  defaultDurationMs,
  onDurationChosen,
  onClose,
}: {
  eventId: string;
  existing: BayanahQuestion | null;
  defaultDurationMs: number;
  onDurationChosen: (ms: number) => void;
  onClose: (saved: boolean) => void;
}) {
  const [question, setQuestion] = useState(existing?.question ?? "");
  const [choices, setChoices] = useState<string[]>(() => choiceSlots(existing));
  const [correct, setCorrect] = useState(existing?.correctIndex ?? 0);
  const [seconds, setSeconds] = useState(() => initialSeconds(existing, defaultDurationMs));
  const [explanation, setExplanation] = useState(existing?.explanation ?? "");
  const [imageUrl, setImageUrl] = useState<string | null>(existing?.imageUrl ?? null);
  const [imageBroken, setImageBroken] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const pickImage = () => {
    setError("");
    fileInput.current?.click();
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > BAYANAH_IMAGE_MAX_BYTES) {
      setError(bayanahImageTooBigMessage(file.size));
      return;
    }
    setUploading(true);
    try {
      const target = ref(storage, bayanahImagePath(file.name, Date.now()));
      await uploadBytes(target, file, { contentType: bayanahImageContentType(file.name) });
      const url = await getDownloadURL(target);
      setImageBroken(false);
      setImageUrl(url);
    } catch (e) {
      setError(`Upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    const problem = questionDraftError(question, choices, correct);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onDurationChosen(Math.round(seconds * 1000));
      await httpsCallable(functions, BAYANAH_CALLABLES.saveQuestion)(
        saveQuestionPayload({ eventId, questionId: existing?.id ?? null, question, choices, correctIndex: correct, seconds, explanation, imageUrl }),
      );
      onClose(true);
    } catch (e) {
      setError(callableMessage(e, "Could not save the question."));
      setSaving(false);
    }
  };

  return (
    <Modal
      onDismiss={() => onClose(false)}
      title={existing === null ? "New question" : "Edit question"}
      radius="rounded-[18px]"
      width="max-w-[568px]"
      actions={
        <>
          <TextBtn onClick={() => onClose(false)} disabled={saving}>
            Cancel
          </TextBtn>
          <FilledBtn onClick={() => void save()} disabled={saving} color={TEAL}>
            {saving ? <Spinner className="border-white" /> : "Save"}
          </FilledBtn>
        </>
      }
    >
      <div className="pt-2">
        <Floating label="Question">
          <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} className={`${OUTLINED} resize-none py-3`} />
        </Floating>
        <p className="mt-3 text-xs text-[#64748B]">Answer choices — tap the circle to mark the correct one</p>
        <div className="mt-1.5">
          {choices.map((choice, i) => (
            <div key={i} className="mb-2 flex items-center">
              <button
                type="button"
                onClick={() => setCorrect(i)}
                aria-label={`Mark choice ${i + 1} correct`}
                aria-pressed={correct === i}
                className="grid h-12 w-12 shrink-0 place-items-center rounded-full hover:bg-black/5"
              >
                {correct === i ? <CheckCircle2 size={24} className="fill-[#16A34A] text-white" /> : <Circle size={24} className="text-[#CBD5E1]" />}
              </button>
              <div className="min-w-0 flex-1">
                <Floating label={i < 2 ? `Choice ${i + 1}` : `Choice ${i + 1} (optional)`}>
                  <input
                    value={choice}
                    onChange={(e) => setChoices((prev) => prev.map((c, j) => (j === i ? e.target.value : c)))}
                    className={`${OUTLINED} h-12`}
                  />
                </Floating>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-1">
          {imageUrl !== null ? (
            <div className="flex items-center">
              {imageBroken ? (
                <span className="grid h-16 w-24 shrink-0 place-items-center rounded-[10px] bg-[#F1F5F9]">
                  <ImageOff size={18} aria-hidden />
                </span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" className="h-16 w-24 shrink-0 rounded-[10px] object-cover" onError={() => setImageBroken(true)} />
              )}
              <span className="ml-2.5 min-w-0 flex-1 text-xs text-[#64748B]">Picture added — students see it with the question.</span>
              <TextBtn onClick={() => setImageUrl(null)} disabled={uploading} color="#DC2626">
                <X size={16} aria-hidden />
                Remove
              </TextBtn>
            </div>
          ) : (
            <button
              type="button"
              onClick={pickImage}
              disabled={uploading}
              className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#79747E] px-6 text-sm font-medium text-[#0386FF] disabled:border-[#1D1B20]/10 disabled:text-[#1D1B20]/40"
            >
              {uploading ? <Spinner size={14} /> : <ImageIcon size={18} aria-hidden />}
              {uploading ? "Uploading…" : "Add a picture (optional)"}
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              void upload(file);
            }}
          />
        </div>
        <div className="mt-2 flex items-center gap-3">
          <span>Time to answer</span>
          <input
            type="range"
            min={5}
            max={60}
            step={5}
            value={seconds}
            onChange={(e) => setSeconds(Number(e.target.value))}
            aria-label="Time to answer"
            aria-valuetext={`${dartRound(seconds)}s`}
            className="min-w-0 flex-1 accent-[#0386FF]"
          />
          <span className="font-extrabold">{dartRound(seconds)}s</span>
        </div>
        <div className="mt-2">
          <Floating label="Explanation shown after the reveal (optional)">
            <input value={explanation} onChange={(e) => setExplanation(e.target.value)} className={`${OUTLINED} h-12`} />
          </Floating>
        </div>
        {error ? <p className="mt-2.5 font-semibold text-[#B91C1C]">{error}</p> : null}
      </div>
    </Modal>
  );
}
