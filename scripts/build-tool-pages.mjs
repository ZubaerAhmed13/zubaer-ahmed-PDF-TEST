/** Writes a real page with its own address for every tool, so people and search engines can find it. Runs after the app is built. */
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { common, groups, pages } from './tool-pages/content.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), dist = join(root, 'dist'), site = (process.env.DOCFLOW_SITE || 'https://docflow-pdf-tools.vercel.app').replace(/\/?$/, '/');
// The same app is also on GitHub Pages. Both name one main address, so search engines do not see two copies.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
const { code } = await transform(await readFile(join(root, 'src/v2/icons.ts'), 'utf8'), { loader: 'ts', format: 'esm' });
const { toolIcon } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const has = path => access(path).then(() => true, () => false), bySlug = new Map(pages.map(page => [page.slug, page]));
for (const page of pages) for (const slug of page.related) if (!bySlug.has(slug)) throw Error(`${page.slug} links to the unknown page ${slug}.`);
const logo = '<svg viewBox="0 0 34 37" aria-hidden="true" focusable="false"><g transform="rotate(-7 17 18)"><rect x="0" y="7" width="26" height="29" rx="8" fill="#7167e7"/><rect x="9" y="2" width="22" height="24" rx="8" fill="#aaa5fd" opacity=".8"/><rect x="16" y="0" width="18" height="23" rx="8" fill="#4bbaac" opacity=".85"/></g></svg>';
const kinds = accept => { const has = extension => accept.split(',').includes(extension), list = [has('.pdf') && 'PDF', has('.jpg') && 'JPG, PNG, HEIC, TIFF, GIF, BMP or WebP', has('.docx') && (has('.xlsx') ? 'Word, Excel or PowerPoint' : 'Word (DOCX, DOC, RTF, ODT)'), has('.xlsx') && !has('.docx') && 'Excel (XLSX, XLS, ODS)', has('.pptx') && !has('.docx') && 'PowerPoint (PPTX, PPT, ODP)'].filter(Boolean); return list.join(', ').replace(/, ([^,]*)$/, list.length > 1 ? ' and $1' : ', $1') + ' files'; };
const popular = ['word-to-pdf', 'pdf-to-word', 'merge-pdf', 'compress-pdf', 'edit-pdf', 'fill-and-sign-pdf', 'ocr-pdf', 'redact-pdf'];
const shell = ({ title, description, path, body, data, image, up }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${site}${path}">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="website"><meta property="og:site_name" content="DocFlow"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${site}${path}"><meta property="og:image" content="${site}${image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${up}icons/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="${up}icons/icon-180.png">
<link rel="stylesheet" href="${up}tools/page.css">
${data.map(item => `<script type="application/ld+json">${JSON.stringify(item).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap"><a class="brand" href="${up}" aria-label="DocFlow home">${logo}docflow.</a><nav aria-label="Tools"><a href="${up}tools/">All tools</a><a href="${up}tools/merge-pdf/">Merge PDF</a><a href="${up}tools/edit-pdf/">Edit PDF</a><a href="${up}tools/word-to-pdf/">Word to PDF</a><a href="${up}tools/pdf-to-word/">PDF to Word</a></nav><a class="button quiet open" href="${up}">Open DocFlow</a></div></header>
${body}
<footer><div class="wrap"><div class="cols">${groups.map(group => `<div><h2>${esc(group.name)}</h2><ul>${pages.filter(page => page.group === group.id).map(page => `<li><a href="${up}tools/${page.slug}/">${esc(page.name)}</a></li>`).join('')}</ul></div>`).join('')}</div><p class="note">DocFlow works in your browser. Your documents stay on your device.</p></div></footer>
<script type="module" src="${up}tools/page.js"></script>
</body>
</html>
`;
const crumbs = (list, up) => `<nav class="crumbs wrap" aria-label="Breadcrumb"><ol>${list.map(([name, href]) => `<li>${href === undefined ? `<span aria-current="page">${esc(name)}</span>` : `<a href="${up}${href}">${esc(name)}</a>`}</li>`).join('')}</ol></nav>`;
const trail = list => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: list.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: site + href })) });
await mkdir(join(dist, 'tools'), { recursive: true });
for (const name of ['page.css', 'page.js']) await copyFile(join(root, 'scripts/tool-pages', name), join(dist, 'tools', name));
for (const page of pages) {
  const up = '../../', path = `tools/${page.slug}/`, film = await has(join(dist, 'guides', page.slug + '.mp4')), still = await has(join(dist, 'guides', page.slug + '.webp')), words = kinds(page.accept);
  const questions = [...page.faq, ...common.map(([question, answer]) => [question, answer.replace('{name}', page.name)])];
  const media = film ? `<figure><video controls muted playsinline preload="none" width="1200" height="750"${still ? ` poster="${up}guides/${page.slug}.webp"` : ''} aria-label="Screen recording: ${esc(page.name)} in DocFlow"><source src="${up}guides/${page.slug}.mp4" type="video/mp4"></video><figcaption>A short recording of the real tool, without sound. Waiting times are shortened.</figcaption></figure>` : still ? `<figure><img src="${up}guides/${page.slug}.webp" width="1200" height="750" loading="lazy" alt="${esc(page.name)} in DocFlow with a sample document"><figcaption>${esc(page.name)} with a sample document.</figcaption></figure>` : '';
  const body = `${crumbs([['Home', ''], ['Tools', 'tools/'], [page.name]], up)}
<main id="main">
<div class="wrap hero"><h1>${esc(page.name)}</h1><p class="lead">${esc(page.lead)}</p>
<div class="drop" data-drop data-tool="${page.tool}" data-accept="${page.accept}" data-kinds="${esc(words)}" data-options="${esc(JSON.stringify(page.options ?? {}))}"${page.multiple ? ' data-multiple' : ''}>${toolIcon(page.tool)}<strong>${page.multiple ? 'Drop your files here' : 'Drop your file here'}</strong><label class="button"><input type="file" data-files accept="${page.accept}"${page.multiple ? ' multiple' : ''}><span>Choose ${page.multiple ? 'files' : 'a file'}</span></label><small>${esc(words)}</small><p role="status" data-status></p></div>
<ul class="trust"><li>Files stay on your device</li><li>Free, no account</li><li>No watermark</li></ul></div>
<section><div class="wrap"><h2>How it works</h2><div class="how"><ol class="steps">${page.steps.map(([name, text]) => `<li><h3>${esc(name)}</h3><p>${esc(text)}</p></li>`).join('')}</ol>${media}</div></div></section>
<section><div class="wrap"><h2>Why use DocFlow for this</h2><div class="points">${page.points.map(([name, text]) => `<div><h3>${esc(name)}</h3><p>${esc(text)}</p></div>`).join('')}</div></div></section>
<section><div class="wrap"><h2>Questions and answers</h2>${questions.map(([question, answer]) => `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p></details>`).join('')}</div></section>
<section><div class="wrap"><h2>What people do next</h2><ul class="links">${page.related.map(slug => bySlug.get(slug)).map(other => `<li><a href="${up}tools/${other.slug}/">${esc(other.name)}<span>${esc(other.lead)}</span></a></li>`).join('')}</ul></div></section>
</main>`;
  const list = [['Home', ''], ['Tools', 'tools/'], [page.name, path]], data = [trail(list),
    { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'DocFlow ' + page.name, url: site + path, description: page.description, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', browserRequirements: 'Requires a current browser with JavaScript', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' } },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: questions.map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })) },
    ...(film && still ? [{ '@context': 'https://schema.org', '@type': 'VideoObject', name: `How to use ${page.name} in DocFlow`, description: page.steps.map(step => step[0]).join('. ') + '.', thumbnailUrl: [`${site}guides/${page.slug}.webp`], contentUrl: `${site}guides/${page.slug}.mp4`, uploadDate: '2026-12-24T12:00:00+01:00' }] : [])];
  await mkdir(join(dist, path), { recursive: true });
  await writeFile(join(dist, path, 'index.html'), shell({ title: page.title, description: page.description, path, body, data, image: still ? `guides/${page.slug}.webp` : 'icons/icon-512.png', up }));
}
const up = '../', overview = `${crumbs([['Home', ''], ['Tools']], up)}
<main id="main"><div class="wrap hero"><h1>All PDF tools</h1><p class="lead">${pages.length} ways to make, change, protect and read PDFs. Everything runs on your device, free and without an account.</p></div>
<section><div class="wrap">${groups.map(group => `<div class="group"><h2>${esc(group.name)}</h2><ul class="links">${pages.filter(page => page.group === group.id).map(page => `<li><a href="${page.slug}/">${esc(page.name)}<span>${esc(page.lead)}</span></a></li>`).join('')}</ul></div>`).join('')}</div></section></main>`;
await writeFile(join(dist, 'tools/index.html'), shell({ title: 'All PDF tools: free, private and online | DocFlow', description: 'Convert, edit, sign, protect, compare and redact PDFs in your browser. Free tools without an account, and your files stay on your device.', path: 'tools/', body: overview, data: [trail([['Home', ''], ['Tools', 'tools/']]), { '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: pages.map((page, i) => ({ '@type': 'ListItem', position: i + 1, name: page.name, url: `${site}tools/${page.slug}/` })) }], image: 'icons/icon-512.png', up }));
// The start page is drawn by the app. These links are there before it starts, and for readers without JavaScript.
const start = join(dist, 'index.html'), html = await readFile(start, 'utf8'), links = popular.map(slug => bySlug.get(slug)).map(page => `<li><a href="./tools/${page.slug}/">${esc(page.name)}</a></li>`).join(''), place = '<div id="app"></div>';
if (!html.includes(place)) throw Error('The start page has changed: there is no place for the links.');
await writeFile(start, html.replace(place, `<div id="app"><noscript><h1>DocFlow: free PDF tools in your browser</h1><p>DocFlow needs JavaScript, because it works on your documents on your own device.</p></noscript></div>`).replace('</head>', `  <link rel="canonical" href="${site}" />\n  <meta property="og:url" content="${site}" />\n  <meta property="og:image" content="${site}guides/edit-pdf.webp" />\n  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: 'DocFlow', url: site })}</script>\n</head>`).replace('<noscript><h1>', `<noscript><ul>${links}</ul><h1>`));
await writeFile(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'tools/', ...pages.map(page => `tools/${page.slug}/`)].map(path => `<url><loc>${site}${path}</loc></url>`).join('\n')}\n</urlset>\n`);
await writeFile(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${site}sitemap.xml\n`);
console.log(`Wrote ${pages.length + 1} tool pages, the sitemap and the links on the start page.`);
