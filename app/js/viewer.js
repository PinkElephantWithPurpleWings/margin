// Preview for drive files that aren't notebooks: pictures, text, audio/video, anything else.
// PDFs open straight into the writing editor (annotations live in a separate layer).
import { h, clear, fmtSize, fmtDate, extOf, downloadBlob } from './util.js';
import { icon } from './icons.js';
import { idx, idOf, getBlob, fileStreamUrl } from './store.js';
import { isImage, isPdf } from './importer.js';
import { pdfOf, renderPdfPage } from './pdfdoc.js';
import { fileIcon } from './drive.js';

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
  url(blob) { const u = URL.createObjectURL(blob); this.urls.push(u); return u; }
  destroy() { for (const u of this.urls) URL.revokeObjectURL(u); this.el.remove(); }
}
