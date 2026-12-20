"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  PANE_NAME,
  adminItem,
  frameSrc,
  isFlutterScreen,
  menuLabel,
  opensFresh,
  paneMessage,
  parsePageRequest,
  parsePaneEvent,
  type PaneCommand,
} from "@/lib/adminShell";

type PageFrame = { id: string; src: string };
/** A menu item that was opened: its page, and a page opened on top of it. */
type Opened = { screen: string; base: PageFrame | null; overlay: PageFrame | null };

/** Something shown by the Flutter app on top of `screen` (a profile, one teacher's audit). */
type FlutterGuest = { screen: string; token: string };

export type AdminPanesHandle = {
  openProfile: () => void;
  openSettings: () => void;
  /** The menu item was chosen, even when it is already the current one. */
  visit: (screen: string) => void;
};

let counter = 0;
const nextId = (name: string) => `admin-${name}-${Date.now()}-${(counter += 1)}`;

function pageFrame(path: string, query: Record<string, string> = {}): PageFrame {
  const id = nextId(path.split("/").filter(Boolean).pop() ?? "page");
  return { id, src: frameSrc(path, id, query) };
}

function openItem(screen: string): Opened {
  const item = adminItem(screen);
  return { screen, base: item && "page" in item.source ? pageFrame(item.source.page) : null, overlay: null };
}

/**
 * The content area. Each menu item loads when first chosen and then stays, so
 * filters and half-written forms are still there on return. Ported screens are
 * pages of this site in their own frames; the remaining Flutter screens share
 * one frame holding the Flutter app, started the first time one is needed.
 */
export const AdminPanes = forwardRef<
  AdminPanesHandle,
  { active: string; french: boolean; onGo: (screen: string) => void; onToast: (text: string) => void; onAccountScreenClosed: () => void }
