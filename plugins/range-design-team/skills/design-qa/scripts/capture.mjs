#!/usr/bin/env node
// Design QA capture: run a user journey at several widths and colour schemes,
// save full-page screenshots, and record layout/accessibility signals.
// Read-only: it only drives a browser. Usage: see ../SKILL.md
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) {
      const next = all[i + 1];
      acc.push([a.slice(2), next && !next.startsWith('--') ? next : true]);
    }
    return acc;
  }, [])
);
if (!args.base) {
  console.error('usage: capture.mjs --base <url> [--journey file.json] [--out dir] [--widths 390,768,1280] [--schemes light,dark] [--axe] [--block host,host]');
  process.exit(2);
}

const req = createRequire(path.join(process.cwd(), 'noop.js'));
async function load(name) {
  try { return req(name); } catch {}
  try { return await import(name); } catch {}
  return null;
}
const pw = await load('playwright');
if (!pw) { console.error('playwright not found: npm i -D playwright (then npx playwright install chromium)'); process.exit(2); }
let axeSource = null;
if (args.axe) {
  try { axeSource = fs.readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8'); }
  catch { console.warn('axe-core not found (npm i -D axe-core); axe checks skipped'); }
}

const base = String(args.base).replace(/\/$/, '');
const journey = args.journey
  ? JSON.parse(fs.readFileSync(args.journey, 'utf8'))
  : { name: 'page', start: '/', steps: [{ shot: 'page' }] };
const out = String(args.out || `design-qa-${new Date().toISOString().slice(0, 10)}`);
const widths = String(args.widths || '390,768,1280').split(',').map(Number);
const schemes = String(args.schemes || 'light').split(',');
const blocked = args.block ? String(args.block).split(',') : [];
const heights = { 320: 640, 390: 844, 768: 1024, 1024: 768, 1280: 800 };
fs.mkdirSync(out, { recursive: true });

const browser = await pw.chromium.launch();
const results = [];

for (const scheme of schemes) {
  for (const width of widths) {
    const context = await browser.newContext({
      viewport: { width, height: heights[width] || 900 },
      colorScheme: scheme,
      deviceScaleFactor: 1,
      hasTouch: width < 1024,
    });
    const page = await context.newPage();
    const consoleErrors = [];
    const failed = [];
    // Requests aborted by --block are expected; keep them out of the error list.
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_BLOCKED_BY_CLIENT')) consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => consoleErrors.push(String(e).slice(0, 300)));
    page.on('requestfailed', (r) => r.failure()?.errorText?.includes('BLOCKED_BY_CLIENT') || failed.push(`${r.failure()?.errorText} ${r.url().slice(0, 160)}`));
    if (blocked.length) {
      await page.route('**/*', (route) => {
        const host = new URL(route.request().url()).hostname;
        return blocked.some((b) => host === b || host.endsWith('.' + b)) ? route.abort('blockedbyclient') : route.continue();
      });
    }
    const tag = `${width}-${scheme}`;
    const log = (m) => console.log(`[${tag}] ${m}`);
    try {
      await page.goto(base + (journey.start || '/'), { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
      for (const step of journey.steps) {
        const t = { timeout: Number(args.timeout || 8000) };
        if (step.goto) await page.goto(base + step.goto, { waitUntil: 'networkidle' }).catch(() => {});
        else if (step.click) await page.locator(step.click).first().click(t);
        else if (step.fill) await page.locator(step.fill[0]).first().fill(String(step.fill[1]), t);
        else if (step.check) await page.locator(step.check).first().check(t);
        else if (step.select) await page.locator(step.select[0]).first().selectOption(step.select[1], t);
        else if (step.press) await page.keyboard.press(step.press);
        else if (step.waitFor) await page.locator(step.waitFor).first().waitFor(t);
        else if (step.wait) await page.waitForTimeout(Number(step.wait));
        else if (step.scroll) await page.locator(step.scroll).first().scrollIntoViewIfNeeded(t);
        else if (step.shot) {
          await page.waitForTimeout(250);
          const file = path.join(out, `${step.shot}--${tag}.png`);
          await page.screenshot({ path: file, fullPage: true });
          const metrics = await page.evaluate(() => {
            const doc = document.documentElement;
            const overflowX = doc.scrollWidth - window.innerWidth;
            const offenders = [];
            if (overflowX > 0) {
              for (const el of document.querySelectorAll('body *')) {
                const r = el.getBoundingClientRect();
                if (r.right > window.innerWidth + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
                  offenders.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
                  if (offenders.length > 5) break;
                }
              }
            }
            const small24 = [], small44 = [];
            for (const el of document.querySelectorAll('a[href], button, input, select, textarea, [role=button], [tabindex]:not([tabindex="-1"])')) {
              // A visually hidden input inside a <label> is hit through the label.
              const hit = el.matches('input, select, textarea') && el.closest('label') ? el.closest('label') : el;
              const r = hit.getBoundingClientRect();
              const s = getComputedStyle(el);
              if (!r.width || !r.height || s.visibility === 'hidden') continue;
              const inline = el.tagName === 'A' && s.display === 'inline';
              const label = (el.getAttribute('aria-label') || el.textContent || el.name || el.type || '').trim().slice(0, 40);
              const entry = `${el.tagName.toLowerCase()} "${label}" ${Math.round(r.width)}x${Math.round(r.height)}`;
              if (!inline && (r.width < 24 || r.height < 24)) small24.push(entry);
              else if (!inline && (r.width < 44 || r.height < 44)) small44.push(entry);
            }
            const h = [...document.querySelectorAll('h1,h2,h3,h4')].filter((e) => e.offsetParent).map((e) => `${e.tagName} ${e.textContent.trim().slice(0, 60)}`);
            return { overflowX, offenders, small24, small44, headings: h, title: document.title };
          });
          let axe = null;
          if (axeSource) {
            await page.addScriptTag({ content: axeSource });
            axe = await page.evaluate(async () => {
              const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
              return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') }));
            });
          }
          results.push({ shot: step.shot, width, scheme, file, ...metrics, axe, consoleErrors: [...consoleErrors], failed: [...failed] });
          log(`shot ${step.shot}: overflow ${metrics.overflowX}px, <24px ${metrics.small24.length}, <44px ${metrics.small44.length}${axe ? `, axe ${axe.length}` : ''}`);
        }
      }
    } catch (e) {
      results.push({ width, scheme, error: String(e).split('\n')[0] });
      log(`journey stopped: ${String(e).split('\n')[0]}`);
      await page.screenshot({ path: path.join(out, `error--${tag}.png`), fullPage: true }).catch(() => {});
    }
    await context.close();
  }
}
await browser.close();

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ journey: journey.name, base, results }, null, 2));
const md = [`# Design QA: ${journey.name}`, '', `Base: ${base} - widths ${widths.join(', ')} - schemes ${schemes.join(', ')}`, ''];
for (const r of results) {
  if (r.error) { md.push(`## ${r.width}px ${r.scheme}: journey stopped`, '', '```', r.error, '```', ''); continue; }
  md.push(`## ${r.shot} - ${r.width}px ${r.scheme}`, '', `![${r.shot}](${path.basename(r.file)})`, '');
  md.push(`- Horizontal overflow: ${r.overflowX > 0 ? `**${r.overflowX}px** (${r.offenders.join(', ')})` : 'none'}`);
  md.push(`- Targets under 24px: ${r.small24.length}${r.small24.length ? ' - ' + r.small24.slice(0, 5).join('; ') : ''}`);
  md.push(`- Targets under 44px: ${r.small44.length}${r.small44.length ? ' - ' + r.small44.slice(0, 5).join('; ') : ''}`);
  md.push(`- Console errors: ${r.consoleErrors.length}${r.consoleErrors.length ? ' - ' + r.consoleErrors.slice(0, 3).join(' | ') : ''}`);
  md.push(`- Failed requests: ${r.failed.length}`);
  if (r.axe) md.push(`- axe: ${r.axe.length ? r.axe.map((v) => `${v.id} (${v.impact}, ${v.nodes})`).join(', ') : 'no violations'}`);
  md.push(`- Headings: ${r.headings.join(' / ') || 'none'}`, '');
}
fs.writeFileSync(path.join(out, 'report.md'), md.join('\n'));
console.log(`report: ${path.join(out, 'report.md')}`);
