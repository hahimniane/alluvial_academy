/**
 * A small flowing-text PDF writer: A4 pages, Helvetica / Helvetica-Bold
 * (WinAnsi), boxes, wrapped text that continues onto the next page, internal
 * links and bookmarks. No dependency, like invoicePdf.ts; used where a report
 * runs over many pages (Admin → All Submissions export).
 */

export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;

// Helvetica and Helvetica-Bold advance widths (1/1000 em) for ASCII 32–126, from the standard AFM files.
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889,
  611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

const WIN_ANSI_EXTRA: Record<string, number> = { "€": 0x80, "…": 0x85, "•": 0x95, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97 };

/**
 * Text the built-in fonts can draw. Latin-1 and the common WinAnsi
 * punctuation are kept; accented letters outside Latin-1 lose the accent
 * (ő → o); anything else (other scripts, emoji) becomes "?".
 */
export function pdfSafeText(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\t" || ch === "\n" || ch === "\r" || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || ch in WIN_ANSI_EXTRA) {
      out += ch;
      continue;
    }
    if (code >= 0x300 && code <= 0x36f) continue;
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    out += base && [...base].every((c) => (c.codePointAt(0) ?? 0) <= 0xff) ? base : "?";
  }
  return out;
}

function charWidth(ch: string, bold: boolean): number {
  const code = ch.charCodeAt(0);
  const table = bold ? BOLD : REGULAR;
  if (code >= 32 && code <= 126) return table[code - 32];
  if (code >= 0xc0 && code <= 0xff) {
    const base = ch.normalize("NFD")[0];
    const b = base.charCodeAt(0);
    if (b >= 32 && b <= 126) return table[b - 32];
  }
  return 556;
}

export function textWidth(value: string, size: number, bold = false): number {
  let total = 0;
  for (const ch of value) total += charWidth(ch, bold);
  return (total * size) / 1000;
}

