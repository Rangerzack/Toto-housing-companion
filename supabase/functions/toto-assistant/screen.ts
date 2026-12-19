// The assistant's screening runs the SAME matcher as the website and the
// dashboard (web/matcher.js via web/profile.js) — one profile, one matcher.
// This file only turns its verdicts into the assistant's fixed labels.
import { screenAll } from '../../../web/matcher.js';
import { profileToAnswers } from '../../../web/profile.js';
import { fetchProgramCatalogue, fetchLimitRows, lookupLimit } from '../../../web/data-api.js';
import { serviceRest } from '../_shared/rest.ts';

export type Label = 'Likely eligible' | 'May qualify' | 'Other resources that may help';

export interface ScreenResult {
  program_id: string;
  program_name: string;
  label: Label;
  verified: boolean;
  has_form: boolean;
  reasons: string[]; // what lines up
  to_confirm: string[]; // what still needs checking
  source_url: string | null;
  last_verified: string | null;
  contact: { phone: string | null; website: string | null; how_to_apply: string | null };
  /** Taking applications today? label is short and null when nothing is worth saying. */
  open_now: { state: 'open' | 'closed' | 'unknown'; label: string | null; note: string | null };
  /** Set when this program comes with another one in the results (one application). */
  bundled_with: { program_id: string; note: string } | null;
  /** Programs that applying to this one also opens. */
  also_opens: string[];
}

/** The rest of a screening: what to ask next and what only just missed. */
export interface ScreenInsights {
  /** Best first: the question that would confirm the most "May qualify" programs. */
  questions: { key: string; question: string; profile_field: string; settles: number; touches: number }[];
  /** Ruled out only by income, by a little, with what would change it. */
  near_misses: { program_id: string; program_name: string; ways: string[] }[];
}

export interface ScreenDeps {
  catalogue(): Promise<{ programs: any[]; proportionalStandards: Set<string> }>;
  limits(areaIds: string[], statewideAreaId: string | null): Promise<Map<string, number>>;
  // program_id -> delivery route from program_delivery (audit_forms.py).
  routes?(): Promise<Map<string, string>>;
}

// A form we can fill or an online application counts as "a form on file",
// even when the catalogue's own forms row is not marked as a real form.
const ROUTES_WITH_FORM = new Set(['form', 'link']);

export const liveScreenDeps: ScreenDeps = {
  catalogue: async () => await fetchProgramCatalogue(),
  limits: async (areaIds, statewide) => await fetchLimitRows(areaIds, statewide),
  routes: async () => new Map(
    (await serviceRest().select<{ program_id: string; route: string }>('program_delivery', 'select=program_id,route'))
      .map((r) => [r.program_id, r.route]),
  ),
};

const HELP_BY_DOMAIN: Record<string, string[]> = {
  utility: ['utility'], rental: ['rental'], staying: ['staying'], buying: ['buying'],
};

export async function screen(
  profile: Record<string, unknown>,
  domain: string | undefined,
  deps: ScreenDeps = liveScreenDeps,
): Promise<{ error: 'county_required' } | { results: ScreenResult[]; insights: ScreenInsights }> {
  const answers = profileToAnswers(profile);
  // Location comes first: without a county the matcher can't apply the one
  // filter it always applies, so there is nothing honest to show yet.
  if (!answers.state || !answers.counties?.length) return { error: 'county_required' };
  if (domain && HELP_BY_DOMAIN[domain]) answers.help = HELP_BY_DOMAIN[domain];

  const { programs, proportionalStandards } = await deps.catalogue();
  const limits = await deps.limits(answers.areaIds, answers.statewideAreaId);
  const routes = (await deps.routes?.()) ?? new Map<string, string>();
  const lookup = (std: string, tier: number, size: number) => lookupLimit(limits, std, tier, size);

  const screening = screenAll(programs, answers, lookup, proportionalStandards);
  return {
    insights: {
      questions: screening.questions,
      near_misses: screening.nearMisses.map((m: any) => ({
        program_id: m.program.program_id, program_name: m.program.program_name, ways: m.ways,
      })),
    },
    results: screening.results.map((m: any) => {
      const p = m.program;
      const untested = !m.rulesOnFile || !m.verified;
      return {
        program_id: p.program_id,
        program_name: p.program_name,
        label: untested ? 'Other resources that may help' : m.verdict === 'likely' ? 'Likely eligible' : 'May qualify',
        verified: m.verified,
        has_form: ROUTES_WITH_FORM.has(routes.get(p.program_id) ?? '') ||
          (p.forms || []).some((f: any) => f.has_real_form),
        reasons: m.matched || [],
        to_confirm: m.checks || [],
        source_url: p.verification?.primary_source || p.source_url || null,
        last_verified: p.verification?.last_verified || null,
        contact: {
          phone: p.contacts?.phone || null,
          website: p.source_url || null,
          how_to_apply: p.application_method || null,
        },
        open_now: { state: m.openness.state, label: m.openness.label, note: m.openness.note },
        bundled_with: m.bundledWith ? { program_id: m.bundledWith.parentId, note: m.bundledWith.note } : null,
        also_opens: (m.bundles || []).map((b: any) => b.program_name),
      } satisfies ScreenResult;
    }),
  };
}
