// Fills a mapped fillable PDF from profile values.
import { PDFDocument, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown } from 'npm:pdf-lib@1.17.1';
import { ANSWER_FIELDS, type Values } from './values.ts';

export interface FieldMapRow {
  pdf_field: string;
  profile_field: string | null; // null = always left for the person
}

// "is_renting:/Yes|/No" -> boolean value picks the option; a lone option
// means "tick only when true".
function choose(spec: string, value: string | boolean | null): string | null {
  const [, options] = spec.split(':');
  if (!options || typeof value !== 'boolean') return null;
  const [yes, no] = options.split('|');
  return value ? yes : (no ?? null);
}

const SENSITIVE = /ssn|social|acct|account|routing|card|dob|birth|signature|printname/i;

/**
 * Which PDF fields the map would fill, with their values. Blanks are listed by
 * field name; a blank Toto can ask about (an ANSWER_FIELDS key) goes in `ask`
 * instead, once per key, so the person can type it and keep it for next time.
 */
export function plan(map: FieldMapRow[], values: Values): { fill: Record<string, string>; blanks: string[]; ask: string[] } {
  const fill: Record<string, string> = {};
  const blanks: string[] = [];
  const ask: string[] = [];
  for (const row of map) {
    if (!row.profile_field || SENSITIVE.test(row.pdf_field)) {
      blanks.push(row.pdf_field);
      continue;
    }
    const key = row.profile_field.split(':')[0];
    const value = values[key];
    const out = row.profile_field.includes(':') ? choose(row.profile_field, value) : value == null ? null : String(value);
    if (out != null && out !== '') fill[row.pdf_field] = out;
    else if (ANSWER_FIELDS[key]) { if (!ask.includes(key)) ask.push(key); }
    else blanks.push(row.pdf_field);
  }
  return { fill, blanks, ask };
}

export async function fillForm(pdfBytes: Uint8Array, fill: Record<string, string>): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes);
  const form = doc.getForm();
  for (const [name, value] of Object.entries(fill)) {
    const field = form.getFieldMaybe(name);
    if (!field) continue;
    const bare = value.replace(/^\//, '');
    try {
      if (field instanceof PDFTextField) field.setText(value);
      else if (field instanceof PDFCheckBox) (bare === 'Off' ? field.uncheck() : field.check());
      else if (field instanceof PDFRadioGroup) field.select(bare);
      else if (field instanceof PDFDropdown) field.select(bare);
    } catch {
      // An option the PDF doesn't offer is left blank for the person.
    }
  }
  return await doc.save();
}
