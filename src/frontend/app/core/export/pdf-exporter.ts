import { countQuestions } from '@shared/model/form-tree';
import type { NamedFormDefinition } from '@shared/model/form.model';
import type { Submission } from '@shared/model/submission.model';
import { jsPDF } from 'jspdf';
import { buildColumnBlocks, formatValueForExport } from './columns';
import type { ExportContext } from './context';
import { buildReceipt, type ReceiptBlock } from './receipt';

const PAGE_W = 595; // A4 portrait, pt
const PAGE_H = 842;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

/**
 * Render a compact PDF summary: a form overview, per-field fill-rate table,
 * and a flat list of all submissions.
 */
export async function submissionsToPdf(
  form: NamedFormDefinition,
  submissions: Submission[],
  ctx: ExportContext,
): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const columnBlocks = buildColumnBlocks(form, ctx);
  let y = MARGIN;

  const ensureSpace = (needed = 60): void => {
    if (y + needed > PAGE_H - MARGIN) {
      doc.addPage();
      y = MARGIN;
    }
  };

  // --- header ---
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(30, 30, 30);
  doc.text(form.name, MARGIN, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(110, 110, 110);
  const meta = [
    `v${form.version}`,
    ctx.t('pdf.pages', { n: form.pages.length }),
    ctx.t('pdf.questions', { n: countQuestions(form) }),
    ctx.t('results.submissions', { n: submissions.length }),
    new Date().toLocaleDateString(ctx.t('common.locale')),
  ].join(' · ');
  doc.text(meta, MARGIN, y);
  y += 22;
  if (form.description) {
    doc.text(wrap(doc, form.description, CONTENT_W), MARGIN, y);
    y += 14;
  }

  // --- summary table ---
  doc.setFontSize(13);
  doc.setTextColor(30, 30, 30);
  doc.text(drawWord(doc, ctx.t('pdf.summary')), MARGIN, y + 12);
  y += 20;

  const answeredOf = (fieldId: string): number =>
    submissions.filter(
      (s) => formatValueForExport(s.values[fieldId], form.elements[fieldId], ctx).text !== '',
    ).length;

  const colW = Math.min(220, CONTENT_W * 0.6);
  const rateW = 70;
  const ansW = CONTENT_W - colW - rateW - 2 * 12;

  const rowH = 18;
  doc.setFillColor(241, 243, 245);
  doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(40, 40, 40);
  doc.text(drawWord(doc, ctx.t('pdf.field')), MARGIN + 12, y + 12);
  doc.text(ctx.t('pdf.answered'), MARGIN + 12 + colW, y + 12);
  doc.text(ctx.t('pdf.rate'), MARGIN + 12 + colW + ansW, y + 12);
  y += rowH;

  let fieldIndex = 0;
  for (const block of columnBlocks) {
    ensureSpace(rowH * 2);
    if (block.kind === 'page') {
      doc.setFillColor(241, 243, 245);
      doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(40, 40, 40);
      doc.text(wrap(doc, block.label, CONTENT_W - 24), MARGIN + 12, y + 12);
      y += rowH;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      continue;
    }
    if (block.kind === 'group') {
      doc.setFillColor(228, 234, 242);
      doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(20, 90, 180);
      doc.text(wrap(doc, block.label, colW - 24), MARGIN + 12, y + 12);
      y += rowH;
      doc.setFont('helvetica', 'normal');
      continue;
    }
    const col = block.column;
    if (fieldIndex % 2 === 1) doc.setFillColor(248, 249, 250);
    else doc.setFillColor(255, 255, 255);
    fieldIndex += 1;
    doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
    doc.setTextColor(60, 60, 60);
    doc.text(wrap(doc, col.label, colW - 24), MARGIN + 12, y + 12);
    const answered = answeredOf(col.fieldId);
    doc.text(String(answered), MARGIN + 12 + colW, y + 12);
    const pct = submissions.length ? Math.round((answered / submissions.length) * 100) : 0;
    doc.text(`${pct}%`, MARGIN + 12 + colW + ansW, y + 12);
    y += rowH;
  }

  // --- responses ---
  const perPage = Math.max(1, Math.floor((PAGE_H - MARGIN * 2 - 60) / 40));
  for (let s = 0; s < submissions.length; s++) {
    const sub = submissions[s];
    ensureSpace(90);
    if (s > 0 && s % perPage === 0) {
      ensureSpace(120);
    }
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(20, 90, 180);
    const submittedAt = new Date(sub.submittedAt).toLocaleString(ctx.t('common.locale'));
    doc.text(`#${s + 1} — ${submittedAt}`, MARGIN, y);
    y += 18;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if (sub.durationMs) {
      doc.setTextColor(110, 110, 110);
      doc.text(
        ctx.t('pdf.duration', { duration: formatDuration(sub.durationMs, ctx) }),
        MARGIN,
        y - 4,
      );
      y += 14;
    }
    const state: { value: number } = { value: y };
    renderBlocks(doc, buildReceipt(form, sub, ctx), state, {
      fontSize: 9,
      groupSize: 10,
      labelWrap: 150,
      valueX: MARGIN + 162,
      gapAfter: 2,
    });
    y = state.value;
  }

  const buffer = doc.output('arraybuffer');
  return new Blob([buffer], { type: 'application/pdf' });
}

