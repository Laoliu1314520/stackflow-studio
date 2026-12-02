// Turns docs/USER-GUIDE.md into a self-contained HTML page that ships inside the application (Settings → Help → User guide).
// Handles exactly the Markdown the guide uses: headings, paragraphs, bullet and numbered lists, tables, bold, italic, code, links.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, text, href) => (/^https?:/.test(href) ? `<a href="${href}">${text}</a>` : text)); // links to other files do not exist inside the application

export function renderGuide(md, version) {
  const lines = md.replace(/\r/g, '').split('\n'); const out = []; let i = 0; const toc = [];
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,4}) (.*)$/.exec(l);
    if (h) { const n = h[1].length; const id = slug(h[2]); if (n === 2) toc.push([id, h[2]]); out.push(`<h${n} id="${id}">${inline(h[2])}</h${n}>`); i++; continue; }
    if (l.startsWith('|')) { const rows = []; while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); i++; }
      const body = rows.filter((r, k) => k !== 1 || !r.every((c) => /^:?-+:?$/.test(c)));
      out.push('<table><thead><tr>' + body[0].map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' + body.slice(1).map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>'); continue; }
    const list = /^(\s*)(-|\d+\.) (.*)$/.exec(l);
    if (list) { const ordered = list[2] !== '-'; const items = []; while (i < lines.length) { const m = /^(\s*)(-|\d+\.) (.*)$/.exec(lines[i]); if (m) { items.push(m[3]); i++; } else if (/^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1] += ' ' + lines[i].trim(); i++; } else break; }
      out.push(`<${ordered ? 'ol' : 'ul'}>` + items.map((t) => `<li>${inline(t)}</li>`).join('') + `</${ordered ? 'ol' : 'ul'}>`); continue; }
    const para = []; while (i < lines.length && lines[i].trim() && !/^(#{1,4} |\||\s*(-|\d+\.) )/.test(lines[i])) { para.push(lines[i].trim()); i++; }
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>StackFlow Studio — User guide</title><style>
:root { color-scheme: light dark; --bg: #F5F6F8; --panel: #FFFFFF; --ink: #16181D; --ink2: #656A73; --line: rgba(22,28,45,.1); --accent: #3E5E86; --field: rgba(22,28,45,.055); }
@media (prefers-color-scheme: dark) { :root { --bg: #15171B; --panel: #1D2026; --ink: #ECEEF2; --ink2: #A3A9B3; --line: rgba(255,255,255,.1); --accent: #A9C4E4; --field: rgba(255,255,255,.07); } }
* { box-sizing: border-box; } html { scroll-behavior: smooth; } body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.6 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
.wrap { display: grid; grid-template-columns: 230px minmax(0, 720px); gap: 48px; max-width: 1060px; margin: 0 auto; padding: 40px 32px 80px; }
nav { position: sticky; top: 40px; align-self: start; font-size: 13.5px; display: grid; gap: 2px; } nav a { color: var(--ink2); text-decoration: none; padding: 5px 10px; border-radius: 8px; } nav a:hover { background: var(--field); color: var(--ink); } nav .ver { color: var(--ink2); font-size: 12px; padding: 0 10px 10px; }
h1 { font-size: 30px; line-height: 1.2; letter-spacing: -.02em; font-weight: 650; margin: 0 0 18px; } h2 { font-size: 20px; letter-spacing: -.01em; font-weight: 620; margin: 44px 0 10px; padding-top: 8px; } h3 { font-size: 16px; font-weight: 620; margin: 28px 0 6px; }
p { margin: 0 0 12px; } ul, ol { margin: 0 0 14px; padding-left: 22px; } li { margin: 4px 0; } strong { font-weight: 620; } a { color: var(--accent); }
code { font: 13px/1.4 "Cascadia Mono", Consolas, monospace; background: var(--field); padding: 1px 6px; border-radius: 6px; }
table { border-collapse: collapse; width: 100%; margin: 6px 0 18px; font-size: 14px; background: var(--panel); border-radius: 12px; overflow: hidden; box-shadow: 0 0 0 1px var(--line); } th, td { text-align: left; padding: 9px 14px; vertical-align: top; border-bottom: 1px solid var(--line); } th { font-weight: 620; color: var(--ink2); font-size: 13px; } tbody tr:last-child td { border-bottom: 0; }
@media (max-width: 820px) { .wrap { grid-template-columns: 1fr; gap: 12px; padding: 24px 20px 60px; } nav { position: static; grid-template-columns: 1fr 1fr; } }
</style></head><body><div class="wrap"><nav><div class="ver">Version ${esc(version)}</div>${toc.map(([id, t]) => `<a href="#${id}">${esc(t)}</a>`).join('')}</nav><main>${out.join('\n')}</main></div></body></html>`;
}
