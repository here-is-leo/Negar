/* ══════════════════════════════════════════════════════════════
   NegarPDF — Lazy PDF rendering module
   - PDFs kept as documents, never rasterized wholesale
   - Pages rendered on demand, cached per (pdfId, page, scale)
   - LRU eviction by byte budget (default 150 MB)
   - Persisted as raw buffers in IndexedDB, not localStorage
   ══════════════════════════════════════════════════════════════ */
(function(){
'use strict';

var PDF_CACHE_MAX_BYTES    = 150 * 1024 * 1024; // 150 MB
var PDF_SCALE_BUCKET       = 0.5;
var PDF_SCALE_CAP_LOW_ZOOM = 2;   // zoom < 1
var PDF_SCALE_CAP_MID_ZOOM = 3;   // 1 <= zoom < 2
var PDF_SCALE_CAP_HIGH     = 5;   // zoom >= 2
var MAX_PDF_FILE_BYTES     = 25 * 1024 * 1024;
var MAX_PDF_PAGES          = 2000;
var IDB_NAME               = 'negar-pdfs-v1';
var IDB_STORE              = 'pdfs';

// ─────────────── module state ───────────────
var bridge        = null;
var pdfRegistry   = {};        // pdfId -> { doc, buffer, pageCount, pageSizes, name }
var pdfPageCache  = new Map(); // "pdfId:page@scale" -> { bitmap, bytes, lastUsed }
var pdfCacheBytes = 0;
var pdfRenderQueue = [];       // [{ pdfId, pageNum, scale }]
var pdfRenderActive = false;
var idbPromise    = null;

// ─────────────── helpers ───────────────
function log(msg, e){ if (bridge) bridge.logger.warn(msg, e); }
function scheduleRender(){ if (bridge) bridge.scheduleRender(); }

function cacheKey(pdfId, pageNum, scale){
  return pdfId + ':' + pageNum + '@' + scale.toFixed(2);
}
function scaleFor(el){
  var v = bridge.getViewport();
  var dpr = bridge.getDpr();
  var deviceW = el.width * v.z * dpr;
  var raw = deviceW / (el.pageWidth || 612);
  var cap = v.z < 1 ? PDF_SCALE_CAP_LOW_ZOOM
          : v.z < 2 ? PDF_SCALE_CAP_MID_ZOOM
          :           PDF_SCALE_CAP_HIGH;
  var scale = Math.round(raw / PDF_SCALE_BUCKET) * PDF_SCALE_BUCKET;
  if (scale < 1) scale = 1;
  if (scale > cap) scale = cap;
  return scale;
}

// ─────────────── IndexedDB ───────────────
function ensureIDB(){
  if (idbPromise) return idbPromise;
  idbPromise = new Promise(function(resolve, reject){
    if (!('indexedDB' in window)) return reject(new Error('no idb'));
    var req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = function(){ req.result.createObjectStore(IDB_STORE); };
    req.onsuccess = function(){ resolve(req.result); };
    req.onerror  = function(){ reject(req.error); };
  });
  return idbPromise;
}
function idbPut(key, value){
  return ensureIDB().then(function(db){
    return new Promise(function(res, rej){
      var tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = res;
      tx.onerror = function(){ rej(tx.error); };
    });
  });
}
function idbGet(key){
  return ensureIDB().then(function(db){
    return new Promise(function(res, rej){
      var tx = db.transaction(IDB_STORE, 'readonly');
      var r = tx.objectStore(IDB_STORE).get(key);
      r.onsuccess = function(){ res(r.result || null); };
      r.onerror  = function(){ rej(r.error); };
    });
  });
}
function idbDelete(key){
  return ensureIDB().then(function(db){
    return new Promise(function(res, rej){
      var tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = res;
      tx.onerror = function(){ rej(tx.error); };
    });
  });
}

// ─────────────── LRU cache ───────────────
function cacheGet(pdfId, pageNum, scale){
  var e = pdfPageCache.get(cacheKey(pdfId, pageNum, scale));
  if (e) e.lastUsed = performance.now();
  return e;
}
function cachePut(pdfId, pageNum, scale, bitmap){
  var bytes = (bitmap.width || 0) * (bitmap.height || 0) * 4;
  var key = cacheKey(pdfId, pageNum, scale);
  var old = pdfPageCache.get(key);
  if (old){
    pdfCacheBytes -= old.bytes;
    closeBitmap(old.bitmap);
  }
  pdfPageCache.set(key, { bitmap: bitmap, bytes: bytes, lastUsed: performance.now() });
  pdfCacheBytes += bytes;
  while (pdfCacheBytes > PDF_CACHE_MAX_BYTES && pdfPageCache.size > 1){
    evictOldest();
  }
}
function evictOldest(){
  var oldestKey = null, oldestT = Infinity;
  pdfPageCache.forEach(function(v, k){
    if (v.lastUsed < oldestT){ oldestT = v.lastUsed; oldestKey = k; }
  });
  if (!oldestKey) return;
  var e = pdfPageCache.get(oldestKey);
  pdfCacheBytes -= e.bytes;
  closeBitmap(e.bitmap);
  pdfPageCache.delete(oldestKey);
}
function closeBitmap(bm){
  if (bm && typeof bm.close === 'function') try { bm.close(); } catch(_){}
}
function cacheClearDoc(pdfId){
  var prefix = pdfId + ':';
  var keys = [];
  pdfPageCache.forEach(function(_, k){ if (k.indexOf(prefix) === 0) keys.push(k); });
  for (var i = 0; i < keys.length; i++){
    var e = pdfPageCache.get(keys[i]);
    pdfCacheBytes -= e.bytes;
    closeBitmap(e.bitmap);
    pdfPageCache.delete(keys[i]);
  }
}

// ─────────────── render queue ───────────────
function enqueueRender(pdfId, pageNum, scale){
  for (var i = 0; i < pdfRenderQueue.length; i++){
    var j = pdfRenderQueue[i];
    if (j.pdfId === pdfId && j.pageNum === pageNum && j.scale === scale) return;
  }
  pdfRenderQueue.push({ pdfId: pdfId, pageNum: pageNum, scale: scale });
  pumpQueue();
}
function pumpQueue(){
  if (pdfRenderActive || !pdfRenderQueue.length) return;
  pdfRenderActive = true;
  var job = pdfRenderQueue.shift();
  renderPage(job.pdfId, job.pageNum, job.scale)
    .catch(function(e){ log('renderPage failed', e); })
    .then(function(){
      pdfRenderActive = false;
      scheduleRender();
      pumpQueue();
    });
}
function renderPage(pdfId, pageNum, scale){
  return Promise.resolve().then(function(){
    if (cacheGet(pdfId, pageNum, scale)) return;
    var entry = pdfRegistry[pdfId];
    if (!entry) return;

    return entry.doc.getPage(pageNum).then(function(page){
      if (!pdfRegistry[pdfId]) return;              // deleted during await
      if (cacheGet(pdfId, pageNum, scale)) return;  // rendered elsewhere
      var vp = page.getViewport({ scale: scale });
      var w = Math.ceil(vp.width);
      var h = Math.ceil(vp.height);

      var cvs, c2d, canTransfer = false;
      if (typeof OffscreenCanvas !== 'undefined'){
        cvs = new OffscreenCanvas(w, h);
        c2d = cvs.getContext('2d');
        canTransfer = typeof cvs.transferToImageBitmap === 'function';
      } else {
        cvs = document.createElement('canvas');
        cvs.width = w;
        cvs.height = h;
        c2d = cvs.getContext('2d');
      }

      return page.render({ canvasContext: c2d, viewport: vp }).promise.then(function(){
        var bitmap = canTransfer ? cvs.transferToImageBitmap() : cvs;
        cachePut(pdfId, pageNum, scale, bitmap);
      });
    });
  });
}

// ─────────────── drawing ───────────────
function drawPdfElement(el){
  if (!el.pdfId){ drawPlaceholder(el, '#CBD5E1'); return; }
  var entry = pdfRegistry[el.pdfId];
  if (!entry){ drawPlaceholder(el, '#FEE2E2'); return; }

  var scale = scaleFor(el);
  var hit = cacheGet(el.pdfId, el.pageNum, scale);
  if (hit && hit.bitmap){
    try {
      bridge.getCtx().drawImage(hit.bitmap, el.x, el.y, el.width, el.height);
    } catch(e){ log('drawImage failed', e); }
    return;
  }
  drawPlaceholder(el, '#E5E7EB');
  enqueueRender(el.pdfId, el.pageNum, scale);
}
function drawPlaceholder(el, color){
  var ctx = bridge.getCtx();
  var v = bridge.getViewport();
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(el.x, el.y, el.width, el.height);
  ctx.strokeStyle = 'rgba(0,0,0,.10)';
  ctx.lineWidth = 1 / v.z;
  ctx.strokeRect(el.x, el.y, el.width, el.height);
  var fs = Math.max(10, 14 / v.z);
  ctx.fillStyle = 'rgba(0,0,0,.4)';
  ctx.font = fs + 'px Vazirmatn, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('صفحه ' + el.pageNum, el.x + el.width / 2, el.y + el.height / 2);
  ctx.restore();
}

// ─────────────── import ───────────────
function importPdf(file){
  if (!window.pdfjsLib) return Promise.reject(new Error('pdfjs missing'));
  if (file.size > MAX_PDF_FILE_BYTES){
    bridge.toast('PDF بزرگ‌تر از ۲۵ مگابایت است.', true);
    return Promise.resolve([]);
  }
  var arrayBuf;
  return file.arrayBuffer().then(function(buf){
    arrayBuf = buf;
    // copy so pdf.js transfer doesn't consume our only copy
    return pdfjsLib.getDocument({ data: buf.slice(0) }).promise;
  }).then(function(doc){
    var pageCount = Math.min(doc.numPages, MAX_PDF_PAGES);
    var pdfId = bridge.uid();

    // Fetch page sizes as metadata only — no rendering here
    var promises = [];
    for (var n = 1; n <= pageCount; n++){
      (function(pn){
        promises.push(doc.getPage(pn).then(function(pg){
          var vp = pg.getViewport({ scale: 1 });
          return { page: pn, w: vp.width, h: vp.height };
        }).catch(function(){ return null; }));
      })(n);
    }

    return Promise.all(promises).then(function(sizes){
      var pageSizes = {};
      for (var i = 0; i < sizes.length; i++){
        if (sizes[i]) pageSizes[sizes[i].page] = { w: sizes[i].w, h: sizes[i].h };
      }

      pdfRegistry[pdfId] = {
        doc: doc,
        buffer: arrayBuf,
        pageCount: pageCount,
        pageSizes: pageSizes,
        name: file.name
      };

      idbPut(pdfId, arrayBuf).catch(function(e){ log('idbPut failed', e); });

      // Build element metadata for each page
      var first = pageSizes[1] || { w: 612, h: 792 };
      var displayW = Math.min(first.w, 800);
      var gap = 24;
      var startX = (-bridge.getViewport().x + 60) / bridge.getViewport().z;
      var cursorY = (-bridge.getViewport().y + 60) / bridge.getViewport().z;
      var newEls = [];

      for (var p = 1; p <= pageCount; p++){
        var sz = pageSizes[p] || first;
        var elW = displayW;
        var elH = displayW * (sz.h / sz.w);
        newEls.push({
          id: bridge.uid(),
          tool: 'pdf',
          pdfId: pdfId,
          pageNum: p,
          x: startX,
          y: cursorY,
          width: elW,
          height: elH,
          pageWidth: sz.w,
          pageHeight: sz.h,
          color: bridge.getColor(),
          opacity: 1,
          hidden: false,
          locked: false,
          isBackground: false
        });
        cursorY += elH + gap;
      }

      bridge.toast(pageCount + ' صفحه PDF اضافه شد');
      return newEls;
    });
  });
}

// ─────────────── restore from IDB ───────────────
function restoreAll(){
  var st = bridge.getState();
  if (!st || !st.elements) return Promise.resolve();

  var ids = {};
  for (var i = 0; i < st.elements.length; i++){
    if (st.elements[i].tool === 'pdf') ids[st.elements[i].pdfId] = true;
  }
  var keys = Object.keys(ids).filter(function(k){ return !pdfRegistry[k]; });
  if (!keys.length) return Promise.resolve();

  return Promise.all(keys.map(function(id){
    return idbGet(id).then(function(buf){
      if (!buf) return;
      return pdfjsLib.getDocument({ data: buf.slice(0) }).promise.then(function(doc){
        pdfRegistry[id] = {
          doc: doc, buffer: buf,
          pageCount: doc.numPages,
          pageSizes: {},
          name: '(restored)'
        };
      }).catch(function(e){ log('restore pdf doc failed ' + id, e); });
    }).catch(function(e){ log('idbGet failed ' + id, e); });
  })).then(function(){ scheduleRender(); });
}

// ─────────────── cleanup ───────────────
function cleanup(removeFromIDB){
  var st = bridge.getState();
  var inUse = {};
  for (var i = 0; i < st.elements.length; i++){
    if (st.elements[i].tool === 'pdf') inUse[st.elements[i].pdfId] = true;
  }
  Object.keys(pdfRegistry).forEach(function(id){
    if (!inUse[id]){
      cacheClearDoc(id);
      if (removeFromIDB){
        idbDelete(id).catch(function(){});
        delete pdfRegistry[id];
      }
    }
  });
}

// ─────────────── export ───────────────
function exportAll(scale){
  var st = bridge.getState();
  var tasks = [];
  var seen = {};
  for (var i = 0; i < st.elements.length; i++){
    var el = st.elements[i];
    if (el.tool !== 'pdf' || el.hidden) continue;
    if (!pdfRegistry[el.pdfId]) continue;
    var k = el.pdfId + ':' + el.pageNum;
    if (seen[k]) continue;
    seen[k] = true;
    tasks.push(renderPage(el.pdfId, el.pageNum, scale));
  }
  return Promise.all(tasks);
}
function exportBlobs(){
  var out = {};
  Object.keys(pdfRegistry).forEach(function(id){
    var reg = pdfRegistry[id];
    if (!reg.buffer) return;
    out[id] = {
      name: reg.name || 'doc.pdf',
      base64: arrayBufferToBase64(reg.buffer)
    };
  });
  return out;
}
function importBlobs(blobs){
  if (!blobs) return Promise.resolve();
  var ids = Object.keys(blobs);
  return Promise.all(ids.map(function(id){
    try {
      var buf = base64ToArrayBuffer(blobs[id].base64);
      return pdfjsLib.getDocument({ data: buf.slice(0) }).promise.then(function(doc){
        pdfRegistry[id] = {
          doc: doc, buffer: buf,
          pageCount: doc.numPages,
          pageSizes: {},
          name: blobs[id].name || '(imported)'
        };
        idbPut(id, buf).catch(function(){});
      });
    } catch(e){ log('importBlobs failed ' + id, e); return Promise.resolve(); }
  })).then(function(){ scheduleRender(); });
}

function arrayBufferToBase64(buffer){
  var bytes = new Uint8Array(buffer);
  var binary = '';
  var chunk = 0x8000;
  for (var i = 0; i < bytes.length; i += chunk){
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
function base64ToArrayBuffer(b64){
  var binary = atob(b64);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// ─────────────── sanitize / scale ───────────────
function sanitizePdfElement(el, out, num, RE_ID){
  if (typeof el.pdfId !== 'string' || !RE_ID.test(el.pdfId)) return null;
  out.pdfId      = el.pdfId;
  out.pageNum    = num(el.pageNum, 1, 1e6, 1);
  out.x          = num(el.x, -1e6, 1e6, 0);
  out.y          = num(el.y, -1e6, 1e6, 0);
  out.width      = num(el.width, 1, 20000, 100);
  out.height     = num(el.height, 1, 20000, 100);
  out.pageWidth  = num(el.pageWidth, 1, 100000, 612);
  out.pageHeight = num(el.pageHeight, 1, 100000, 792);
  return out;
}
function scalePdfElement(el, orig, ax, ay, sfx, sfy){
  el.x      = ax + (orig.x - ax) * sfx;
  el.y      = ay + (orig.y - ay) * sfy;
  el.width  = orig.width  * Math.abs(sfx);
  el.height = orig.height * Math.abs(sfy);
}

// ─────────────── public API ───────────────
window.NegarPDF = {
  init: function(cfg){
    bridge = cfg;
    ensureIDB().catch(function(){});
  },
  importPdf: importPdf,
  drawElement: drawPdfElement,
  sanitize: sanitizePdfElement,
  scale: scalePdfElement,
  restoreAll: restoreAll,
  cleanup: cleanup,
  exportAll: exportAll,
  exportBlobs: exportBlobs,
  importBlobs: importBlobs,
  getBounds: function(el){ return { x: el.x, y: el.y, w: el.width, h: el.height }; },
  isRegistered: function(id){ return !!pdfRegistry[id]; },
  hasAny: function(){
    var st = bridge && bridge.getState();
    if (!st) return false;
    for (var i = 0; i < st.elements.length; i++){
      if (st.elements[i].tool === 'pdf') return true;
    }
    return false;
  }
};

})();