/**
 * Render a single-submission receipt: form header, submitted-at, and one
 * "question → answer" line per answered field, grouped under their group
 * headings when present. Used on the runner's thank-you screen.
 */
export async function submissionToPdf(
  form: NamedFormDefinition,
  submission: Submission,
  ctx: ExportContext,
  options: { watermark?: string } = {},
): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = MARGIN;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(30, 30, 30);
  doc.text(form.name, MARGIN, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(110, 110, 110);
  const submitted = ctx.t('pdf.submitted', {
    date: new Date(submission.submittedAt).toLocaleString(ctx.t('common.locale')),
  });
  if (submission.durationMs) {
    const duration = ctx.t('pdf.duration', {
      duration: formatDuration(submission.durationMs, ctx),
    });
    doc.text(`${submitted} · ${duration}`, MARGIN, y);
  } else {
    doc.text(submitted, MARGIN, y);
  }
  y += 22;

  doc.setFontSize(13);
  doc.setTextColor(30, 30, 30);
  doc.text(drawWord(doc, ctx.t('pdf.yourAnswers')), MARGIN, y + 12);
  y += 22;

  const blocks = buildReceipt(form, submission, ctx);
  doc.setFontSize(10);
  if (blocks.length === 0) {
    doc.setTextColor(110, 110, 110);
    doc.text(ctx.t('pdf.noAnswers'), MARGIN, y);
    y += 14;
  }
  const state: { value: number } = { value: y };
  renderBlocks(doc, blocks, state, {
    fontSize: 10,
    groupSize: 12,
    labelWrap: 170,
    valueX: MARGIN + 180,
    gapAfter: 8,
  });
  if (options.watermark) drawWatermark(doc, options.watermark);

  const buffer = doc.output('arraybuffer');
  return new Blob([buffer], { type: 'application/pdf' });
}

/**
 * Render receipt blocks (page / group / answer) for one submission.
 * Pages are rendered as bold subheadings with a divider line; groups in
 * blue bold; answers as "label → value" pairs indented by nesting depth.
 */
interface BlockRenderOptions {
  fontSize: number;
  groupSize: number;
  labelWrap: number;
  valueX: number;
  gapAfter?: number;
}

