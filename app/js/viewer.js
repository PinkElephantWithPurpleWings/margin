// Preview for drive files that aren't notebooks: pictures, text, audio/video, anything else.
// PDFs open straight into the writing editor (annotations live in a separate layer).
import { h, clear, fmtSize, fmtDate, extOf, downloadBlob, pickFiles } from './util.js';
import { toast, errSnack } from './ui.js';
import { icon } from './icons.js';
import { idx, idOf, getBlob, fileStreamUrl } from './store.js';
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
      else if (e === 'json' && await this.notesFile(f, body)) { /* a guide's notes: shown as a card */ }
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
  // scripts, but it can't see Margin, your notes or your sign-in. What it saves (pad handwriting, checked-off
  // answers) goes into Margin's synced database, so it shows up on every device, live.
  async html(f, body) {
    const fid = idOf(f._id);
    const src = await (await getBlob(f.cur)).text();
    const { loadState, saveState, onRemoteState, importGuideNotes } = await import('./pagestate.js');
    const state = await loadState(fid);
    body.classList.add('v-html');
    const frame = h('iframe.v-frame', { title: f.name, sandbox: 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads', allow: 'fullscreen; clipboard-write' });
    frame.src = this.url(new Blob([withBridge(src, state)], { type: 'text/html' }));
    const code = h('pre.v-text', src.length > 2e6 ? src.slice(0, 2e6) + '\n\n… (cut off)' : src);
    code.hidden = true;
    body.append(frame, code);
    // the page saves something
    this.onMsg = e => {
      const d = e.data;
      if (e.source !== frame.contentWindow || !d || d.margin !== 'save' || (d.ns !== 'db' && d.ns !== 'ls') || typeof d.key !== 'string' || d.key.length > 400) return;
      try { if (d.val !== undefined && JSON.stringify(d.val).length > 6e6) return; } catch (x) { return; }
      saveState(fid, d.ns, d.key, d.val).catch(err => console.warn('page save', err));
    };
    window.addEventListener('message', this.onMsg);
    // another device saved something: hand it to the page
    this.offRemote = onRemoteState(fid, (ns, key, val) => {
      if (frame.contentWindow) frame.contentWindow.postMessage({ margin: 'remote', ns, key, val }, '*');
    });
    const tog = h('button.btn.sm', { onclick: () => { const showCode = code.hidden; code.hidden = !showCode; frame.hidden = showCode; body.classList.toggle('v-html', !showCode); tog.textContent = showCode ? 'Show page' : 'Show code'; } }, 'Show code');
    this.el.querySelector('.ed-top .grow').after(tog);
    // notes saved by the same guide on claude.ai: its "Export notes for Margin" button makes a .json file
    const imp = h('button.btn.sm', { title: 'Bring in notes you wrote in this guide on claude.ai (the .json file from its Export notes for Margin button)', onclick: async () => {
      const [file] = await pickFiles({ accept: '.json,application/json', multiple: false });
      if (!file) return;
      try {
        let j; try { j = JSON.parse(await file.text()); } catch (x) { throw new Error('That isn’t a notes file from a study guide.'); }
        const r = await importGuideNotes(fid, j);
        toast(r.strokes ? `Added ${r.strokes} stroke${r.strokes === 1 ? '' : 's'} to ${r.pads} pad${r.pads === 1 ? '' : 's'}. Your Margin notes are kept.` : 'Nothing new in that file: you already have all of it', 3500);
        if (r.strokes) setTimeout(() => this.app.route(), 400);
      } catch (err) { errSnack(err); }
    } }, 'Import notes');
    tog.after(imp);
  }
  // a study guide's exported notes: not something to read, so offer to put them into the guide
  async notesFile(f, body) {
    const P = await import('./pagestate.js');
    const j = await P.readNotesFile(idOf(f._id)); if (!j) return false;
    const g = await P.guideFor(j);
    const pads = new Set((j.docs || []).filter(d => d && d.id && !String(d.id).includes('~')).map(d => d.id));
    const go = async () => {
      btn.disabled = true; btn.textContent = 'Adding…';
      try {
        const r = await P.absorbNotesFile(idOf(f._id));
        toast(r && r.strokes ? `Added ${r.strokes} stroke${r.strokes === 1 ? '' : 's'}. Your Margin notes are kept.` : 'You already had all of these notes');
        location.hash = '#/file/' + idOf(g._id);
      } catch (err) { errSnack(err); btn.disabled = false; btn.textContent = 'Add to the guide'; }
    };
    const btn = h('button.btn.primary', { onclick: go }, 'Add to the guide');
    body.append(h('div.empty.notes-card',
      h('h3', 'Notes from “' + (j.title || 'a study guide') + '”'),
      h('p', pads.size ? `Handwriting from ${pads.size} writing pad${pads.size === 1 ? '' : 's'}, saved on claude.ai.` : 'Saved on claude.ai.'),
      g ? h('p', 'Goes into ', h('b', g.name), '. Anything you already wrote there in Margin stays.') : h('p', 'The guide it belongs to isn’t in Margin yet. Add the guide, then open this again.'),
      g ? btn : null));
    return true;
  }
  url(blob) { const u = URL.createObjectURL(blob); this.urls.push(u); return u; }
  destroy() { if (this.onMsg) window.removeEventListener('message', this.onMsg); if (this.offRemote) this.offRemote(); for (const u of this.urls) URL.revokeObjectURL(u); this.el.remove(); }
}

// The locked frame has no storage of its own. This gives the page stand-ins that start with everything it
// saved before (on any device) and send each change to Margin:
//  - localStorage
//  - window.claude.use('db' | 'user'), the notes database Claude-made pages use (study-guide pads sync
//    through it, with live updates from other devices)
function withBridge(src, state) {
  const json = JSON.stringify(state).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const shim = `<script>(function(){
var M=${json},L=[];
function post(m){try{parent.postMessage(m,'*')}catch(e){}}
function cp(v){return v===undefined?undefined:JSON.parse(JSON.stringify(v))}
function mkLS(o,keep){var s={getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(o,k)?o[k]:null},
 setItem:function(k,v){k=String(k);v=String(v);o[k]=v;if(keep)post({margin:'save',ns:'ls',key:k,val:v})},
 removeItem:function(k){k=String(k);delete o[k];if(keep)post({margin:'save',ns:'ls',key:k})},
 clear:function(){for(var k in o){delete o[k];if(keep)post({margin:'save',ns:'ls',key:k})}},
 key:function(i){return Object.keys(o)[i]||null}};Object.defineProperty(s,'length',{get:function(){return Object.keys(o).length}});return s}
// always: Chrome blocks storage in the locked frame, but Safari (iPad) quietly gives it a throwaway one that is
// wiped when the page closes, so notes saved there were lost
try{Object.defineProperty(window,'localStorage',{value:mkLS(M.ls,true),configurable:true})}catch(e){}
try{Object.defineProperty(window,'sessionStorage',{value:mkLS({},false),configurable:true})}catch(e){}
function col(path){var pre=String(path).replace(/\\/+$/,'')+'/';
 function list(){var out=[];for(var k in M.db){if(k.indexOf(pre)===0&&k.slice(pre.length).indexOf('/')<0){(function(id,v){out.push({id:id,exists:true,data:function(){return cp(v)}})})(k.slice(pre.length),M.db[k])}}return out}
 function snap(){var d=list();return {docs:d,size:d.length,empty:!d.length,forEach:function(f){d.forEach(f)},metadata:{fromCache:false,hasPendingWrites:false}}}
 return {path:pre.slice(0,-1),
  doc:function(id){var key=pre+id;return {id:id,
   set:function(v){M.db[key]=cp(v);post({margin:'save',ns:'db',key:key,val:M.db[key]});fire(pre);return Promise.resolve()},
   update:function(v){var o=Object.assign({},M.db[key]||{},v);return this.set(o)},
   delete:function(){delete M.db[key];post({margin:'save',ns:'db',key:key});fire(pre);return Promise.resolve()},
   get:function(){var v=M.db[key];return Promise.resolve({id:id,exists:v!==undefined,data:function(){return cp(v)}})}}},
  get:function(){return Promise.resolve(snap())},
  onSnapshot:function(cb,err){var l={pre:pre,cb:function(){try{cb(snap())}catch(e){}}};L.push(l);setTimeout(l.cb,0);return function(){var i=L.indexOf(l);if(i>=0)L.splice(i,1)}}}}
var T={};function fire(pre){clearTimeout(T[pre]);T[pre]=setTimeout(function(){L.forEach(function(l){if(l.pre===pre)l.cb()})},0)}
window.addEventListener('message',function(e){var d=e.data;if(e.source!==parent||!d||d.margin!=='remote')return;
 var o=d.ns==='db'?M.db:d.ns==='ls'?M.ls:null;if(!o)return;if(d.val===undefined)delete o[d.key];else o[d.key]=d.val;
 if(d.ns==='db'){var i=d.key.lastIndexOf('/');fire(d.key.slice(0,i+1))}});
var api={db:{collection:col,doc:function(p){var i=String(p).lastIndexOf('/');return col(p.slice(0,i)).doc(p.slice(i+1))}},
 user:{id:function(){return 'me'},name:function(){return 'You'}}};
window.claude=window.claude||{use:function(n){return Promise.resolve(api[n]||null)}};
})();<\/script>`;
  const at = [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i].map(r => r.exec(src)).find(Boolean);
  return at ? src.slice(0, at.index + at[0].length) + shim + src.slice(at.index + at[0].length) : shim + src;
}
