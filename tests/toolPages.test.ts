import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { guides } from '../src/v2/guides';
import { activeTools, getTool } from '../src/v2/catalog';
import { groups, pages } from '../scripts/tool-pages/content.mjs';

describe('pages about the tools', () => {
  it('explains every tool, and every link in the app leads to a page', () => {
    const slugs = new Set(pages.map(page => page.slug)); expect(slugs.size).toBe(pages.length);
    for (const tool of activeTools) { expect(pages.some(page => page.tool === tool.id), tool.id).toBe(true); expect(slugs.has(guides[tool.id]?.[0] ?? ''), tool.id).toBe(true); }
    for (const page of pages) { expect(getTool(page.tool), page.slug).toBeDefined(); expect(groups.some(group => group.id === page.group)).toBe(true); for (const other of page.related) expect(slugs.has(other), `${page.slug} → ${other}`).toBe(true); }
  });
  it('has its own title and description on every page, short enough for search results', () => {
    for (const key of ['title', 'description', 'lead', 'name'] as const) expect(new Set(pages.map(page => page[key])).size, key).toBe(pages.length);
    for (const page of pages) { expect(page.title.length, page.slug).toBeLessThanOrEqual(60); expect(page.description.length, page.slug).toBeLessThanOrEqual(158); expect(page.steps.length).toBeGreaterThanOrEqual(3); expect(page.faq.length).toBeGreaterThanOrEqual(3); }
  });
  it('accepts only file types that the tool can open', async () => {
    for (const page of pages) { const tool = getTool(page.tool)!, allowed = new Set(tool.accepts.split(',')); for (const type of page.accept.split(',')) expect(allowed.has(type), `${page.slug} ${type}`).toBe(true); expect(!!page.multiple && !tool.multiple, page.slug).toBe(false); }
    // The storage name is shared by a page script without a build step and by the app.
    const [script, app] = await Promise.all(['scripts/tool-pages/page.js', 'src/v2/pageHandoff.ts'].map(path => readFile(path, 'utf8'))); for (const text of [script, app]) { expect(text).toContain("'docflow-page-handoff'"); expect(text).toContain("createObjectStore('files')"); }
  });
});
