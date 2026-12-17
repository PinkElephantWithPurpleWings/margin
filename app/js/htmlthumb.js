// A picture of the top of a web page, for its card in the file grid. The page's own HTML and styles are drawn
// inside an SVG image (no scripts run, nothing is fetched), so it looks like the page without opening it.
const W = 900, H = 1125, MAX_TEXT = 2500, MAX_IMG = 250000;

export function htmlThumb(src) {
  const doc = new DOMParser().parseFromString(src, 'text/html');
  // nothing that runs or loads
  doc.querySelectorAll('script,noscript,iframe,object,embed,link,meta,base,video,audio,canvas,template,form,dialog').forEach(n => n.remove());
  let css = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
  doc.querySelectorAll('style').forEach(n => n.remove());
  css = css.replace(/@import[^;]*;/g, '').replace(/url\(\s*['"]?(?!data:)[^)]*\)/g, 'none')
    .replace(/:root\b/g, '.pv-root').replace(/(^|[\s,{}>+~(])html\b/g, '$1.pv-root').replace(/(^|[\s,{}>+~(])body\b/g, '$1.pv-body');
  // keep only the top of the page
  const body = doc.body; if (!body) return null;
  let text = 0, imgs = 0;
  const walk = el => {
    for (const n of [...el.childNodes]) {
      if (text > MAX_TEXT) { n.remove(); continue; }
      if (n.nodeType === 3) { text += n.textContent.trim().length; continue; }
      if (n.nodeType !== 1) { n.remove(); continue; }
      const tag = n.tagName.toLowerCase();
      if (tag === 'img') {
        const s = n.getAttribute('src') || '';
        if (!s.startsWith('data:image/') || s.length > MAX_IMG || imgs >= 3) { n.remove(); continue; }
        imgs++; text += 300; continue;
      }
      if (tag === 'svg') { text += 200; continue; }
      if (tag === 'details') n.removeAttribute('open');
      // fixed bars and popups don't belong in a preview
      const st = n.getAttribute('style') || '';
      if (/position\s*:\s*fixed/i.test(st)) { n.remove(); continue; }
      for (const a of [...n.attributes]) if (/^on/i.test(a.name) || (/^(href|src|xlink:href|action)$/i.test(a.name) && !/^data:image\//.test(a.value))) n.removeAttribute(a.name);
      walk(n);
    }
  };
  walk(body);
  const bodyClass = (body.getAttribute('class') || '') + ' pv-body';
  const rootClass = (doc.documentElement.getAttribute('class') || '') + ' pv-root';
  const xs = new XMLSerializer();
  const inner = [...body.childNodes].map(n => xs.serializeToString(n)).join('');
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><foreignObject x="0" y="0" width="${W}" height="${H}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" class="${esc(rootClass)}" style="width:${W}px;height:${H}px;overflow:hidden;background:#fff;color:#111;color-scheme:light">` +
    `<style>${esc(css)} .pv-root{width:${W}px;height:${H}px;overflow:hidden} .pv-body{margin:0;min-height:${H}px} *{animation:none!important;transition:none!important}</style>` +
    `<div class="${esc(bodyClass)}">${inner}</div></div></foreignObject></svg>`;
  if (svg.length > 900000) return null;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