/** Words kept whole where they fit; a word longer than the line is cut. Whitespace collapses. */
export function wrapToWidth(value: string, size: number, maxWidth: number, bold = false): string[] {
  const words = pdfSafeText(value).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  const push = (word: string) => {
    const next = current ? `${current} ${word}` : word;
    if (textWidth(next, size, bold) <= maxWidth || !current) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  };
  for (const word of words) {
    if (textWidth(word, size, bold) <= maxWidth) {
      push(word);
      continue;
    }
    let chunk = "";
    for (const ch of word) {
      if (textWidth(chunk + ch, size, bold) > maxWidth && chunk) {
        push(chunk);
        chunk = "";
      }
      chunk += ch;
    }
    if (chunk) push(chunk);
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function rgb(hex: string) {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => (Number.parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
}

function escapePdf(value: string) {
  let out = "";
  for (const ch of pdfSafeText(value)) {
    if (ch === "\\" || ch === "(" || ch === ")") out += `\\${ch}`;
    else if (ch in WIN_ANSI_EXTRA) out += String.fromCharCode(WIN_ANSI_EXTRA[ch]);
    else if (ch === "\n" || ch === "\r" || ch === "\t") out += " ";
    else out += ch;
  }
  return out;
}

type Link = { rect: [number, number, number, number]; target: string };
type Page = { ops: string[]; links: Link[] };
export type TextStyle = { size?: number; bold?: boolean; color?: string; underline?: boolean };

/**
 * Pages are drawn top-down with a cursor `y` (distance from the top edge).
 * Coordinates passed to the drawing calls are top-based too; they are turned
 * into PDF's bottom-based space when written.
 */
export class FlowPdf {
  readonly margin: number;
  readonly width = A4_WIDTH;
  readonly height = A4_HEIGHT;
  pages: Page[] = [];
  y = 0;
  private anchors = new Map<string, { page: number; y: number }>();
  private outlines: Array<{ title: string; anchor: string }> = [];
  private footers = new Map<number, string>();

  constructor(margin = 32) {
    this.margin = margin;
  }

  get inner() {
    return this.width - this.margin * 2;
  }

  get bottom() {
    return this.height - this.margin - 18;
  }

  get pageIndex() {
    return this.pages.length - 1;
  }

  newPage(footer?: string) {
    this.pages.push({ ops: [], links: [] });
    this.y = this.margin;
    if (footer) this.footers.set(this.pageIndex, footer);
  }

  /** Room left on the current page. */
  get room() {
    return this.bottom - this.y;
  }

  /** Starts a new page (keeping the footer text) when `height` does not fit. */
  ensure(height: number) {
    if (this.pages.length === 0) this.newPage();
    else if (height > this.room) this.newPage(this.footers.get(this.pageIndex));
  }

  private page() {
    if (this.pages.length === 0) this.newPage();
    return this.pages[this.pageIndex];
  }

  fillRect(x: number, top: number, w: number, h: number, fill: string, stroke?: string) {
    const y = this.height - top - h;
    this.page().ops.push(`${rgb(fill)} rg ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
    if (stroke) this.page().ops.push(`0.8 w ${rgb(stroke)} RG ${num(x)} ${num(y)} ${num(w)} ${num(h)} re S`);
  }

  /** One line of text whose top is at `top`. */
  text(x: number, top: number, value: string, style: TextStyle = {}) {
    const size = style.size ?? 10;
    const baseline = this.height - top - size * 0.8;
    const color = style.color ?? "#111827";
    this.page().ops.push(`${rgb(color)} rg BT /${style.bold ? "F2" : "F1"} ${size} Tf ${num(x)} ${num(baseline)} Td (${escapePdf(value)}) Tj ET`);
    if (style.underline) {
      const w = textWidth(value, size, style.bold);
      this.page().ops.push(`0.6 w ${rgb(color)} RG ${num(x)} ${num(baseline - 1.5)} m ${num(x + w)} ${num(baseline - 1.5)} l S`);
    }
  }

  textRight(right: number, top: number, value: string, style: TextStyle = {}) {
    this.text(right - textWidth(pdfSafeText(value), style.size ?? 10, style.bold), top, value, style);
  }

  /** Marks where `name` points (current page, current y). */
  anchor(name: string) {
    this.page();
    this.anchors.set(name, { page: this.pageIndex, y: this.y });
  }

  bookmark(title: string, anchor: string) {
    this.outlines.push({ title, anchor });
  }

  link(x: number, top: number, w: number, h: number, target: string) {
    const y = this.height - top - h;
    this.page().links.push({ rect: [x, y, x + w, y + h], target });
  }

  /**
   * Lines of text in a box that may run over several pages; each page's part
   * gets its own box. `lines` are [text, style] pairs already wrapped.
   */
  boxedLines(lines: Array<[string, TextStyle]>, opts: { x: number; w: number; pad: number; fill: string; stroke?: string; gap?: number }) {
    const heights = lines.map(([, style]) => (style.size ?? 10) * 1.3);
    let i = 0;
    while (i < lines.length) {
      const needFirst = opts.pad * 2 + heights[i];
      this.ensure(needFirst);
      let used = opts.pad * 2;
      let end = i;
      while (end < lines.length && used + heights[end] <= this.room) {
        used += heights[end];
        end += 1;
      }
      if (end === i) end = i + 1;
      const top = this.y;
      this.fillRect(opts.x, top, opts.w, used, opts.fill, opts.stroke);
      let cursor = top + opts.pad;
      for (let k = i; k < end; k += 1) {
        this.text(opts.x + opts.pad, cursor, lines[k][0], lines[k][1]);
        cursor += heights[k];
      }
      this.y = top + used;
      i = end;
      if (i < lines.length) this.newPage(this.footers.get(this.pageIndex));
    }
    this.y += opts.gap ?? 0;
  }

  /** Total height of a box holding `lines`, for keep-together checks. */
  static boxHeight(lines: Array<[string, TextStyle]>, pad: number) {
    return pad * 2 + lines.reduce((sum, [, style]) => sum + (style.size ?? 10) * 1.3, 0);
  }

  /** Each page's operators, footer included (for tests). */
  pageContents(): string[] {
    return this.pages.map((page, index) => {
      const footer = this.footers.get(index);
      const ops = [...page.ops];
      if (footer) {
        const label = `${footer} - ${index + 1}`;
        const size = 9;
        const x = this.width - this.margin - textWidth(pdfSafeText(label), size);
        ops.push(`${rgb("#111827")} rg BT /F1 ${size} Tf ${num(x)} ${num(this.margin - 6)} Td (${escapePdf(label)}) Tj ET`);
      }
      return ops.join("\n");
    });
  }

  /** The whole file (Latin-1, one byte per character). */
  bytes(): Uint8Array {
    if (this.pages.length === 0) this.newPage();
    const contents = this.pageContents();
    const objects: string[] = [];
    const add = (body: string) => {
      objects.push(body);
      return objects.length;
    };
    const catalogId = add("");
    const pagesId = add("");
    const fontRegular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const fontBold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    // Page object ids are needed by links, so reserve them first.
    const pageIds = this.pages.map(() => add(""));
    const dest = (target: string) => {
      const anchor = this.anchors.get(target);
      if (!anchor) return null;
      return `[${pageIds[anchor.page]} 0 R /XYZ 0 ${num(this.height - anchor.y + 4)} null]`;
    };
    this.pages.forEach((page, index) => {
      const contentId = add(`<< /Length ${contents[index].length} >>\nstream\n${contents[index]}\nendstream`);
      const annots = page.links
        .map((link) => {
          const d = dest(link.target);
          return d ? add(`<< /Type /Annot /Subtype /Link /Rect [${link.rect.map(num).join(" ")}] /Border [0 0 0] /Dest ${d} >>`) : 0;
        })
        .filter(Boolean);
      objects[pageIds[index] - 1] =
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.width} ${this.height}] ` +
        `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R` +
        (annots.length ? ` /Annots [${annots.map((id) => `${id} 0 R`).join(" ")}]` : "") +
        " >>";
    });
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

    const marks = this.outlines.map((mark) => ({ ...mark, d: dest(mark.anchor) })).filter((mark) => mark.d);
    let outlinesRef = "";
    if (marks.length) {
      const rootId = add("");
      const ids = marks.map(() => add(""));
      marks.forEach((mark, i) => {
        objects[ids[i] - 1] =
          `<< /Title (${escapePdf(mark.title)}) /Parent ${rootId} 0 R /Dest ${mark.d}` +
          (i > 0 ? ` /Prev ${ids[i - 1]} 0 R` : "") +
          (i < ids.length - 1 ? ` /Next ${ids[i + 1]} 0 R` : "") +
          " >>";
      });
      objects[rootId - 1] = `<< /Type /Outlines /First ${ids[0]} 0 R /Last ${ids[ids.length - 1]} 0 R /Count ${ids.length} >>`;
      outlinesRef = ` /Outlines ${rootId} 0 R`;
    }
    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R${outlinesRef} >>`;

    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((object, index) => {
      offsets.push(pdf.length);
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const out = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i += 1) out[i] = pdf.charCodeAt(i) & 0xff;
    return out;
  }
}
