// Preview for drive files that aren't notebooks: pictures, text, audio/video, anything else.
// PDFs open straight into the writing editor (annotations live in a separate layer).
import { h, clear, fmtSize, fmtDate, extOf, downloadBlob } from './util.js';
import { icon } from './icons.js';
import { idx, idOf, getBlob, fileStreamUrl, localGet, localPut } from './store.js';
import { isImage, isPdf } from './importer.js';
import { pdfOf, renderPdfPage } from './pdfdoc.js';
import { fileIcon } from './drive.js';

const HTML = ['html', 'htm'];
const TEXT = ['txt', 'md', 'csv', 'json', 'js', 'ts', 'py', 'html', 'css', 'xml', 'yml', 'yaml', 'ini', 'log', 'sh', 'ps1', 'bat', 'c', 'cpp', 'h', 'java', 'rs', 'go', 'sql', 'toml'];

export class Viewer {
  constructor(app, fileId) { this.app = app; this.id = fileId; this.urls = []; this.el = h('div.viewer'); }
  async mount(container) {
    container.appendChild(this.el);
    const f = idx.files.get(this.id);
    if (!f) { this.el.appendChild(h('div.empty', icon('alert', 40), h('b', 'File not found'))); return; }
    const canWrite = isImage(f) || isPdf(f);
    this.el.append(h('header.ed-top',
      h('button.icon-btn', { 'aria-label': 'Back', onclick: () => this.app.back() }, icon('back')),
      h('div.v-title', h('b', f.name), h('small', `${fmtSize(f.size)} · modified ${fmtDate(f.mt)}`)),
      h('div.grow'),
      canWrite ? h('button.btn.primary.sm', { onclick: () => this.app.drive.writeOn(f) }, icon('pen', 16), 'Write on it') : null,
      h('button.icon-btn', { title: 'Download', onclick: async () => downloadBlob(await getBlob(f.cur), f.name) }, icon('download')),
      h('button.icon-btn', { title: 'More', onclick: e => this.app.drive.itemMenu(f, e.currentTarget) }, icon('more')),
    ));
    const body = h('div.v-body'); this.el.appendChild(body);
    const e = extOf(f.name), m = f.mime || '';
    try {
      if (isPdf(f)) {
        // read-only view of the original, without handwriting
        body.classList.add('v-pdf');
        const pdf = await pdfOf(this.id);
        const w = Math.min(1600, Math.round(Math.min(body.clientWidth || 900, 980) * (window.devicePixelRatio || 1)));
        for (let i = 1; i <= pdf.numPages; i++) {
          const ph = h('div.v-page'); body.appendChild(ph);
          renderPdfPage(this.id, i, w).then(c => { const img = h('img', { src: c.toDataURL('image/jpeg', 0.9), alt: 'Page ' + i }); ph.appendChild(img); });
          if (i > 60) { body.appendChild(h('p.set-sub', `Showing the first 60 of ${pdf.numPages} pages. Use “Write on it” to see them all.`)); break; }
        }
      } else if (m.startsWith('image/')) {
        const url = this.url(await getBlob(f.cur));
        const img = h('img.v-img', { src: url, alt: f.name });
        img.addEventListener('click', () => img.classList.toggle('zoom'));
        body.appendChild(img);
      } else if (m.startsWith('video/') || m.startsWith('audio/')) {
        // stream from the server (seeking works, nothing big is loaded into memory); fall back to this device's copy
        const el = h(m.startsWith('video/') ? 'video.v-media' : 'audio.v-audio', { controls: true, playsinline: true });
        const local = async () => { el.onerror = null; el.src = this.url(await getBlob(f.cur)); };
        const s = fileStreamUrl(idOf(f._id));
        if (s) { el.onerror = () => local().catch(() => {}); el.src = s; } else await local();
        body.appendChild(el);
      }
      else if (HTML.includes(e) || m === 'text/html') await this.html(f, body);
      else if (m.startsWith('text/') || TEXT.includes(e)) {
        const txt = await (await getBlob(f.cur)).text();
        body.appendChild(h('pre.v-text', txt.length > 2e6 ? txt.slice(0, 2e6) + '\n\n… (preview cut off)' : txt));
      } else {
        const [ic, cls, label] = fileIcon(f);
        body.appendChild(h('div.v-none', h('div.f-prev.big.' + cls, h('span.f-badge', label), icon(ic, 48)), h('b', f.name), h('small', 'No preview for this kind of file.'),
          h('button.btn.primary', { onclick: async () => downloadBlob(await getBlob(f.cur), f.name) }, icon('download', 18), 'Download')));
      }
    } catch (err) {
      console.error(err);
      body.appendChild(h('div.empty', icon('cloudOff', 40), h('b', 'This file is not on this device yet'), h('small', 'It will appear once sync finishes.')));
    }
  }
  // Web pages (study guides and the like) run for real, inside a locked frame: the page can run its own
  // scripts, but it can't see Margin, your notes or your sign-in. Anything it saves (checked-off answers,
  // pad drawings) is kept on this device, per file.
  async html(f, body) {
    const src = await (await getBlob(f.cur)).text();
    const key = 'html:' + idOf(f._id);
    const saved = await localGet(key);
    const page = withStorage(src, (saved && saved.data) || {});
    body.classList.add('v-html');
    const frame = h('iframe.v-frame', { title: f.name, sandbox: 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads', allow: 'fullscreen; clipboard-write' });
    frame.src = this.url(new Blob([page], { type: 'text/html' }));
    const code = h('pre.v-text', src.length > 2e6 ? src.slice(0, 2e6) + '\n\n… (cut off)' : src);
    code.hidden = true;
    body.append(frame, code);
    this.onMsg = e => {
      if (e.source !== frame.contentWindow || !e.data || typeof e.data.marginHtmlState !== 'object') return;
      const data = e.data.marginHtmlState;
      try { if (JSON.stringify(data).length < 5e6) localPut(key, { data, t: Date.now() }); } catch (x) { /* ignore */ }
    };
    window.addEventListener('message', this.onMsg);
    const tog = h('button.btn.sm', { onclick: () => { const showCode = code.hidden; code.hidden = !showCode; frame.hidden = showCode; body.classList.toggle('v-html', !showCode); tog.textContent = showCode ? 'Show page' : 'Show code'; } }, 'Show code');
    this.el.querySelector('.ed-top .grow').after(tog);
  }
  url(blob) { const u = URL.createObjectURL(blob); this.urls.push(u); return u; }
  destroy() { if (this.onMsg) window.removeEventListener('message', this.onMsg); for (const u of this.urls) URL.revokeObjectURL(u); this.el.remove(); }
}

// The locked frame has no storage of its own, so pages that save progress would break. This gives the page a
// stand-in localStorage that starts with what it saved last time and hands changes back to Margin.
function withStorage(src, data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const shim = `<script>(function(){var D=${json},S={},t=0;
function save(){clearTimeout(t);t=setTimeout(function(){try{parent.postMessage({marginHtmlState:D},'*')}catch(e){}},200)}
function mk(o,keep){var s={getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(o,k)?o[k]:null},setItem:function(k,v){o[String(k)]=String(v);if(keep)save()},removeItem:function(k){delete o[String(k)];if(keep)save()},clear:function(){for(var k in o)delete o[k];if(keep)save()},key:function(i){return Object.keys(o)[i]||null}};Object.defineProperty(s,'length',{get:function(){return Object.keys(o).length}});return s}
var ok=true;try{window.localStorage.getItem('x')}catch(e){ok=false}
if(!ok){try{Object.defineProperty(window,'localStorage',{value:mk(D,true),configurable:true});Object.defineProperty(window,'sessionStorage',{value:mk(S,false),configurable:true})}catch(e){}}})();<\/script>`;
  const at = [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i].map(r => r.exec(src)).find(Boolean);
  return at ? src.slice(0, at.index + at[0].length) + shim + src.slice(at.index + at[0].length) : shim + src;
}