>(function AdminPanes({ active, french, onGo, onToast, onAccountScreenClosed }, ref) {
  const [opened, setOpened] = useState<Opened[]>(() => [openItem(active)]);
  const [guest, setGuest] = useState<FlutterGuest | null>(null);
  const [paneStarted, setPaneStarted] = useState(false);
  const [paneReady, setPaneReady] = useState(false);
  const paneRef = useRef<HTMLIFrameElement | null>(null);
  const lastCommand = useRef<PaneCommand | null>(null);
  const ready = useRef(false);

  const tellPane = useCallback((command: PaneCommand) => {
    setPaneStarted(true);
    // Kept so the frame can be told again once it has started, or restarted.
    lastCommand.current = command;
    if (ready.current) paneRef.current?.contentWindow?.postMessage(paneMessage(command), window.location.origin);
  }, []);

  const askFlutter = useCallback(
    (screen: string, command: { type: "openProfile" | "openSettings" } | { type: "openTeacherAudit"; teacherId: string; yearMonth: string }) => {
      const token = nextId("flutter");
      setGuest({ screen, token });
      tellPane({ ...command, token });
    },
    [tellPane],
  );

  const visit = useCallback(
    (screen: string) => {
      const item = adminItem(screen);
      if (!item) return;
      setGuest((now) => (now && (now.screen === screen || isFlutterScreen(item)) ? null : now));
      setOpened((list) => {
        const known = list.some((entry) => entry.screen === screen);
        if (known && !opensFresh(screen)) return list;
        return [...list.filter((entry) => entry.screen !== screen), openItem(screen)];
      });
      if (isFlutterScreen(item)) tellPane({ type: "show", screenIndex: item.index });
    },
    [tellPane],
  );

  useImperativeHandle(
    ref,
    () => ({
      visit,
      openProfile: () => askFlutter(active, { type: "openProfile" }),
      openSettings: () => askFlutter(active, { type: "openSettings" }),
    }),
    [active, askFlutter, visit],
  );

  // The first screen of the visit.
  useEffect(() => {
    const item = adminItem(active);
    if (item && isFlutterScreen(item)) tellPane({ type: "show", screenIndex: item.index });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (paneRef.current && event.source === paneRef.current.contentWindow) {
        const paneEvent = parsePaneEvent(event.data);
        if (paneEvent?.type === "ready") {
          ready.current = true;
          setPaneReady(true);
          if (lastCommand.current) tellPane(lastCommand.current);
        } else if (paneEvent?.type === "closed" && guest?.token === paneEvent.token) {
          setGuest(null);
          onAccountScreenClosed();
          // The Flutter screen under it, if that is where this was opened.
          const item = adminItem(guest.screen);
          if (item && isFlutterScreen(item)) tellPane({ type: "show", screenIndex: item.index });
        }
        return;
      }
      const message = parsePageRequest(event.data);
      const owner = message && opened.find((entry) => entry.base?.id === message.frame || entry.overlay?.id === message.frame);
      if (!message || !owner) return;
      const { request } = message;
      const setOverlay = (overlay: PageFrame | null) => setOpened((list) => list.map((entry) => (entry.screen === owner.screen ? { ...entry, overlay } : entry)));
      if (request.kind === "go") onGo(request.screen);
      else if (request.kind === "teacherAudit") askFlutter(owner.screen, { type: "openTeacherAudit", teacherId: request.teacherId, yearMonth: request.yearMonth });
      else if (request.kind === "overlay") setOverlay(pageFrame(request.path, request.query));
      else {
        setOverlay(null);
        if (request.toast) onToast(request.toast);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [askFlutter, guest, onAccountScreenClosed, onGo, onToast, opened, tellPane]);

  const current = adminItem(active);
  const guestHere = guest?.screen === active;
  const showPane = guestHere || (!!current && isFlutterScreen(current));

  return (
    <div className="relative min-h-0 flex-1">
      {opened.flatMap((entry) =>
        [entry.base, entry.overlay].map((frame, layer) => {
          if (!frame) return null;
          const item = adminItem(entry.screen)!;
          const covered = layer === 0 && entry.overlay !== null;
          return <Frame key={frame.id} src={frame.src} title={menuLabel(item, french)} shown={entry.screen === active && !showPane && !covered} french={french} />;
        }),
      )}
      {paneStarted ? (
        <div className={`absolute inset-0 ${showPane ? "" : "invisible"}`}>
          <iframe ref={paneRef} name={PANE_NAME} src="/app/" title={current ? menuLabel(current, french) : "Alluwal"} allow="camera; microphone; display-capture; fullscreen; clipboard-write; geolocation" className="h-full w-full border-0" />
          {paneReady ? null : <Loading french={french} onReload={() => paneRef.current?.contentWindow?.location.reload()} />}
        </div>
      ) : null}
    </div>
  );
});

function Frame({ src, title, shown, french }: { src: string; title: string; shown: boolean; french: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const frame = useRef<HTMLIFrameElement | null>(null);
  return (
    <div className={`absolute inset-0 ${shown ? "" : "invisible"}`}>
      <iframe ref={frame} src={src} title={title} onLoad={() => setLoaded(true)} allow="camera; microphone; fullscreen; clipboard-write" className="h-full w-full border-0" />
      {loaded ? null : <Loading french={french} onReload={() => frame.current?.contentWindow?.location.reload()} />}
    </div>
  );
}

/** A spinner; after 30 seconds, a way to try again. */
function Loading({ french, onReload }: { french: boolean; onReload: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (slow) return;
    const timer = window.setTimeout(() => setSlow(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [slow]);
  return (
    <div className="absolute inset-0 grid place-items-center bg-[#F8FAFC]" role="status">
      <div className="grid justify-items-center gap-3">
        <Loader2 className="animate-spin text-[#0386FF]" size={30} aria-label={french ? "Chargement" : "Loading"} />
        {slow ? (
          <>
            <p className="text-sm text-[#6B7280]">{french ? "Cela prend plus de temps que prévu." : "This is taking longer than usual."}</p>
            <button
              type="button"
              onClick={() => {
                setSlow(false);
                onReload();
              }}
              className="rounded-lg bg-[#0386FF] px-4 py-2 text-sm font-semibold text-white"
            >
              {french ? "Réessayer" : "Try again"}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
