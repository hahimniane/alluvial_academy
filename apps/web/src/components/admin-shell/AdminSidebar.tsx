"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, GripVertical, Pencil, RotateCcw, Search, Star, X } from "lucide-react";
import { ADMIN_MENU, adminSectionOf, menuLabel, type AdminMenuItem } from "@/lib/adminShell";
import {
  SIDEBAR_PREFS_KEY,
  applySidebarPreferences,
  autoCollapseForSection,
  filterSidebar,
  parseSidebarPreferences,
  reorderSections,
  serializeSidebarPreferences,
  type SectionState,
} from "@/lib/parentWeb";
import { adminIcon } from "./adminIcons";

/** SharedPreferences bool `sidebar_collapsed` (dashboard._loadSidebarState). */
const RAIL_KEY = "flutter.sidebar_collapsed";
const SECTION_IDS = ADMIN_MENU.map((section) => section.id);

type ShownItem = AdminMenuItem & { label: string };
type Select = (id: string) => void;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // The layout still works for this visit.
  }
}

/**
 * The admin menu: search, pinned favourites, folding and reordering sections,
 * Reset Layout and the narrow rail. The layout lives in the same browser keys
 * the Flutter app uses, so each admin keeps the one they have.
 */
export function AdminSidebar({ active, french, canCollapse, onSelect }: { active: string; french: boolean; canCollapse: boolean; onSelect: Select }) {
  const [sections, setSections] = useState<SectionState[]>(() => applySidebarPreferences(SECTION_IDS, null));
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(new Set(SECTION_IDS));
  const [loaded, setLoaded] = useState(false);
  const [rail, setRail] = useState(false);
  const [railHover, setRailHover] = useState(false);
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState<number | null>(null);
  const t = (en: string, fr: string) => (french ? fr : en);

  useEffect(() => {
    const prefs = parseSidebarPreferences(read(SIDEBAR_PREFS_KEY));
    const restored = applySidebarPreferences(SECTION_IDS, prefs);
    setOpened(new Set(restored.filter((section) => section.expanded).map((section) => section.id)));
    setSections(restored);
    setFavorites(new Set(prefs?.favoritedItemIds ?? []));
    setRail(read(RAIL_KEY) === "true");
    setLoaded(true);
  }, []);

  // Moving to another screen opens its section and folds those not opened by hand.
  useEffect(() => {
    if (!loaded) return;
    setSections((current) => autoCollapseForSection(current, adminSectionOf(active)?.id ?? null, opened));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const save = (next: SectionState[], pinned: Set<string>) =>
    write(
      SIDEBAR_PREFS_KEY,
      serializeSidebarPreferences({
        sectionOrder: next.map((section) => section.id),
        sectionExpansionState: Object.fromEntries(next.map((section) => [section.id, section.expanded])),
        favoritedItemIds: [...pinned],
      }),
    );

  const toggleSection = (id: string) => {
    const next = sections.map((section) => (section.id === id ? { ...section, expanded: !section.expanded } : section));
    const isOpen = next.find((section) => section.id === id)?.expanded;
    setOpened((current) => {
      const updated = new Set(current);
      if (isOpen) updated.add(id);
      else updated.delete(id);
      return updated;
    });
    setSections(next);
    save(next, favorites);
  };

  const togglePin = (id: string) => {
    const next = new Set(favorites);
    if (!next.delete(id)) next.add(id);
    setFavorites(next);
    save(sections, next);
  };

  const move = (from: number, to: number) => {
    const next = reorderSections(sections, from, to);
    setSections(next);
    save(next, favorites);
  };

  const reset = () => {
    write(SIDEBAR_PREFS_KEY, null);
    setSections(applySidebarPreferences(SECTION_IDS, null));
    setOpened(new Set(SECTION_IDS));
    setFavorites(new Set());
  };

  const toggleRail = () => {
    setRail(!rail);
    setRailHover(false);
    write(RAIL_KEY, rail ? "false" : "true");
  };

  const shown = sections.map((state) => {
    const section = ADMIN_MENU.find((entry) => entry.id === state.id)!;
    return { id: section.id, title: menuLabel(section, french), items: section.items.map((item): ShownItem => ({ ...item, label: menuLabel(item, french) })) };
  });

  if (canCollapse && rail) {
    return (
      <nav
        aria-label={t("Admin menu", "Menu administrateur")}
        onMouseEnter={() => setRailHover(true)}
        onMouseLeave={() => setRailHover(false)}
        className={`flex h-full flex-col border-r border-[#E5E7EB] bg-white transition-[width] duration-200 ${railHover ? "w-[220px]" : "w-[72px]"}`}
      >
        <div className="flex h-16 shrink-0 items-center justify-center border-b border-[#E5E7EB]">
          <button type="button" onClick={toggleRail} aria-label={t("Expand menu", "Agrandir le menu")} title={t("Expand menu", "Agrandir le menu")} className="grid h-9 w-9 place-items-center rounded-lg text-[#6B7280] hover:bg-black/5">
            <ChevronRight size={22} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overflow-x-hidden py-2">
          {shown.map((section, index) => (
            <div key={section.id}>
              {index > 0 ? <div className="mx-auto my-2 h-px w-8 bg-[#E5E7EB]" aria-hidden /> : null}
              {section.items.map((item) => {
                const Icon = adminIcon(item.id);
                const selected = item.id === active;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={selected ? "page" : undefined}
                    className={`mx-2 my-0.5 flex h-10 w-[calc(100%-16px)] items-center gap-3 rounded-[10px] ${railHover ? "px-3" : "justify-center"} ${selected ? "bg-[#EFF6FF]" : "hover:bg-[#F9FAFB]"}`}
                  >
                    <Icon size={20} className="shrink-0" style={{ color: selected ? "#0386FF" : item.color }} />
                    {railHover ? <span className={`truncate text-sm ${selected ? "font-semibold text-[#0386FF]" : "font-medium text-[#374151]"}`}>{item.label}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>
    );
  }

  const searching = search.trim().length > 0;
  const visible = filterSidebar(shown, search);
  const pinned = shown.flatMap((section) => section.items).filter((item) => favorites.has(item.id));
  const expanded = new Map(sections.map((section) => [section.id, section.expanded]));

  return (
    <nav aria-label={t("Admin menu", "Menu administrateur")} className="flex h-full w-[260px] flex-col border-r border-[#E5E7EB] bg-white">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#E5E7EB] px-4">
        <p className="text-xl font-bold tracking-tight text-[#111827]">Menu</p>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setEditing(!editing)}
            aria-pressed={editing}
            aria-label={editing ? t("Finish reordering", "Terminer le classement") : t("Reorder sections", "Réorganiser les sections")}
            title={editing ? t("Finish reordering", "Terminer le classement") : t("Reorder sections", "Réorganiser les sections")}
            className={`grid h-9 w-9 place-items-center rounded-lg hover:bg-black/5 ${editing ? "text-[#0386FF]" : "text-[#6B7280]"}`}
          >
            {editing ? <GripVertical size={22} /> : <Pencil size={18} />}
          </button>
          {canCollapse ? (
            <button type="button" onClick={toggleRail} aria-label={t("Collapse menu", "Réduire le menu")} title={t("Collapse menu", "Réduire le menu")} className="grid h-9 w-9 place-items-center rounded-lg text-[#6B7280] hover:bg-black/5">
              <ChevronLeft size={24} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="relative mx-3 my-2">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]" aria-hidden />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("Search...", "Rechercher...")}
          aria-label={t("Search the menu", "Rechercher dans le menu")}
          className="h-9 w-full rounded-[10px] border border-[#E5E7EB] pl-9 pr-9 text-sm outline-none placeholder:text-[#9CA3AF] focus:border-[#0386FF]"
        />
        {searching ? (
          <button type="button" onClick={() => setSearch("")} aria-label={t("Clear search", "Effacer la recherche")} className="absolute right-1 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-[#6B7280] hover:bg-black/5">
            <X size={18} />
          </button>
        ) : null}
      </div>

      {pinned.length > 0 ? (
        <div className="mx-3 shrink-0 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3">
          <p className="mb-2 flex items-center gap-2 text-xs font-bold text-[#6B7280]">
            <Star size={16} className="fill-[#F59E0B] text-[#F59E0B]" aria-hidden />
            {t("Favorites", "Favoris")}
          </p>
          <div className="max-h-[180px] overflow-y-auto">
            {pinned.map((item) => (
              <Row key={item.id} item={item} selected={item.id === active} pinned french={french} onPin={togglePin} onSelect={onSelect} />
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto py-2">
        {visible.map((section) => {
          const index = sections.findIndex((state) => state.id === section.id);
          const isOpen = searching || expanded.get(section.id) !== false;
          const draggable = editing && !searching;
          return (
            <div
              key={section.id}
              className={`mb-2 ${dragging === index ? "opacity-50" : ""}`}
              draggable={draggable}
              onDragStart={() => setDragging(index)}
              onDragEnd={() => setDragging(null)}
              onDragOver={(event) => {
                if (dragging !== null) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging !== null && dragging !== index) move(dragging, dragging < index ? index + 1 : index);
                setDragging(null);
              }}
            >
              <div className="mx-1 flex items-center rounded-lg hover:bg-[#F9FAFB]">
                <button type="button" onClick={() => toggleSection(section.id)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center gap-2 px-3.5 py-2.5 text-left">
                  {draggable ? <GripVertical size={16} className="cursor-grab text-[#9CA3AF]" aria-hidden /> : null}
                  <span className="flex-1 truncate text-[11px] font-bold uppercase tracking-[0.08em] text-[#9CA3AF]">{section.title}</span>
                  {draggable ? null : <ChevronDown size={18} className={`text-[#9CA3AF] transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />}
                </button>
                {draggable ? (
                  <>
                    <MoveButton label={`${t("Move up", "Monter")}: ${section.title}`} up disabled={index === 0} onClick={() => move(index, index - 1)} />
                    <MoveButton label={`${t("Move down", "Descendre")}: ${section.title}`} disabled={index === sections.length - 1} onClick={() => move(index, index + 2)} />
                  </>
                ) : null}
              </div>
              {isOpen && !draggable
                ? section.items.map((item) => <Row key={item.id} item={item} selected={item.id === active} pinned={favorites.has(item.id)} french={french} onPin={togglePin} onSelect={onSelect} inset />)
                : null}
            </div>
          );
        })}
      </div>

      <div className="shrink-0 border-t border-[#E5E7EB] bg-[#F9FAFB] p-3">
        <button type="button" onClick={reset} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#6B7280] hover:bg-black/5">
          <RotateCcw size={16} aria-hidden />
          {t("Reset Layout", "Réinitialiser la mise en page")}
        </button>
      </div>
    </nav>
  );
}

function MoveButton({ label, up = false, disabled, onClick }: { label: string; up?: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="grid h-8 w-8 place-items-center rounded-md text-[#6B7280] hover:bg-black/5 disabled:opacity-30">
      <ChevronDown size={16} className={up ? "rotate-180" : ""} />
    </button>
  );
}

function Row({ item, selected, pinned, french, inset = false, onPin, onSelect }: { item: ShownItem; selected: boolean; pinned: boolean; french: boolean; inset?: boolean; onPin: Select; onSelect: Select }) {
  const Icon = adminIcon(item.id);
  const pinLabel = pinned ? (french ? "Détacher" : "Unpin") : french ? "Épingler" : "Pin";
  return (
    <div className={`my-0.5 flex items-center rounded-[10px] border pr-1 ${inset ? "mx-2.5" : ""} ${selected ? "border-[#0386FF]/20 bg-[#EFF6FF]" : "border-transparent hover:bg-[#F9FAFB]"}`}>
      <button type="button" onClick={() => onSelect(item.id)} aria-current={selected ? "page" : undefined} className="flex min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left">
        <span className="grid shrink-0 place-items-center rounded-lg p-1.5" style={{ backgroundColor: `${selected ? "#0386FF" : item.color}1A` }}>
          <Icon size={18} style={{ color: selected ? "#0386FF" : item.color }} aria-hidden />
        </span>
        <span className={`min-w-0 flex-1 truncate text-sm ${selected ? "font-semibold text-[#0386FF]" : "font-medium text-[#374151]"}`}>{item.label}</span>
      </button>
      <button type="button" onClick={() => onPin(item.id)} title={pinLabel} aria-label={`${pinLabel}: ${item.label}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-black/5">
        <Star size={16} className={pinned ? "fill-[#F59E0B] text-[#F59E0B]" : "text-[#9CA3AF]"} />
      </button>
    </div>
  );
}
