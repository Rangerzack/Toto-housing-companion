// E-signatures: one "ROI and E-signature release" per person, then a
// one-click signature on each application form.
//
//   * The release is signed once (drawn or typed) and kept on the person's
//     profile as a PDF with its own audit record. It authorises Annum to share
//     what they approve with the programs they choose, and to use their
//     signature on forms they approve.
//   * A form is never signed without its own click. Signing stamps the
//     signature, printed name and date where the form asks for them and adds
//     an "Electronic signature record" page; the unsigned approved file is
//     kept as it was.
import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'npm:pdf-lib@1.17.1';

// The wording lives in web/release-text.js so the page and the PDF match.
export { RELEASE_TEXT, RELEASE_TITLE, RELEASE_VERSION } from '../../../web/release-text.js';
import { RELEASE_TEXT, RELEASE_TITLE, RELEASE_VERSION } from '../../../web/release-text.js';

export type SignatureInput =
  | { method: 'drawn'; png: Uint8Array }
  | { method: 'typed'; text: string };

export interface AuditInfo {
  printedName: string;
  email: string | null;
  signedAt: string; // ISO
  localDate: string; // MM/DD/YYYY as the person sees it
  ip: string | null;
  userAgent: string | null;
  documentSha256: string;
  title: string;
  releaseSignedAt?: string | null;
}

// Where each known form wants its signature (PDF points, 0-based page).
export const SIGNATURE_SPOTS: Record<string, { page: number; box: [number, number, number, number]; printedName: string; date: string }> = {
  'mn-energy-programs-application-2025-26.pdf': { page: 5, box: [132, 106, 330, 132], printedName: 'PrintName', date: 'TodaysDate' },
};

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
export function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && PNG_MAGIC.every((b, i) => bytes[i] === b);
}

const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');

async function drawSignature(doc: PDFDocument, page: PDFPage, sig: SignatureInput, box: [number, number, number, number]) {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0, h = y1 - y0;
  if (sig.method === 'drawn') {
    const img = await doc.embedPng(sig.png);
    const scale = Math.min(w / img.width, h / img.height);
    page.drawImage(img, { x: x0, y: y0, width: img.width * scale, height: img.height * scale });
  } else {
    const font = await doc.embedFont(StandardFonts.TimesRomanItalic);
    const text = safe(sig.text);
    const size = Math.min(h * 0.8, (w / Math.max(font.widthOfTextAtSize(text, 1), 1)) * 0.95);
    page.drawText(text, { x: x0, y: y0 + h * 0.15, size, font, color: rgb(0.05, 0.1, 0.35) });
  }
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of safe(text).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

async function addAuditPage(doc: PDFDocument, audit: AuditInfo, method: string) {
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let y = 740;
  page.drawText('Electronic signature record', { x: 50, y, size: 16, font: bold });
  y -= 30;
  const rows: [string, string][] = [
    ['Document', audit.title],
    ['Signed by', audit.printedName],
    ['Account email', audit.email ?? '-'],
    ['Method', method === 'drawn' ? 'Signature drawn on screen' : 'Name typed as signature'],
    ['Signed at (UTC)', audit.signedAt],
    ['IP address', audit.ip ?? '-'],
    ['Device', (audit.userAgent ?? '-').slice(0, 120)],
    ['Unsigned document SHA-256', audit.documentSha256],
  ];
  if (audit.releaseSignedAt) rows.push(['ROI and E-signature release signed', audit.releaseSignedAt]);
  for (const [k, v] of rows) {
    page.drawText(safe(k), { x: 50, y, size: 10, font: bold });
    for (const l of wrap(v, font, 10, 330)) { page.drawText(l, { x: 230, y, size: 10, font }); y -= 14; }
    y -= 4;
  }
  y -= 10;
  for (const l of wrap('Signed electronically through Toto by Annum after the signer reviewed this document and agreed to sign electronically. Toto prepares applications; the program decides eligibility.', font, 9, 510)) {
    page.drawText(l, { x: 50, y, size: 9, font, color: rgb(0.3, 0.3, 0.3) }); y -= 12;
  }
}

/** Stamp a signature onto an approved form, plus its audit page. */
export async function signForm(pdf: Uint8Array, formFile: string | null, sig: SignatureInput, audit: AuditInfo): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  const spot = formFile ? SIGNATURE_SPOTS[formFile] : undefined;
  if (spot) {
    const form = doc.getForm();
    form.getTextField(spot.printedName).setText(safe(audit.printedName));
    form.getTextField(spot.date).setText(audit.localDate);
    await drawSignature(doc, doc.getPage(spot.page), sig, spot.box);
  } else {
    // A form we have no signature spot for: a signature page the program can
    // read, rather than guessing where to write on its form.
    const page = doc.addPage([612, 792]);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Signature', { x: 50, y: 740, size: 16, font: bold });
    await drawSignature(doc, page, sig, [50, 640, 350, 700]);
    page.drawLine({ start: { x: 50, y: 636 }, end: { x: 350, y: 636 }, thickness: 0.5 });
    page.drawText(`Printed name: ${safe(audit.printedName)}`, { x: 50, y: 615, size: 11, font });
    page.drawText(`Date: ${audit.localDate}`, { x: 50, y: 598, size: 11, font });
  }
  await addAuditPage(doc, audit, sig.method);
  return await doc.save();
}

/** The person's signed release, kept on their profile. */
export async function releasePdf(sig: SignatureInput, audit: AuditInfo): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let y = 740;
  page.drawText(RELEASE_TITLE, { x: 50, y, size: 18, font: bold });
  y -= 18;
  page.drawText(`Annum / Toto - version ${RELEASE_VERSION}`, { x: 50, y, size: 9, font, color: rgb(0.35, 0.35, 0.35) });
  y -= 28;
  for (const para of RELEASE_TEXT) {
    for (const l of wrap(para, font, 11, 510)) { page.drawText(l, { x: 50, y, size: 11, font }); y -= 15; }
    y -= 10;
  }
  y -= 20;
  await drawSignature(doc, page, sig, [50, y - 50, 350, y]);
  page.drawLine({ start: { x: 50, y: y - 54 }, end: { x: 350, y: y - 54 }, thickness: 0.5 });
  page.drawText(`Printed name: ${safe(audit.printedName)}`, { x: 50, y: y - 72, size: 11, font });
  page.drawText(`Date: ${audit.localDate}`, { x: 50, y: y - 88, size: 11, font });
  await addAuditPage(doc, audit, sig.method);
  return await doc.save();
}

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