function renderBlocks(
  doc: jsPDF,
  blocks: ReceiptBlock[],
  state: { value: number },
  opts: BlockRenderOptions,
): void {
  const lineHeight = 12;
  const ensureSpace = (needed = 60): void => {
    if (state.value + needed > PAGE_H - MARGIN) {
      doc.addPage();
      state.value = MARGIN;
    }
  };
  for (const block of blocks) {
    ensureSpace(block.kind === 'answer' ? 30 : 40);
    const x = MARGIN + block.indent * 18;
    if (block.kind === 'page') {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(50, 50, 50);
      const lines = wrap(doc, block.label, CONTENT_W - x);
      for (const line of lines) {
        ensureSpace(14);
        doc.text(line, x, state.value);
        state.value += 15;
      }
      doc.setDrawColor(210, 215, 220);
      doc.setLineWidth(0.6);
      doc.line(MARGIN, state.value - 7, MARGIN + CONTENT_W, state.value - 7);
      state.value += 8;
      doc.setFontSize(opts.fontSize);
      continue;
    }
    if (block.kind === 'group') {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(opts.groupSize);
      doc.setTextColor(20, 90, 180);
      const lines = wrap(doc, block.label, CONTENT_W - x);
      for (const line of lines) {
        ensureSpace(14);
        doc.text(line, x, state.value);
        state.value += 15;
      }
      state.value += 6;
      doc.setFontSize(opts.fontSize);
      continue;
    }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(60, 60, 60);
    const labelLines = wrap(doc, block.label, opts.labelWrap - block.indent * 18);
    const imageUrl =
      block.additional &&
      typeof block.additional === 'object' &&
      'dataUrl' in block.additional &&
      typeof block.additional.dataUrl === 'string'
        ? block.additional.dataUrl
        : null;
    const imageSize = imageUrl ? fitImage(doc, imageUrl, MARGIN + CONTENT_W - x) : null;
    // keep an image together with its label
    if (imageSize) ensureSpace(labelLines.length * lineHeight + imageSize.height);
    for (const line of labelLines) {
      ensureSpace(14);
      doc.text(line, x, state.value);
      state.value += lineHeight;
    }
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 30, 30);
    const valueWrap = CONTENT_W - (opts.valueX - MARGIN) - 12;
    if (imageUrl && imageSize) {
      ensureSpace(imageSize.height);
      try {
        doc.addImage(imageUrl, 'PNG', x, state.value, imageSize.width, imageSize.height);
        state.value += imageSize.height;
        state.value += opts.gapAfter ?? 8;
        continue;
      } catch {
        // unreadable image: fall through and print the text value instead
      }
    }
    const valueLines = wrap(doc, block.value, valueWrap);
    for (const line of valueLines) {
      ensureSpace(14);
      doc.text(line, opts.valueX, state.value);
      state.value += lineHeight;
    }
    state.value += opts.gapAfter ?? 8;
  }
}

const MAX_IMAGE_H = 200;

/**
 * Scale an image to fit `maxWidth` × `MAX_IMAGE_H` (never upscaling) while
 * keeping its aspect ratio. Returns null when the image cannot be read.
 */
function fitImage(
  doc: jsPDF,
  dataUrl: string,
  maxWidth: number,
): { width: number; height: number } | null {
  let props: { width: number; height: number };
  try {
    props = doc.getImageProperties(dataUrl);
  } catch {
    return null;
  }
  const { width, height } = props;
  if (!width || !height) return null;
  const scale = Math.min(1, maxWidth / width, MAX_IMAGE_H / height);
  return { width: width * scale, height: height * scale };
}

/** Stamp a large, translucent diagonal label across the centre of every page. */
function drawWatermark(doc: jsPDF, text: string): void {
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.saveGraphicsState();
    doc.setGState(new GState({ opacity: 0.12 }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(110);
    doc.setTextColor(200, 30, 30);
    doc.text(text, PAGE_W / 2, PAGE_H / 2, { angle: 45, align: 'center', baseline: 'middle' });
    doc.restoreGraphicsState();
  }
}

function wrap(doc: jsPDF, text: string, width: number): string[] {
  return doc.splitTextToSize(text, width) as string[];
}

function drawWord(doc: jsPDF, text: string): string {
  return doc.splitTextToSize(text, CONTENT_W - 24)[0] as string;
}

function formatDuration(ms: number, ctx: ExportContext): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return ctx.t('pdf.seconds', { s });
  return ctx.t('pdf.minutes', { m: Math.floor(s / 60), s: s % 60 });
}
