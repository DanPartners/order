import type { BillModel } from "./bill";

/**
 * The bill as a picture (DAN-66), drawn on the phone itself: nothing is sent
 * anywhere to make it, and the phone's own fonts draw Chinese names. Laid out
 * like the slip on the page (DAN-191), at three times the size so it stays sharp when
 * it is zoomed or forwarded. The slip is paper out of a printer: its colours
 * do not follow the shop's theme.
 */
const WIDTH = 360;
const PAD = 24;
const SCALE = 3;
const PAPER = "#fffef8";
const INK = "#1a1612";
const SOFT = "#6b665d";
const RULE = "#d3cfc4";

type Op =
  | { kind: "text"; text: string; x: number; y: number; font: string; color: string; align: CanvasTextAlign }
  | { kind: "rule"; y: number };

/** Breaks text to fit a width: at spaces where there are any, anywhere for Chinese or one long word. */
export function wrap(measure: (text: string) => number, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  // Words keep their space; a Chinese character is a word of its own.
  const parts = text.match(/[　-鿿豈-﫿＀-￯]|[^\s　-鿿豈-﫿＀-￯]+\s*|\s+/g) ?? [];
  for (const part of parts) {
    if (measure((line + part).trimEnd()) <= max) {
      line += part;
      continue;
    }
    if (line.trim()) lines.push(line.trimEnd());
    line = part.trimStart();
    // One word wider than the line: cut it where it has to be.
    while (measure(line) > max && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && measure(line.slice(0, cut)) > max) cut -= 1;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines.length ? lines : [""];
}

/** Draws the bill. `family`: the page's own typeface, so the picture matches the page. */
export function drawBill(model: BillModel, family: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  const font = (size: number, weight = 400) => `${weight} ${size}px ${family}`;
  const inner = WIDTH - PAD * 2;
  const ops: Op[] = [];
  let y = PAD;

  const lines = (text: string, size: number, color: string, options: { weight?: number; gap?: number; width?: number } = {}) => {
    ctx.font = font(size, options.weight);
    for (const line of wrap((value) => ctx.measureText(value).width, text, options.width ?? inner)) {
      y += size * 1.35;
      ops.push({ kind: "text", text: line, x: PAD, y: y - size * 0.3, font: font(size, options.weight), color, align: "left" });
    }
    y += options.gap ?? 0;
  };
  const rule = () => {
    y += 12;
    ops.push({ kind: "rule", y });
    y += 12;
  };
  /** A label on the left, wrapped, with an amount held on the right of its first line. */
  const pair = (label: string, amount: string, size: number, options: { weight?: number; amountSize?: number; color?: string } = {}) => {
    const amountSize = options.amountSize ?? size;
    ctx.font = font(amountSize, 600);
    const amountWidth = ctx.measureText(amount).width;
    const top = y;
    lines(label, size, options.color ?? INK, { weight: options.weight, width: inner - amountWidth - 12 });
    ops.push({ kind: "text", text: amount, x: WIDTH - PAD, y: top + Math.max(size, amountSize) * 1.35 - Math.max(size, amountSize) * 0.3, font: font(amountSize, 600), color: INK, align: "right" });
    y = Math.max(y, top + amountSize * 1.35);
  };

  lines(model.title, 21, INK, { weight: 600, gap: 2 });
  lines(model.shopName, 14, SOFT);
  for (const line of model.shopLines) lines(line, 14, SOFT);
  rule();
  lines(model.order, 18, INK, { weight: 600 });
  lines(model.when, 14, SOFT);
  lines(model.how, 14, SOFT);
  if (model.cancelled) lines(model.cancelled, 14, INK, { weight: 600 });
  y += 10;
  model.rows.forEach((row, at) => {
    if (at > 0) y += 8;
    pair(row.label, row.amount, 15);
    for (const note of row.notes) lines(note, 13, SOFT, { width: inner - 70 });
    if (row.allergens) lines(row.allergens.words, 13, row.allergens.ask ? INK : SOFT, { weight: row.allergens.ask ? 600 : undefined, width: inner - 70 });
  });
  rule();
  pair(model.totalLabel, model.total, 15, { amountSize: 32, color: SOFT });
  if (model.advice) {
    y += 8;
    lines(model.advice, 13, INK);
  }
  for (const said of [model.notProof, model.paidBy, model.noCancelling]) {
    if (!said) continue;
    y += 4;
    lines(said, 13, SOFT);
  }
  if (model.payment) {
    rule();
    lines(model.payment.title, 18, INK, { weight: 600, gap: 2 });
    lines(model.payment.method, 15, INK);
    pair(model.payment.amountLabel, model.payment.amount, 13, { amountSize: 18, color: SOFT });
    if (model.payment.refunded) lines(model.payment.refunded, 14, INK, { weight: 600 });
  }
  if (model.seller) {
    rule();
    lines(model.seller, 13, SOFT);
  }
  y += PAD;

  canvas.width = WIDTH * SCALE;
  canvas.height = Math.ceil(y) * SCALE;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, y);
  ctx.textBaseline = "alphabetic";
  for (const op of ops) {
    if (op.kind === "rule") {
      // The bill's dashes, as on the page.
      ctx.strokeStyle = RULE;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(PAD, op.y);
      ctx.lineTo(WIDTH - PAD, op.y);
      ctx.stroke();
      continue;
    }
    ctx.font = op.font;
    ctx.fillStyle = op.color;
    ctx.textAlign = op.align;
    ctx.fillText(op.text, op.x, op.y);
  }
  return canvas;
}

/**
 * Saves the bill as a PNG. On a phone it goes through the phone's own share
 * sheet where there is one (that is where "Save image" lives on an iPhone);
 * anywhere else it is downloaded. Closing the share sheet is not a failure.
 */
export async function saveBillImage(model: BillModel, fileName: string): Promise<void> {
  const canvas = drawBill(model, getComputedStyle(document.body).fontFamily || "sans-serif");
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("no image");
  const file = new File([blob], fileName, { type: "image/png" });
  const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  if (touch && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      // The share sheet would not take it: download it instead.
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
