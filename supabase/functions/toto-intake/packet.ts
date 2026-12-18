// The PDF packet: everything Toto knows that the program will ask for, the
// documents to bring, and how to apply. Used when there is no fillable form,
// and as the cover for an online application link.
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1';

export interface PacketInput {
  program_name: string;
  link?: string | null;
  fields: Record<string, string>; // label -> value
  documents: string[];
  contact: { phone?: string | null; website?: string | null; how_to_apply?: string | null };
  note?: string | null;
}

// Standard fonts only encode WinAnsi; replace anything else rather than fail.
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');

function wrap(text: string, max = 90): string[] {
  const out: string[] = [];
  for (const para of safe(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      if ((line + ' ' + word).trim().length > max) { out.push(line); line = word; }
      else line = (line + ' ' + word).trim();
    }
    out.push(line);
  }
  return out;
}

export async function buildPacket(input: PacketInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([612, 792]);
  let y = 740;
  const line = (text: string, f = font, size = 11) => {
    for (const l of wrap(text)) {
      if (y < 60) { page = doc.addPage([612, 792]); y = 740; }
      page.drawText(l, { x: 54, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
      y -= size + 5;
    }
  };
  line(`Application packet: ${input.program_name}`, bold, 16);
  y -= 6;
  line('Prepared with Toto by Annum. This is not a decision on eligibility; the program decides.');
  y -= 8;
  if (input.link) { line('Apply online first', bold, 13); line(input.link); y -= 8; }
  line('How to apply', bold, 13);
  if (input.contact.how_to_apply) line(input.contact.how_to_apply);
  if (input.contact.phone) line(`Phone: ${input.contact.phone}`);
  if (input.contact.website) line(`Website: ${input.contact.website}`);
  if (input.note) line(input.note);
  y -= 8;
  line('Your details', bold, 13);
  const entries = Object.entries(input.fields);
  if (!entries.length) line('None on file yet.');
  for (const [label, value] of entries) line(`${label}: ${value}`);
  y -= 8;
  line('Documents to bring', bold, 13);
  if (!input.documents.length) line('The program has not published a list. Ask them when you call.');
  for (const d of input.documents) line(`[ ] ${d}`);
  y -= 8;
  line('Never share your Social Security number or bank details except directly with the program.');
  return await doc.save();
}
