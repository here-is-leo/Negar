
(function(){
'use strict';

// ═════════════════════════════════════════════════════════
// APP VERSION
// ═════════════════════════════════════════════════════════
var APP_VERSION = '1.4.2';

// ═════════════════════════════════════════════════════════
// LOGGER
// ═════════════════════════════════════════════════════════
var logger = {
  error: function(msg, err){ console.error('[Negar]', msg, err || ''); },
  warn: function(msg, err){ console.warn('[Negar]', msg, err || ''); },
  info: function(msg){ console.log('[Negar]', msg); }
};

// ═════════════════════════════════════════════════════════
// SECURE RANDOM ID
// ═════════════════════════════════════════════════════════
function secureId(bytes){
  bytes = bytes || 16;
  var a = new Uint8Array(bytes);
  if (window.crypto && crypto.getRandomValues){
    crypto.getRandomValues(a);
  } else {
    for (var i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256);
  }
  var out = '';
  for (var j = 0; j < a.length; j++){
    out += (a[j] < 16 ? '0' : '') + a[j].toString(16);
  }
  return out;
}
function uid(){ return secureId(8); }

// ═════════════════════════════════════════════════════════
// VALIDATION PRIMITIVES
// ═════════════════════════════════════════════════════════
var RE_ID       = /^[A-Za-z0-9_-]{1,32}$/;
var RE_CLIENT   = /^c_[a-f0-9]{16,40}$/;
var RE_TOKEN    = /^[a-f0-9]{16,64}$/;
var RE_ROOM     = /^negar-[a-z0-9]{6,32}$/;
var RE_COLOR    = /^(#[0-9a-fA-F]{3,8}|none|transparent)$/;
var RE_DATA_IMG = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,[A-Za-z0-9+/=]+$/i;
var RE_PATH     = /^[MLQCZHVmlqczhv0-9 ,.\-]{1,8000}$/;

var MAX_IMPORT_ELEMENTS  = 10000;
var MAX_IMAGE_SRC_LENGTH = 8 * 1024 * 1024;
var MAX_IMAGE_FILE_BYTES = 8 * 1024 * 1024;
var MAX_PDF_FILE_BYTES = 25 * 1024 * 1024;
var MAX_TEXT_LEN         = 5000;
var MAX_POINTS           = 20000;
var MAX_PATH_LEN         = 8000;
var MAX_MESSAGE_BYTES    = 5 * 1024 * 1024;
var MAX_MSG_RATE_PER_SEC = 60;
var STORAGE_SAVE_DEBOUNCE = 800;
var HISTORY_DEBOUNCE_FOR_DRAG = 350;

function num(v, lo, hi, fallback){
  var n = Number(v);
  if (!isFinite(n)) return fallback;
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}
function isPlainObject(o){
  return o && typeof o === 'object' && !Array.isArray(o);
}
function validColor(c){ return typeof c === 'string' && RE_COLOR.test(c); }

// ═════════════════════════════════════════════════════════
// SETUP
// ═════════════════════════════════════════════════════════
var canvas = document.getElementById('canvas');
var ctx = canvas.getContext('2d');
var dpr = 1;

var SAVE_KEY = 'canvas-elements-v1';
var CLIP_KEY = 'canvas-clipboard-v1';
var RECENT_COLORS_KEY = 'negar-recent-colors';
var VIEWPORT_KEY = 'negar-viewport';

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

function resize(){
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  var w = window.innerWidth;
  var h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  scheduleRender();
}
window.addEventListener('resize', resize);

// ═════════════════════════════════════════════════════════
// PEN STYLES
// ═════════════════════════════════════════════════════════
var PEN_STYLES = {
  ballpoint: { baseMultiplier: 1.2, velocityInfluence: 0.15, minRatio: 0.85, speedThreshold: 40, taperLength: 2 },
  brush:     { baseMultiplier: 1.6, velocityInfluence: 0.55, minRatio: 0.40, speedThreshold: 20, taperLength: 6 },
  marker:    { baseMultiplier: 1.5, velocityInfluence: 0.00, minRatio: 1.00, speedThreshold: 999, taperLength: 0 }
};

// ═════════════════════════════════════════════════════════
// STATE
// ═════════════════════════════════════════════════════════
var state = {
  tool: 'pen',
  color: '#18181B',
  fill: 'none',
  width: 4,
  opacity: 1,
  penStyle: 'ballpoint',
  textFontSize: 20,
  textBold: false,
  textItalic: false,
  elements: [],
  current: null,
  last: null,
  history: [],
  histIdx: -1,
  selected: {},
  previewSelected: {},
  hoveredId: null,
  dragging: null,
  space: false,
  gridVisible: true,
  clipboard: [],
  viewport: { x: 0, y: 0, z: 1 },
  usePressure: true
};

// Safe parse of pressure setting
try {
  var _p = localStorage.getItem('negar-pressure');
  if (_p === 'true') state.usePressure = true;
  else if (_p === 'false') state.usePressure = false;
  else if (_p) state.usePressure = !!JSON.parse(_p);
} catch(e){ state.usePressure = true; }

document.body.dataset.tool = state.tool;
var brandLogo = document.querySelector('.brand-badge__mark');
if (brandLogo) brandLogo.addEventListener('error', function(){ brandLogo.hidden = true; });

var imageCache = {};
var recentColors = [];
try { recentColors = JSON.parse(localStorage.getItem(RECENT_COLORS_KEY) || '[]'); } catch(e){ recentColors = []; }
if (!Array.isArray(recentColors)) recentColors = [];

// ═════════════════════════════════════════════════════════
// ELEMENT SANITIZATION
// ═════════════════════════════════════════════════════════
var ALLOWED_TOOLS = ['pen','highlighter','line','arrow','rect','ellipse','text','image','stencil','pdf',
  'triangle','right-triangle','parallelogram','trapezoid','rhombus','pentagon','hexagon','octagon','star',
  'right-angle','coordinate-axes','number-line'];

function validateElement(el){
  if (!isPlainObject(el)) return false;
  if (ALLOWED_TOOLS.indexOf(el.tool) === -1) return false;
  return true;
}

function sanitizeElement(el){
  if (!validateElement(el)) return null;
  if (typeof el.id !== 'string' || !RE_ID.test(el.id)) return null;

  var out = {
    id: el.id,
    tool: el.tool,
    color: validColor(el.color) ? el.color : '#18181B',
    fill: validColor(el.fill) ? el.fill : 'none',
    width: num(el.width, 1, 64, 4),
    opacity: num(el.opacity, 0.05, 1, 1),
    hidden: !!el.hidden,
    locked: !!el.locked,
    isBackground: !!el.isBackground
  };
  if (typeof el.groupId === 'string' && RE_ID.test(el.groupId)) out.groupId = el.groupId;
  if (typeof el.penStyle === 'string' && PEN_STYLES[el.penStyle]) out.penStyle = el.penStyle;

  if (el.tool === 'image'){
    if (typeof el.src !== 'string') return null;
    if (el.src.length > MAX_IMAGE_SRC_LENGTH) return null;
    if (!RE_DATA_IMG.test(el.src)) return null;
    out.src = el.src;
    out.x = num(el.x, -1e6, 1e6, 0);
    out.y = num(el.y, -1e6, 1e6, 0);
    out.width = num(el.width, 1, 20000, 100);
    out.height = num(el.height, 1, 20000, 100);
  } else if (el.tool === 'stencil'){
    if (typeof el.path !== 'string' || el.path.length > MAX_PATH_LEN) return null;
    if (!RE_PATH.test(el.path)) return null;
    out.path = el.path;
    out.x = num(el.x, -1e6, 1e6, 0);
    out.y = num(el.y, -1e6, 1e6, 0);
    out.w = num(el.w, 1, 1e5, 100);
    out.h = num(el.h, 1, 1e5, 100);
    out.baseW = num(el.baseW, 1, 1e4, 100);
    out.baseH = num(el.baseH, 1, 1e4, 100);
  } else if (el.tool === 'pdf'){
    if (!window.NegarPDF || !window.NegarPDF.sanitize(el, out, num, RE_ID)) return null;
  } else if (el.tool === 'text'){
    out.text = (typeof el.text === 'string' ? el.text : '').slice(0, MAX_TEXT_LEN);
    out.fontSize = num(el.fontSize, 8, 200, 20);
    out.bold = !!el.bold;
    out.italic = !!el.italic;
    out.x = num(el.x, -1e6, 1e6, 0);
    out.y = num(el.y, -1e6, 1e6, 0);
  } else if (el.points && Array.isArray(el.points)){
    var src = el.points.slice(0, MAX_POINTS);
    var pts = [];
    for (var i = 0; i < src.length; i++){
      var p = src[i];
      if (!isPlainObject(p)) continue;
      pts.push({
        x: num(p.x, -1e6, 1e6, 0),
        y: num(p.y, -1e6, 1e6, 0),
        p: num(p.p, 0, 1, 0.5)
      });
    }
    if (pts.length === 0) return null;
    out.points = pts;
    if (el.usePressure) out.usePressure = true;
  } else {
    out.x1 = num(el.x1, -1e6, 1e6, 0);
    out.y1 = num(el.y1, -1e6, 1e6, 0);
    out.x2 = num(el.x2, -1e6, 1e6, 0);
    out.y2 = num(el.y2, -1e6, 1e6, 0);
  }

  return out;
}

function sanitizeElementsList(list){
  if (!Array.isArray(list)) return [];
  var out = [];
  var limit = Math.min(list.length, MAX_IMPORT_ELEMENTS);
  for (var i = 0; i < limit; i++){
    var clean = sanitizeElement(list[i]);
    if (clean) out.push(clean);
  }
  return out;
}

// ═════════════════════════════════════════════════════════
// RENDER SCHEDULING
// ═════════════════════════════════════════════════════════
var _renderPending = false;
function scheduleRender(){
  if (_renderPending) return;
  _renderPending = true;
  requestAnimationFrame(function(){
    _renderPending = false;
    _renderNow();
  });
}
function render(){ scheduleRender(); }

// ═════════════════════════════════════════════════════════
// AUTO-SAVE / LOAD
// ═════════════════════════════════════════════════════════
var saveDotTimer = null;
var saveIndicatorEl = document.getElementById('save-dot');
var _storageSaveTimer = null;
var _storageHasError = false;

function flashSaveDot(){
  if (!saveIndicatorEl) return;
  saveIndicatorEl.classList.toggle('error', _storageHasError);
  saveIndicatorEl.classList.add('show');
  clearTimeout(saveDotTimer);
  saveDotTimer = setTimeout(function(){
    saveIndicatorEl.classList.remove('show');
  }, 900);
}

function saveToStorage(){
  clearTimeout(_storageSaveTimer);
  _storageSaveTimer = setTimeout(_doSaveToStorage, STORAGE_SAVE_DEBOUNCE);
}

function _doSaveToStorage(){
  try {
    var toSave = state.elements.map(function(el){
      var c = Object.assign({}, el);
      delete c._img;
      return c;
    });
    localStorage.setItem(SAVE_KEY, JSON.stringify(toSave));
    try { localStorage.setItem(VIEWPORT_KEY, JSON.stringify(state.viewport)); } catch(e){}
    _storageHasError = false;
    flashSaveDot();
  } catch(e){
    _storageHasError = true;
    var isQuota = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014);
    if (isQuota){
      toast('⚠️ حافظه مرورگر پر شده — بوم ذخیره نشد. از «ذخیره .negar» استفاده کن.', true);
      logger.error('Storage quota exceeded');
    } else {
      logger.error('Save failed:', e);
    }
    flashSaveDot();
  }
}

function loadFromStorage(){
  try {
    var data = localStorage.getItem(SAVE_KEY);
    if (!data) return false;
    var els = JSON.parse(data);
    if (!Array.isArray(els) || els.length === 0) return false;
    els = sanitizeElementsList(els);
    if (els.length === 0) return false;
    for (var i = 0; i < els.length; i++){
      if (!els[i].id) els[i].id = uid();
      if (els[i].tool === 'image' && els[i].src){
        var img = new Image();
        img.src = els[i].src;
        imageCache[els[i].id] = img;
        img.onload = function(){ scheduleRender(); };
      }
    }
    state.elements = els;
    // PDF bytes live in IndexedDB; restore their document handles asynchronously.
    if (window.NegarPDF) window.NegarPDF.restoreAll().catch(function(e){
      logger.warn('PDF restore failed', e);
    });
    try {
      var vp = JSON.parse(localStorage.getItem(VIEWPORT_KEY) || 'null');
      if (vp && typeof vp.x === 'number' && typeof vp.y === 'number' && typeof vp.z === 'number'){
        state.viewport = {
          x: num(vp.x, -1e7, 1e7, 0),
          y: num(vp.y, -1e7, 1e7, 0),
          z: num(vp.z, 0.1, 5, 1)
        };
      }
    } catch(e){}
    return true;
  } catch(e){
    logger.error('Load failed', e);
    return false;
  }
}

// ═════════════════════════════════════════════════════════
// VIEWPORT
// ═════════════════════════════════════════════════════════
function toWorld(sx, sy){
  var r = canvas.getBoundingClientRect();
  var x = sx - r.left;
  var y = sy - r.top;
  return {
    x: (x - state.viewport.x) / state.viewport.z,
    y: (y - state.viewport.y) / state.viewport.z
  };
}

function updateZoomBadge(){
  var v = document.getElementById('zoom-value');
  if (v) v.textContent = Math.round(state.viewport.z * 100) + '%';
}

function updateStageBg(){
  var stage = document.getElementById('stage');
  stage.style.backgroundPosition = state.viewport.x + 'px ' + state.viewport.y + 'px';
  stage.style.backgroundSize = (24 * state.viewport.z) + 'px ' + (24 * state.viewport.z) + 'px';
}

// ═════════════════════════════════════════════════════════
// RENDER
// ═════════════════════════════════════════════════════════
function _renderNow(){
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(state.viewport.x, state.viewport.y);
  ctx.scale(state.viewport.z, state.viewport.z);

  var W = canvas.width / dpr;
  var H = canvas.height / dpr;
  var v = state.viewport;

  function isVisible(el){
    var b = elementBounds(el);
    var sx = b.x * v.z + v.x;
    var sy = b.y * v.z + v.y;
    var sw = b.w * v.z;
    var sh = b.h * v.z;
    var pad = 60;
    return !(sx + sw < -pad || sy + sh < -pad || sx > W + pad || sy > H + pad);
  }

  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (el.isBackground && !el.hidden && isVisible(el)) drawElement(el);
  }
  for (var j = 0; j < state.elements.length; j++){
    var el2 = state.elements[j];
    if (!el2.isBackground && !el2.hidden && isVisible(el2)) drawElement(el2);
  }
  if (state.current) drawElement(state.current);

  if (state.hoveredId){
    var h = findById(state.hoveredId);
    if (h && !h.hidden) drawHoverHighlight(h, '#EF4444');
  }

  for (var pid in state.previewSelected){
    if (state.previewSelected[pid]){
      var pel = findById(pid);
      if (pel && !pel.hidden) drawHoverHighlight(pel, '#6366F1');
    }
  }

  ctx.restore();

  if (hasSelection()) drawSelectionBox();

  if (state.dragging && state.dragging.type === 'marquee'){
    drawMarquee();
  }
}

function findById(id){
  for (var i = 0; i < state.elements.length; i++){
    if (state.elements[i].id === id) return state.elements[i];
  }
  return null;
}

function hasSelection(){
  for (var k in state.selected) if (state.selected[k]) return true;
  return false;
}

function selectedIds(){
  var arr = [];
  for (var k in state.selected) if (state.selected[k]) arr.push(k);
  return arr;
}

function drawElement(el){
  if (el.hidden) return;
  try {
    ctx.globalAlpha = (el.opacity != null ? el.opacity : 1);
    ctx.globalCompositeOperation = 'source-over';

    if (el.tool === 'highlighter'){
      ctx.globalAlpha *= 0.4;
      ctx.globalCompositeOperation = 'multiply';
    }

    if (el.tool === 'pdf'){
      if (window.NegarPDF) window.NegarPDF.drawElement(el);
    } else if (el.tool === 'image'){
      drawImageElement(el);
    } else if (el.tool === 'stencil'){
      drawStencilElement(el);
    } else if (el.points){
      drawFreehand(el);
    } else if (el.tool === 'text'){
      drawText(el);
    } else {
      drawShape(el);
    }
  } catch(e){
    logger.warn('drawElement failed for ' + el.id, e);
  } finally {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  if (el.locked){
    try {
      var b = elementBounds(el);
      var sz = 14 / state.viewport.z;
      var pad = 4 / state.viewport.z;
      ctx.save();
      ctx.fillStyle = 'rgba(239,68,68,0.85)';
      ctx.beginPath();
      ctx.arc(b.x + b.w - pad, b.y + pad, sz * 0.7, 0, Math.PI*2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold ' + (sz) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔒', b.x + b.w - pad, b.y + pad + 1);
      ctx.restore();
    } catch(e){}
  }
}

function drawImageElement(el){
  var img = imageCache[el.id];
  if (!img || !img.complete){
    img = new Image();
    img.src = el.src;
    imageCache[el.id] = img;
    img.onload = function(){ scheduleRender(); };
    return;
  }
  try { ctx.drawImage(img, el.x, el.y, el.width, el.height); }
  catch(e){ logger.warn('drawImage failed'); }
}

function drawStencilElement(el){
  try {
    var p = new Path2D(el.path);
    var sx = el.w / el.baseW;
    var sy = el.h / el.baseH;
    var avgS = (Math.abs(sx) + Math.abs(sy)) / 2 || 1;
    ctx.save();
    ctx.translate(el.x, el.y);
    ctx.scale(sx, sy);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = (el.width || 4) / avgS;
    if (el.fill && el.fill !== 'none'){
      ctx.fillStyle = el.fill;
      ctx.fill(p);
    }
    ctx.strokeStyle = el.color;
    ctx.stroke(p);
    ctx.restore();
  } catch(e){ logger.warn('drawStencil failed'); }
}

// ═════════════════════════════════════════════════════════
// FREEHAND
// ═════════════════════════════════════════════════════════
function drawFreehand(el){
  var pts = el.points;
  if (!pts || pts.length === 0) return;

  var styleConf = PEN_STYLES[el.penStyle || 'ballpoint'];
  var baseW = el.width * (el.tool === 'highlighter' ? 3.5 : styleConf.baseMultiplier);

  if (pts.length === 1){
    ctx.fillStyle = el.color;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, baseW / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  var i, pass;

  var stream = 0.62;
  var sp = [{ x: pts[0].x, y: pts[0].y }];
  for (i = 1; i < pts.length; i++){
    var prev = sp[sp.length - 1];
    sp.push({
      x: prev.x + (pts[i].x - prev.x) * (1 - stream),
      y: prev.y + (pts[i].y - prev.y) * (1 - stream)
    });
  }

  var path = [sp[0]];
  for (i = 1; i < sp.length; i++){
    var lp = path[path.length - 1];
    var dx = sp[i].x - lp.x;
    var dy = sp[i].y - lp.y;
    if (dx * dx + dy * dy > 3) path.push(sp[i]);
  }
  if (path.length < 2) path.push(sp[sp.length - 1]);
  if (path.length < 2) return;

  for (pass = 0; pass < 3; pass++){
    var next = [path[0]];
    for (i = 0; i < path.length - 1; i++){
      var p0 = path[i], p1 = path[i + 1];
      next.push({ x: p0.x * 0.75 + p1.x * 0.25, y: p0.y * 0.75 + p1.y * 0.25 });
      next.push({ x: p0.x * 0.25 + p1.x * 0.75, y: p0.y * 0.25 + p1.y * 0.75 });
    }
    next.push(path[path.length - 1]);
    path = next;
  }

  var n = path.length;
  if (n < 2) return;

  var vel = new Array(n);
  for (i = 0; i < n; i++){
    var a = path[Math.max(0, i - 2)];
    var b = path[Math.min(n - 1, i + 2)];
    vel[i] = Math.hypot(b.x - a.x, b.y - a.y) / 4;
  }
  for (pass = 0; pass < 6; pass++){
    for (i = 1; i < n - 1; i++) vel[i] = (vel[i - 1] + vel[i] * 2 + vel[i + 1]) / 4;
  }

  var minW = baseW * styleConf.minRatio;
  var maxW = baseW;
  var speedMax = styleConf.speedThreshold;
  var widths = new Array(n);
  for (i = 0; i < n; i++){
    var tt = Math.min(vel[i] / speedMax, 1);
    var eased = tt * tt * (3 - 2 * tt);
    eased = eased * styleConf.velocityInfluence;
    widths[i] = maxW - (maxW - minW) * eased;
  }
  for (pass = 0; pass < 6; pass++){
    for (i = 1; i < n - 1; i++) widths[i] = (widths[i - 1] + widths[i] * 2 + widths[i + 1]) / 4;
  }

  var taper = Math.min(styleConf.taperLength * 3, Math.floor(n / 5));
  for (i = 0; i < taper; i++){
    var t = i / taper;
    var f = Math.sin(t * Math.PI / 2);
    widths[i] *= f;
    widths[n - 1 - i] *= f;
  }

  if (el.usePressure && state.usePressure){
    for (i = 0; i < n; i++){
      var srcIdx = Math.floor((i / Math.max(n - 1, 1)) * (pts.length - 1));
      var press = (pts[srcIdx] && pts[srcIdx].p != null) ? pts[srcIdx].p : 0.5;
      var pF = 0.35 + 0.65 * Math.min(1, Math.max(0.1, press));
      widths[i] *= pF;
    }
  }

  for (i = 0; i < n; i++) widths[i] = Math.max(widths[i], 0.5);

  var left = new Array(n), right = new Array(n);
  for (i = 0; i < n; i++){
    var pa = path[Math.max(0, i - 1)];
    var pb = path[Math.min(n - 1, i + 1)];
    var tx = pb.x - pa.x, ty = pb.y - pa.y;
    var len = Math.hypot(tx, ty) || 1;
    var nx = -ty / len, ny = tx / len;
    var hw = widths[i] / 2;
    left[i]  = { x: path[i].x + nx * hw, y: path[i].y + ny * hw };
    right[i] = { x: path[i].x - nx * hw, y: path[i].y - ny * hw };
  }
  for (pass = 0; pass < 3; pass++){
    for (i = 1; i < n - 1; i++){
      left[i] = {
        x: (left[i - 1].x + left[i].x * 2 + left[i + 1].x) / 4,
        y: (left[i - 1].y + left[i].y * 2 + left[i + 1].y) / 4
      };
      right[i] = {
        x: (right[i - 1].x + right[i].x * 2 + right[i + 1].x) / 4,
        y: (right[i - 1].y + right[i].y * 2 + right[i + 1].y) / 4
      };
    }
  }

  ctx.fillStyle = el.color;
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (i = 1; i < n - 1; i++){
    var mx = (left[i].x + left[i + 1].x) / 2;
    var my = (left[i].y + left[i + 1].y) / 2;
    ctx.quadraticCurveTo(left[i].x, left[i].y, mx, my);
  }
  ctx.lineTo(left[n - 1].x, left[n - 1].y);
  for (i = n - 1; i > 1; i--){
    var mx2 = (right[i].x + right[i - 1].x) / 2;
    var my2 = (right[i].y + right[i - 1].y) / 2;
    ctx.quadraticCurveTo(right[i].x, right[i].y, mx2, my2);
  }
  ctx.lineTo(right[0].x, right[0].y);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.arc(path[0].x, path[0].y, Math.max(widths[0] / 2, 0.3), 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(path[n - 1].x, path[n - 1].y, Math.max(widths[n - 1] / 2, 0.3), 0, Math.PI * 2);
  ctx.fill();
}

// ═════════════════════════════════════════════════════════
// SHAPES
// ═════════════════════════════════════════════════════════
var MATH_SHAPE_IDS = [
  'triangle','right-triangle','parallelogram','trapezoid','rhombus',
  'pentagon','hexagon','octagon','star','right-angle','coordinate-axes','number-line'
];
function isMathShape(tool){ return MATH_SHAPE_IDS.indexOf(tool) !== -1; }

function mathRegularPoly(cx, cy, rx, ry, count, rotation){
  var pts = [];
  for (var i = 0; i < count; i++){
    var a = rotation + i * Math.PI * 2 / count;
    pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return pts;
}

function mathPolygonPoints(tool, x1, y1, x2, y2){
  var bx = Math.min(x1, x2), by = Math.min(y1, y2);
  var bw = Math.abs(x2 - x1), bh = Math.abs(y2 - y1);
  var cx = bx + bw / 2, cy = by + bh / 2;
  switch(tool){
    case 'triangle': return [{x:cx,y:by},{x:bx+bw,y:by+bh},{x:bx,y:by+bh}];
    case 'right-triangle': return [{x:bx,y:by},{x:bx,y:by+bh},{x:bx+bw,y:by+bh}];
    case 'parallelogram': {
      var skew = bw * 0.22;
      return [{x:bx+skew,y:by},{x:bx+bw,y:by},{x:bx+bw-skew,y:by+bh},{x:bx,y:by+bh}];
    }
    case 'trapezoid': return [{x:bx+bw*.2,y:by},{x:bx+bw*.8,y:by},{x:bx+bw,y:by+bh},{x:bx,y:by+bh}];
    case 'rhombus': return [{x:cx,y:by},{x:bx+bw,y:cy},{x:cx,y:by+bh},{x:bx,y:cy}];
    case 'pentagon': return mathRegularPoly(cx,cy,bw/2,bh/2,5,-Math.PI/2);
    case 'hexagon': return mathRegularPoly(cx,cy,bw/2,bh/2,6,-Math.PI/2);
    case 'octagon': return mathRegularPoly(cx,cy,bw/2,bh/2,8,-Math.PI/2+Math.PI/8);
    case 'star': {
      var star=[];
      for(var j=0;j<10;j++){
        var a=-Math.PI/2+j*Math.PI/5, r=(j%2===0)?1:0.382;
        star.push({x:cx+Math.cos(a)*bw/2*r,y:cy+Math.sin(a)*bh/2*r});
      }
      return star;
    }
    case 'right-angle': {
      var s=Math.min(bw,bh)*0.5;
      return [{x:bx,y:by+bh-s},{x:bx,y:by+bh},{x:bx+s,y:by+bh}];
    }
  }
  return [];
}

function drawMathAxis(el, numberLine){
  var bx=Math.min(el.x1,el.x2), by=Math.min(el.y1,el.y2);
  var bw=Math.abs(el.x2-el.x1), bh=Math.abs(el.y2-el.y1);
  var cx=bx+bw/2, cy=by+bh/2;
  var lineW=Math.max(1,el.width*.5), arrow=Math.max(6,Math.min(14,el.width*3));
  var tick=Math.max(3,el.width*1.5);
  ctx.save();
  ctx.strokeStyle=el.color; ctx.fillStyle=el.color; ctx.lineWidth=lineW;
  ctx.lineCap='round'; ctx.lineJoin='round';
  function line(x1,y1,x2,y2){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();}
  function arrowHead(x,y,angle){
    ctx.beginPath();
    ctx.moveTo(x-arrow*Math.cos(angle-Math.PI/6),y-arrow*Math.sin(angle-Math.PI/6));
    ctx.lineTo(x,y);
    ctx.lineTo(x-arrow*Math.cos(angle+Math.PI/6),y-arrow*Math.sin(angle+Math.PI/6));
    ctx.stroke();
  }
  if(numberLine){
    line(bx,cy,bx+bw,cy); arrowHead(bx+bw,cy,0);
    var count=10, step=bw/(count+1), tickLen=Math.min(Math.max(5,bh*.22),14);
    var fs=Math.min(16,Math.max(10,bh*.18));
    ctx.font='500 '+fs+'px Vazirmatn, system-ui, sans-serif';
    ctx.textAlign='center'; ctx.textBaseline='top'; ctx.direction='ltr';
    for(var i=1;i<=count;i++){
      var tx=bx+i*step;
      line(tx,cy-tickLen/2,tx,cy+tickLen/2);
      ctx.fillText(String(i-5),tx,cy+tickLen/2+2);
    }
  } else {
    line(bx,cy,bx+bw,cy); arrowHead(bx+bw,cy,0);
    line(cx,by+bh,cx,by); arrowHead(cx,by,-Math.PI/2);
    var nt=5, sx=bw/(2*nt), sy=bh/(2*nt);
    for(var k=1;k<=nt;k++){
      line(cx+k*sx,cy-tick/2,cx+k*sx,cy+tick/2);
      line(cx-k*sx,cy-tick/2,cx-k*sx,cy+tick/2);
      line(cx-tick/2,cy-k*sy,cx+tick/2,cy-k*sy);
      line(cx-tick/2,cy+k*sy,cx+tick/2,cy+k*sy);
    }
  }
  ctx.restore();
}

function drawMathShape(el){
  if(el.tool==='coordinate-axes'){drawMathAxis(el,false);return;}
  if(el.tool==='number-line'){drawMathAxis(el,true);return;}
  var pts=mathPolygonPoints(el.tool,el.x1,el.y1,el.x2,el.y2);
  if(pts.length<2)return;
  ctx.save();
  ctx.strokeStyle=el.color; ctx.lineWidth=el.width; ctx.lineCap='round'; ctx.lineJoin='round';
  ctx.beginPath(); ctx.moveTo(pts[0].x,pts[0].y);
  for(var i=1;i<pts.length;i++)ctx.lineTo(pts[i].x,pts[i].y);
  var open=el.tool==='right-angle';
  if(!open)ctx.closePath();
  if(!open && el.fill && el.fill!=='none'){ctx.fillStyle=el.fill;ctx.fill();}
  ctx.stroke(); ctx.restore();
}

function drawShape(el){
  if (isMathShape(el.tool)){ drawMathShape(el); return; }
  ctx.strokeStyle = el.color;
  ctx.lineWidth = el.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();

  var x1 = el.x1, y1 = el.y1, x2 = el.x2, y2 = el.y2;

  if (el.tool === 'line'){
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  } else if (el.tool === 'rect'){
    var rx = Math.min(x1, x2), ry = Math.min(y1, y2);
    var rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
    var r = Math.min(8, rw / 2, rh / 2);
    ctx.moveTo(rx + r, ry);
    ctx.lineTo(rx + rw - r, ry);
    ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + r);
    ctx.lineTo(rx + rw, ry + rh - r);
    ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - r, ry + rh);
    ctx.lineTo(rx + r, ry + rh);
    ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - r);
    ctx.lineTo(rx, ry + r);
    ctx.quadraticCurveTo(rx, ry, rx + r, ry);
    ctx.closePath();
  } else if (el.tool === 'ellipse'){
    var cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    var ex = Math.abs(x2 - x1) / 2, ey = Math.abs(y2 - y1) / 2;
    ctx.ellipse(cx, cy, ex, ey, 0, 0, Math.PI * 2);
  } else if (el.tool === 'arrow'){
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    var ang = Math.atan2(y2 - y1, x2 - x1);
    var hl = Math.max(12, el.width * 4);
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hl * Math.cos(ang - Math.PI / 7), y2 - hl * Math.sin(ang - Math.PI / 7));
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hl * Math.cos(ang + Math.PI / 7), y2 - hl * Math.sin(ang + Math.PI / 7));
  }

  if (el.fill && el.fill !== 'none' && el.tool !== 'line' && el.tool !== 'arrow'){
    ctx.fillStyle = el.fill;
    ctx.fill();
  }
  ctx.stroke();
}

// ═════════════════════════════════════════════════════════
// TEXT
// ═════════════════════════════════════════════════════════
function textFontString(el){
  var style = (el.italic ? 'italic ' : '');
  var weight = (el.bold ? '700 ' : '500 ');
  return style + weight + (el.fontSize || 20) + 'px Vazirmatn, system-ui, sans-serif';
}

function drawText(el){
  ctx.save();
  ctx.fillStyle = el.color;
  ctx.font = textFontString(el);
  ctx.textBaseline = 'top';
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  var lines = (el.text || '').split('\n');
  var lh = (el.fontSize || 20) * 1.35;
  for (var i = 0; i < lines.length; i++){
    ctx.fillText(lines[i], el.x, el.y + i * lh);
  }
  ctx.restore();
}

// ═════════════════════════════════════════════════════════
// BOUNDS & HIT TEST
// ═════════════════════════════════════════════════════════
function elementBounds(el){
  if (el.tool === 'pdf'){
    return { x: el.x, y: el.y, w: el.width, h: el.height };
  }
  if (el.tool === 'image'){
    return { x: el.x, y: el.y, w: el.width, h: el.height };
  }
  if (el.tool === 'stencil'){
    return { x: el.x, y: el.y, w: el.w, h: el.h };
  }
  if (el.points){
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < el.points.length; i++){
      var p = el.points[i];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    var mult = (el.tool === 'highlighter') ? 3.5 : 1.2;
    var pad = (el.width || 4) * mult;
    return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
  }
  if (el.tool === 'text'){
    var lines = (el.text || '').split('\n');
    var lh = (el.fontSize || 20) * 1.35;
    var w = 40;
    ctx.save();
    ctx.font = textFontString(el);
    for (var j = 0; j < lines.length; j++){
      var m = ctx.measureText(lines[j]).width;
      if (m > w) w = m;
    }
    ctx.restore();
    return { x: el.x - w, y: el.y, w: w, h: lines.length * lh };
  }
  return {
    x: Math.min(el.x1, el.x2),
    y: Math.min(el.y1, el.y2),
    w: Math.abs(el.x2 - el.x1),
    h: Math.abs(el.y2 - el.y1)
  };
}

function getSelectionBounds(){
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!state.selected[el.id]) continue;
    var b = elementBounds(el);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function distToSegment(px, py, x1, y1, x2, y2){
  var dx = x2 - x1;
  var dy = y2 - y1;
  var l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  var t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitElement(el, x, y){
  if (el.hidden) return false;
  var b = elementBounds(el);
  var pad = 6 / state.viewport.z;
  if (x < b.x - pad || x > b.x + b.w + pad) return false;
  if (y < b.y - pad || y > b.y + b.h + pad) return false;

  if (el.points){
    var threshold = Math.max((el.width || 4) / 2 + 6, 10);
    for (var i = 0; i < el.points.length; i++){
      var p = el.points[i];
      if (i > 0){
        var p0 = el.points[i - 1];
        if (distToSegment(x, y, p0.x, p0.y, p.x, p.y) < threshold) return true;
      } else {
        if (Math.hypot(p.x - x, p.y - y) < threshold) return true;
      }
    }
    return false;
  }
  return true;
}

function hitTop(x, y){
  for (var i = state.elements.length - 1; i >= 0; i--){
    if (hitElement(state.elements[i], x, y)) return state.elements[i];
  }
  return null;
}

// ═════════════════════════════════════════════════════════
// RESIZE HANDLES
// ═════════════════════════════════════════════════════════
function getHandles(){
  if (!hasSelection()) return null;
  var b = getSelectionBounds();
  if (!b) return null;
  var v = state.viewport;
  var sx = b.x * v.z + v.x;
  var sy = b.y * v.z + v.y;
  var sw = b.w * v.z;
  var sh = b.h * v.z;
  return {
    bounds: b,
    handles: [
      { name: 'nw', x: sx, y: sy },
      { name: 'ne', x: sx + sw, y: sy },
      { name: 'se', x: sx + sw, y: sy + sh },
      { name: 'sw', x: sx, y: sy + sh }
    ]
  };
}

function hitHandle(clientX, clientY){
  var h = getHandles();
  if (!h) return null;
  var r = canvas.getBoundingClientRect();
  var x = clientX - r.left;
  var y = clientY - r.top;
  var radius = 12;
  for (var i = 0; i < h.handles.length; i++){
    var hd = h.handles[i];
    var dist = Math.hypot(hd.x - x, hd.y - y);
    if (dist < radius){
      return { name: hd.name, bounds: h.bounds };
    }
  }
  return null;
}

function scaleElement(el, orig, ax, ay, sfx, sfy){
  if (orig.tool === 'pdf'){
    if (window.NegarPDF) window.NegarPDF.scale(el, orig, ax, ay, sfx, sfy);
  } else if (orig.tool === 'image'){
    el.x = ax + (orig.x - ax) * sfx;
    el.y = ay + (orig.y - ay) * sfy;
    el.width = orig.width * Math.abs(sfx);
    el.height = orig.height * Math.abs(sfy);
  } else if (orig.tool === 'stencil'){
    el.x = ax + (orig.x - ax) * sfx;
    el.y = ay + (orig.y - ay) * sfy;
    el.w = orig.w * Math.abs(sfx);
    el.h = orig.h * Math.abs(sfy);
  } else if (orig.points){
    for (var i = 0; i < el.points.length; i++){
      el.points[i].x = ax + (orig.points[i].x - ax) * sfx;
      el.points[i].y = ay + (orig.points[i].y - ay) * sfy;
    }
  } else if (orig.tool === 'text'){
    el.x = ax + (orig.x - ax) * sfx;
    el.y = ay + (orig.y - ay) * sfy;
    var sf = Math.min(Math.abs(sfx), Math.abs(sfy));
    el.fontSize = Math.max(8, (orig.fontSize || 20) * sf);
  } else {
    el.x1 = ax + (orig.x1 - ax) * sfx;
    el.y1 = ay + (orig.y1 - ay) * sfy;
    el.x2 = ax + (orig.x2 - ax) * sfx;
    el.y2 = ay + (orig.y2 - ay) * sfy;
  }
}

// ═════════════════════════════════════════════════════════
// HOVER / SELECTION
// ═════════════════════════════════════════════════════════
function drawHoverHighlight(el, color){
  var b = elementBounds(el);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 / state.viewport.z;
  ctx.setLineDash([5 / state.viewport.z, 4 / state.viewport.z]);
  ctx.strokeRect(b.x - 4 / state.viewport.z, b.y - 4 / state.viewport.z,
                 b.w + 8 / state.viewport.z, b.h + 8 / state.viewport.z);
  ctx.restore();
}

function drawSelectionBox(){
  var b = getSelectionBounds();
  if (!b) return;
  var v = state.viewport;
  var sx = b.x * v.z + v.x;
  var sy = b.y * v.z + v.y;
  var sw = b.w * v.z;
  var sh = b.h * v.z;
  var pad = 8;

  ctx.save();
  ctx.strokeStyle = '#6366F1';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(sx - pad, sy - pad, sw + pad * 2, sh + pad * 2);
  ctx.setLineDash([]);

  var corners = [
    [sx - pad, sy - pad],
    [sx + sw + pad, sy - pad],
    [sx + sw + pad, sy + sh + pad],
    [sx - pad, sy + sh + pad]
  ];
  for (var j = 0; j < corners.length; j++){
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#6366F1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(corners[j][0], corners[j][1], 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawMarquee(){
  var d = state.dragging;
  var v = state.viewport;
  var x1 = d.sx * v.z + v.x;
  var y1 = d.sy * v.z + v.y;
  var x2 = d.ex * v.z + v.x;
  var y2 = d.ey * v.z + v.y;
  var x = Math.min(x1, x2);
  var y = Math.min(y1, y2);
  var w = Math.abs(x2 - x1);
  var h = Math.abs(y2 - y1);
  if (w < 1 && h < 1) return;
  ctx.save();
  ctx.fillStyle = 'rgba(99, 102, 241, 0.12)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#6366F1';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  ctx.restore();
}

function updatePreviewSelection(){
  var d = state.dragging;
  if (!d || d.type !== 'marquee') return;
  var bx = Math.min(d.sx, d.ex);
  var by = Math.min(d.sy, d.ey);
  var bw = Math.abs(d.ex - d.sx);
  var bh = Math.abs(d.ey - d.sy);
  var newPreview = {};
  if (bw < 4 && bh < 4){
    state.previewSelected = newPreview;
    return;
  }
  var useIntersection = d.sx < d.ex;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (el.locked || el.hidden) continue;
    var b = elementBounds(el);
    var match;
    if (useIntersection){
      match = (b.x < bx + bw && b.x + b.w > bx && b.y < by + bh && b.y + b.h > by);
    } else {
      match = (b.x >= bx && b.y >= by && b.x + b.w <= bx + bw && b.y + b.h <= by + bh);
    }
    if (match) newPreview[el.id] = true;
  }
  state.previewSelected = newPreview;
}

// ═════════════════════════════════════════════════════════
// GROUPS
// ═════════════════════════════════════════════════════════
function expandGroupsInSelection(){
  var groupIds = Object.create(null);
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id] && state.elements[i].groupId){
      groupIds[state.elements[i].groupId] = true;
    }
  }
  for (var j = 0; j < state.elements.length; j++){
    var el = state.elements[j];
    if (el.groupId && groupIds[el.groupId]){
      state.selected[el.id] = true;
    }
  }
}

function groupSelection(){
  var ids = selectedIds();
  if (ids.length < 2){ toast('حداقل ۲ آیتم لازمه'); return; }
  var gid = 'g_' + uid();
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]){
      state.elements[i].groupId = gid;
    }
  }
  pushHistory();
  scheduleRenderLayers();
  toast('گروه ساخته شد (' + ids.length + ')');
}

function ungroupSelection(){
  var any = false;
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id] && state.elements[i].groupId){
      delete state.elements[i].groupId;
      any = true;
    }
  }
  if (any){
    pushHistory();
    scheduleRenderLayers();
    toast('گروه باز شد');
  }
}

// ═════════════════════════════════════════════════════════
// FILE UPLOAD
// ═════════════════════════════════════════════════════════
var fileInput = document.getElementById('file-input');
var pdfLoading = document.getElementById('pdf-loading');
var pdfLoadingText = document.getElementById('pdf-loading-text');

function showPdfLoading(show, text){
  if (show){
    if (text) pdfLoadingText.textContent = text;
    pdfLoading.classList.add('show');
  } else {
    pdfLoading.classList.remove('show');
  }
}

function handleFile(file) {
  return new Promise(function(resolve){
    if (!file || typeof file.size !== 'number') { resolve(); return; }
    var imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
    if (imageTypes.indexOf(file.type) !== -1){
      if (file.size > MAX_IMAGE_FILE_BYTES){
        toast('حجم تصویر نباید بیشتر از ۸ مگابایت باشد', true);
        resolve();
        return;
      }
      handleImageFile(file, 0).then(resolve);
    } else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')){
      if (file.size > MAX_PDF_FILE_BYTES){
        toast('حجم فایل PDF نباید بیشتر از ۲۵ مگابایت باشد', true);
        resolve();
        return;
      }
      if (!window.NegarPDF){
        toast('ماژول PDF بارگذاری نشده است', true);
        resolve();
        return;
      }
      window.NegarPDF.importPdf(file).then(function(newElements){
        if (Array.isArray(newElements) && newElements.length){
          for (var p = 0; p < newElements.length; p++) state.elements.push(newElements[p]);
          pushHistoryImmediate();
          scheduleRender();
          scheduleRenderLayers();
        }
        resolve();
      }).catch(function(err){
        logger.error('PDF import failed', err);
        toast('خطا در بارگذاری PDF', true);
        resolve();
      });
    } else {
      toast('فرمت پشتیبانی نمی‌شود: ' + (file.type || 'ناشناخته'), true);
      resolve();
    }
  });
}

function handleImageFile(file, offsetY){
  return new Promise(function(resolve){
    var reader = new FileReader();
    reader.onload = function(ev){
      var img = new Image();
      img.onload = function(){
        if (!img.width || !img.height || img.width * img.height > 24000000){
          toast('ابعاد تصویر بیش از حد مجاز است', true);
          resolve();
          return;
        }
        addImageElement(ev.target.result, img.width, img.height, offsetY);
        resolve();
      };
      img.onerror = function(){ toast('خطا در بارگذاری تصویر', true); resolve(); };
      img.src = ev.target.result;
    };
    reader.onerror = function(){ toast('خطا در خواندن فایل', true); resolve(); };
    reader.readAsDataURL(file);
  });
}

function addImageElement(src, width, height, offsetY){
  if (typeof src !== 'string' || !RE_DATA_IMG.test(src)) return;
  var vw = window.innerWidth / state.viewport.z;
  var vh = window.innerHeight / state.viewport.z;
  var maxW = vw * 0.7;
  var maxH = vh * 0.7;
  var scale = Math.min(maxW / width, maxH / height, 1);

  var w = width * scale;
  var h = height * scale;

  var cx = (-state.viewport.x + window.innerWidth / 2) / state.viewport.z - w / 2;
  var cy = (-state.viewport.y + window.innerHeight / 2) / state.viewport.z - h / 2;

  var id = uid();
  state.elements.push({
    id: id,
    tool: 'image',
    src: src,
    x: cx,
    y: cy + (offsetY || 0),
    width: w,
    height: h,
    opacity: 1,
    locked: true,
    isBackground: true
  });

  var img = new Image();
  img.src = src;
  imageCache[id] = img;
  pushHistoryImmediate();
  img.onload = function(){ scheduleRender(); };
}

// ═════════════════════════════════════════════════════════
// CONTEXT MENU
// ═════════════════════════════════════════════════════════
var ctxMenu = document.createElement('div');
ctxMenu.className = 'ctx-menu';
document.body.appendChild(ctxMenu);
var ctxMenuOpen = false;
var ctxMenuItems = [];
var ctxMenuActive = -1;

var ICONS = {
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>',
  cut: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88"/><path d="M14.47 14.48L20 20"/><path d="M8.12 8.12L12 12"/></svg>',
  paste: '<svg viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
  duplicate: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="14" height="14" rx="2"/><path d="M21 9v10a2 2 0 01-2 2H9"/></svg>',
  front: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="12" height="12" rx="1" fill="currentColor" opacity=".2"/><rect x="9" y="9" width="12" height="12" rx="1"/></svg>',
  back: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="1" fill="currentColor" opacity=".2"/><rect x="3" y="3" width="12" height="12" rx="1"/></svg>',
  forward: '<svg viewBox="0 0 24 24"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>',
  backward: '<svg viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M19 12l-7 7-7-7"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>',
  unlock: '<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>',
  selectAll: '<svg viewBox="0 0 24 24"><path d="M3 8V5a2 2 0 012-2h3"/><path d="M21 8V5a2 2 0 00-2-2h-3"/><path d="M3 16v3a2 2 0 002 2h3"/><path d="M21 16v3a2 2 0 01-2 2h-3"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg>',
  deselect: '<svg viewBox="0 0 24 24"><path d="M3 6l18 18"/><path d="M3 8V5a2 2 0 012-2h3"/><path d="M21 8V5a2 2 0 00-2-2h-3"/><path d="M3 16v3a2 2 0 002 2h3"/><path d="M21 16v3a2 2 0 01-2 2h-3"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>',
  zoomIn: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/><path d="M11 8v6M8 11h6"/></svg>',
  zoomFit: '<svg viewBox="0 0 24 24"><path d="M3 8V5a2 2 0 012-2h3"/><path d="M21 8V5a2 2 0 00-2-2h-3"/><path d="M3 16v3a2 2 0 002 2h3"/><path d="M21 16v3a2 2 0 01-2 2h-3"/><circle cx="12" cy="12" r="3"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>',
  theme: '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24"><path d="M8 3H5a2 2 0 00-2 2v3"/><path d="M21 8V5a2 2 0 00-2-2h-3"/><path d="M3 16v3a2 2 0 002 2h3"/><path d="M16 21h3a2 2 0 002-2v-3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 015.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  group: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>',
  ungroup: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>',
  svg: '<svg viewBox="0 0 24 24"><path d="M12 2L2 7v10l10 5 10-5V7z"/><path d="M2 7l10 5 10-5"/><path d="M12 12v10"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>',
  share: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>'
};

function buildMenu(items){
  ctxMenu.innerHTML = '';
  ctxMenuItems = [];
  ctxMenuActive = -1;

  items.forEach(function(item){
    if (item.divider){
      var d = document.createElement('div');
      d.className = 'ctx-divider';
      ctxMenu.appendChild(d);
      return;
    }
    if (item.header){
      var h = document.createElement('div');
      h.className = 'ctx-header';
      h.textContent = item.header;
      ctxMenu.appendChild(h);
      return;
    }

    var el = document.createElement('div');
    el.className = 'ctx-item' + (item.disabled ? ' disabled' : '') + (item.danger ? ' danger' : '');
    var icon = document.createElement('span');
    icon.className = 'ctx-icon';
    // Icon markup is selected only from the fixed, source-controlled ICONS map.
    if (item.icon && ICONS[item.icon]) icon.innerHTML = ICONS[item.icon];
    el.appendChild(icon);

    var label = document.createElement('span');
    label.className = 'ctx-label';
    label.textContent = String(item.label == null ? '' : item.label);
    el.appendChild(label);

    if (item.shortcut){
      var shortcut = document.createElement('span');
      shortcut.className = 'ctx-shortcut';
      shortcut.textContent = String(item.shortcut);
      el.appendChild(shortcut);
    }
    if (item.checked !== undefined){
      var check = document.createElement('span');
      check.className = 'ctx-check';
      if (item.checked){
        check.innerHTML = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';
      }
      el.appendChild(check);
    }

    if (!item.disabled && item.action){
      el.addEventListener('click', function(ev){
        ev.stopPropagation();
        hideContextMenu();
        item.action();
      });
      el.addEventListener('mouseenter', function(){
        ctxMenuActive = ctxMenuItems.indexOf(el);
        updateMenuActive();
      });
      ctxMenuItems.push(el);
    }
    ctxMenu.appendChild(el);
  });
}

function updateMenuActive(){
  for (var i = 0; i < ctxMenuItems.length; i++){
    ctxMenuItems[i].classList.toggle('active', i === ctxMenuActive);
  }
}

function showContextMenu(x, y, items){
  buildMenu(items);
  ctxMenu.classList.add('open');
  ctxMenuOpen = true;
  requestAnimationFrame(function(){
    var rect = ctxMenu.getBoundingClientRect();
    var w = rect.width;
    var h = rect.height;
    var vx = x;
    var vy = y;
    if (vx - w < 10) vx = w + 10;
    if (vy + h > window.innerHeight - 10) vy = window.innerHeight - h - 10;
    if (vy < 10) vy = 10;
    ctxMenu.style.left = (vx - w) + 'px';
    ctxMenu.style.top = vy + 'px';
  });
}

function hideContextMenu(){
  if (!ctxMenuOpen) return;
  ctxMenu.classList.remove('open');
  ctxMenuOpen = false;
  ctxMenuActive = -1;
}

// ═════════════════════════════════════════════════════════
// CLIPBOARD
// ═════════════════════════════════════════════════════════
function copySelection(){
  if (!canEdit()) return;
  var ids = selectedIds();
  if (!ids.length) return;
  state.clipboard = [];
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]){
      var copy = JSON.parse(JSON.stringify(state.elements[i]));
      delete copy._img;
      state.clipboard.push(copy);
    }
  }
  try { localStorage.setItem(CLIP_KEY, JSON.stringify(state.clipboard)); } catch(e){}
  toast('کپی شد (' + state.clipboard.length + ' آیتم)');
}

function cutSelection(){
  if (!canEdit()) return;
  var ids = selectedIds();
  if (!ids.length) return;
  state.clipboard = [];
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]){
      var copy = JSON.parse(JSON.stringify(state.elements[i]));
      delete copy._img;
      state.clipboard.push(copy);
    }
  }
  try { localStorage.setItem(CLIP_KEY, JSON.stringify(state.clipboard)); } catch(e){}
  state.elements = state.elements.filter(function(el){ return !state.selected[el.id]; });
  state.selected = {};
  pushHistory();
  scheduleRender();
  toast('برش شد');
}

function pasteFromClipboard(){
  if (!canEdit()) return false;
  var cb = state.clipboard;
  if (!cb || !cb.length){
    try {
      var saved = localStorage.getItem(CLIP_KEY);
      if (saved){
        cb = JSON.parse(saved);
        state.clipboard = cb;
      }
    } catch(e){}
  }
  if (!cb || !cb.length){
    toast('کلیپ‌بورد خالی است');
    return false;
  }
  var newIds = Object.create(null);
  var pasted = [];
  for (var i = 0; i < cb.length; i++){
    var copy = JSON.parse(JSON.stringify(cb[i]));
    copy.id = uid();
    copy.locked = false;
    delete copy.groupId;
    if (copy.tool === 'image' || copy.tool === 'pdf'){
      copy.x += 20; copy.y += 20;
      if (copy.tool === 'image'){
        var img = new Image();
        img.src = copy.src;
        imageCache[copy.id] = img;
      }
    } else if (copy.tool === 'stencil'){
      copy.x += 20; copy.y += 20;
    } else if (copy.points){
      for (var j = 0; j < copy.points.length; j++){
        copy.points[j].x += 20;
        copy.points[j].y += 20;
      }
    } else if (copy.tool === 'text'){
      copy.x += 20; copy.y += 20;
    } else {
      copy.x1 += 20; copy.y1 += 20;
      copy.x2 += 20; copy.y2 += 20;
    }
    var clean = sanitizeElement(copy);
    if (!clean) continue;
    pasted.push(clean);
    newIds[clean.id] = true;
  }
  state.elements = state.elements.concat(pasted);
  state.selected = newIds;
  pushHistory();
  scheduleRender();
  toast('چسبانده شد (' + pasted.length + ')');
  return true;
}

function duplicateSelection(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  var newIds = Object.create(null);
  var toAdd = [];
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!state.selected[el.id]) continue;
    var copy = JSON.parse(JSON.stringify(el));
    delete copy._img;
    copy.id = uid();
    delete copy.groupId;
    if (copy.tool === 'image' || copy.tool === 'pdf'){
      copy.x += 20; copy.y += 20;
      if (copy.tool === 'image'){
        var img = new Image();
        img.src = copy.src;
        imageCache[copy.id] = img;
      }
    } else if (copy.tool === 'stencil'){
      copy.x += 20; copy.y += 20;
    } else if (copy.points){
      for (var j = 0; j < copy.points.length; j++){
        copy.points[j].x += 20;
        copy.points[j].y += 20;
      }
    } else if (copy.tool === 'text'){
      copy.x += 20; copy.y += 20;
    } else {
      copy.x1 += 20; copy.y1 += 20;
      copy.x2 += 20; copy.y2 += 20;
    }
    var clean = sanitizeElement(copy);
    if (!clean) continue;
    toAdd.push(clean);
    newIds[clean.id] = true;
  }
  state.elements = state.elements.concat(toAdd);
  state.selected = newIds;
  pushHistory();
  scheduleRender();
  toast('تکثیر شد');
}

function deleteSelection(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  var newEls = [];
  for (var i = 0; i < state.elements.length; i++){
    if (!state.selected[state.elements[i].id]) newEls.push(state.elements[i]);
    else delete imageCache[state.elements[i].id];
  }
  state.elements = newEls;
  state.selected = {};
  pushHistory();
  if (window.NegarPDF) window.NegarPDF.cleanup(false);
  scheduleRender();
  scheduleRenderLayers();
  toast('حذف شد');
}

// ═════════════════════════════════════════════════════════
// ORDER
// ═════════════════════════════════════════════════════════
function bringToFront(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  var selected = [], rest = [];
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]) selected.push(state.elements[i]);
    else rest.push(state.elements[i]);
  }
  state.elements = rest.concat(selected);
  pushHistory(); scheduleRender(); scheduleRenderLayers();
}

function sendToBack(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  var selected = [], rest = [];
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]) selected.push(state.elements[i]);
    else rest.push(state.elements[i]);
  }
  state.elements = selected.concat(rest);
  pushHistory(); scheduleRender(); scheduleRenderLayers();
}

function bringForward(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  for (var i = state.elements.length - 2; i >= 0; i--){
    if (state.selected[state.elements[i].id] && !state.selected[state.elements[i + 1].id]){
      var tmp = state.elements[i];
      state.elements[i] = state.elements[i + 1];
      state.elements[i + 1] = tmp;
    }
  }
  pushHistory(); scheduleRender(); scheduleRenderLayers();
}

function sendBackward(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  for (var i = 1; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id] && !state.selected[state.elements[i - 1].id]){
      var tmp = state.elements[i];
      state.elements[i] = state.elements[i - 1];
      state.elements[i - 1] = tmp;
    }
  }
  pushHistory(); scheduleRender(); scheduleRenderLayers();
}

// ═════════════════════════════════════════════════════════
// LOCK
// ═════════════════════════════════════════════════════════
function lockSelection(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]) state.elements[i].locked = true;
  }
  pushHistory(); scheduleRender(); scheduleRenderLayers();
  toast('قفل شد');
}

function unlockSelection(){
  if (!canEdit()) return;
  if (!hasSelection()) return;
  for (var i = 0; i < state.elements.length; i++){
    if (state.selected[state.elements[i].id]) state.elements[i].locked = false;
  }
  pushHistory(); scheduleRender(); scheduleRenderLayers();
  toast('قفل باز شد');
}

// ═════════════════════════════════════════════════════════
// VIEW
// ═════════════════════════════════════════════════════════
function resetView(){
  state.viewport = { x: 0, y: 0, z: 1 };
  updateStageBg(); updateZoomBadge(); scheduleRender();
  toast('نمای بوم بازنشانی شد');
}

function toggleGrid(){
  state.gridVisible = !state.gridVisible;
  document.body.classList.toggle('grid-hidden', !state.gridVisible);
  toast(state.gridVisible ? 'شبکه نمایش داده شد' : 'شبکه پنهان شد');
}

function zoomToFit(){
  if (state.elements.length === 0){ resetView(); return; }
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (var i = 0; i < state.elements.length; i++){
    if (state.elements[i].hidden) continue;
    var b = elementBounds(state.elements[i]);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  if (minX === Infinity){ resetView(); return; }
  var pad = 60;
  var cw = window.innerWidth, ch = window.innerHeight;
  var bw = maxX - minX + pad * 2;
  var bh = maxY - minY + pad * 2;
  var z = Math.min(cw / bw, ch / bh, 2);
  state.viewport.z = z;
  state.viewport.x = (cw - (minX + maxX) * z) / 2;
  state.viewport.y = (ch - (minY + maxY) * z) / 2;
  updateStageBg(); updateZoomBadge(); scheduleRender();
  toast('زوم به محتوا');
}

function toggleFullscreen(){
  if (!document.fullscreenElement){
    document.documentElement.requestFullscreen().catch(function(e){ logger.warn('fullscreen', e); });
  } else {
    document.exitFullscreen().catch(function(e){ logger.warn('exit fullscreen', e); });
  }
}

function toggleTheme(){
  document.body.classList.toggle('dark');
  var isDark = document.body.classList.contains('dark');
  try { localStorage.setItem('theme', isDark ? 'dark' : 'light'); } catch(e){ logger.warn('Theme preference could not be saved'); }
  toast(isDark ? 'حالت تاریک' : 'حالت روشن');
}

function showInfo(){
  var count = state.elements.length;
  var sel = selectedIds().length;
  var imgCount = 0;
  for (var i = 0; i < state.elements.length; i++) if (state.elements[i].tool === 'image' || state.elements[i].tool === 'pdf') imgCount++;
  var msg = count + ' المان' + (imgCount ? ' (' + imgCount + ' تصویر/PDF)' : '') + (sel ? ' — ' + sel + ' انتخاب' : '');
  toast(msg);
}

// ═════════════════════════════════════════════════════════
// PERMISSION GATE
// ═════════════════════════════════════════════════════════
function canEdit(){
  if (!collab.active) return true;
  if (collab.isHost) return true;
  return !!collab.canDraw;
}

function denyEdit(){
  toast('اجازه ویرایش ندارید — تماشاچی هستید');
}

// ═════════════════════════════════════════════════════════
// CONTEXT MENUS
// ═════════════════════════════════════════════════════════
function openCanvasContextMenu(x, y){
  var items = [
    { label: 'آپلود تصویر / PDF', icon: 'image', action: function(){ fileInput.click(); }, disabled: !canEdit() },
    { label: 'چسباندن', icon: 'paste', shortcut: 'Ctrl+V', action: pasteFromClipboard, disabled: !canEdit() },
    { divider: true },
    { label: 'انتخاب همه', icon: 'selectAll', shortcut: 'Ctrl+A', action: selectAll, disabled: state.elements.length === 0 },
    { label: 'لغو انتخاب', icon: 'deselect', shortcut: 'Esc', action: function(){ state.selected = {}; scheduleRender(); updateSelectionIndicator(); }, disabled: !hasSelection() },
    { divider: true },
    { label: 'زوم به محتوا', icon: 'zoomFit', action: zoomToFit, disabled: state.elements.length === 0 },
    { label: 'نمایش ۱۰۰٪', icon: 'zoomIn', shortcut: 'Ctrl+0', action: resetView },
    { divider: true },
    { label: state.gridVisible ? 'پنهان کردن شبکه' : 'نمایش شبکه', icon: 'grid', checked: state.gridVisible, action: toggleGrid },
    { label: 'حالت تاریک/روشن', icon: 'theme', action: toggleTheme },
    { label: 'تمام‌صفحه', icon: 'fullscreen', action: toggleFullscreen },
    { divider: true },
    { label: 'ذخیره PNG', icon: 'download', shortcut: 'Ctrl+S', action: function(){ document.getElementById('export').click(); } },
    { label: 'ذخیره SVG', icon: 'svg', shortcut: 'Ctrl+Shift+S', action: exportSVG },
    { label: 'ذخیره PDF', icon: 'download', shortcut: 'Ctrl+P', action: exportToPDF },
    { label: 'اشتراک‌گذاری', icon: 'share', action: function(){ document.getElementById('share-modal').classList.add('open'); } },
    { label: 'اطلاعات', icon: 'info', action: showInfo },
    { label: 'راهنما', icon: 'help', shortcut: '?', action: function(){ document.getElementById('help-btn').click(); } },
    { divider: true },
    { label: 'پاک کردن همه', icon: 'trash', danger: true, action: function(){ document.getElementById('clear').click(); }, disabled: state.elements.length === 0 || !canEdit() }
  ];
  showContextMenu(x, y, items);
}

function openElementContextMenu(x, y){
  var ids = selectedIds();
  var multi = ids.length > 1;
  var hasLocked = false, hasUnlocked = false, allText = true, anyGrouped = false;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (state.selected[el.id]){
      if (el.locked) hasLocked = true;
      else hasUnlocked = true;
      if (el.tool !== 'text') allText = false;
      if (el.groupId) anyGrouped = true;
    }
  }

  var editable = canEdit();
  var items = [];

  if (allText && ids.length === 1 && editable){
    items.push({ label: 'ویرایش متن', icon: 'edit', shortcut: 'دابل‌کلیک', action: function(){
      var el = findById(ids[0]);
      if (el && el.tool === 'text') startTextTool(el.x, el.y, el);
    }});
    items.push({ divider: true });
  }

  items.push({ label: multi ? 'کپی (' + ids.length + ')' : 'کپی', icon: 'copy', shortcut: 'Ctrl+C', action: copySelection, disabled: !editable });
  items.push({ label: multi ? 'برش (' + ids.length + ')' : 'برش', icon: 'cut', shortcut: 'Ctrl+X', action: cutSelection, disabled: !editable });
  items.push({ label: 'تکثیر', icon: 'duplicate', shortcut: 'Ctrl+D', action: duplicateSelection, disabled: !editable });
  items.push({ divider: true });

  if (multi){
    items.push({ label: 'گروه کردن', icon: 'group', shortcut: 'Ctrl+G', action: groupSelection, disabled: !editable });
  }
  if (anyGrouped){
    items.push({ label: 'باز کردن گروه', icon: 'ungroup', shortcut: 'Ctrl+Shift+G', action: ungroupSelection, disabled: !editable });
  }
  if (multi || anyGrouped){
    items.push({ divider: true });
  }

  items.push({ label: 'آوردن به جلو', icon: 'forward', action: bringForward, disabled: !editable });
  items.push({ label: 'فرستادن به عقب', icon: 'backward', action: sendBackward, disabled: !editable });
  items.push({ label: 'بردن روی همه', icon: 'front', action: bringToFront, disabled: !editable });
  items.push({ label: 'بردن زیر همه', icon: 'back', action: sendToBack, disabled: !editable });
  items.push({ divider: true });

  if (hasUnlocked) items.push({ label: 'قفل کردن', icon: 'lock', action: lockSelection, disabled: !editable });
  if (hasLocked) items.push({ label: 'باز کردن قفل', icon: 'unlock', action: unlockSelection, disabled: !editable });

  items.push({ divider: true });
  items.push({ label: multi ? 'حذف (' + ids.length + ')' : 'حذف', icon: 'trash', shortcut: 'Delete', danger: true, action: deleteSelection, disabled: !editable });

  showContextMenu(x, y, items);
}

function selectAll(){
  if (state.elements.length === 0) return;
  state.selected = {};
  for (var i = 0; i < state.elements.length; i++){
    if (!state.elements[i].locked && !state.elements[i].hidden) state.selected[state.elements[i].id] = true;
  }
  if (state.tool !== 'select'){
    var sb = document.querySelector('.tool[data-tool="select"]');
    if (sb) sb.click();
  }
  scheduleRender();
  updateSelectionIndicator();
}

// ═════════════════════════════════════════════════════════
// POINTER EVENTS
// ═════════════════════════════════════════════════════════
var rightClickDrag = null;

var touchState = {
  active: false,
  touches: 0,
  startDist: 0,
  startZoom: 1,
  startMidX: 0,
  startMidY: 0
};

function hideHint(){
  var hint = document.getElementById('hint');
  if (!hint) return;
  hint.style.transition = 'opacity .3s';
  hint.style.opacity = '0';
  setTimeout(function(){ if (hint.parentNode) hint.remove(); }, 300);
}

function cancelCurrentDrawing(){
  if (state.current || state.dragging){
    state.current = null;
    state.last = null;
    state.dragging = null;
    scheduleRender();
    return true;
  }
  return false;
}

function onDown(e){
  hideContextMenu();
  hideHint();

  if (e.button === 2){
    rightClickDrag = {
      sx: e.clientX, sy: e.clientY,
      vx: state.viewport.x, vy: state.viewport.y,
      moved: false
    };
    return;
  }

  if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;

  // Viewer permission gate
  if (collab.active && !collab.isHost && !collab.canDraw){
    var isMiddle = (e.button === 1);
    var isPanGesture = state.space || state.tool === 'hand';
    var isSelectTool = state.tool === 'select';
    if (!isMiddle && !isPanGesture && !isSelectTool){
      e.preventDefault();
      denyEdit();
      return;
    }
  }

  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch(err){}

  var w = toWorld(e.clientX, e.clientY);

  if (e.button === 1 || state.space || state.tool === 'hand'){
    state.dragging = {
      type: 'pan',
      sx: e.clientX, sy: e.clientY,
      vx: state.viewport.x, vy: state.viewport.y
    };
    document.body.classList.add('panning');
    return;
  }

  if (state.tool === 'text'){
    startTextTool(w.x, w.y);
    return;
  }

  if (state.tool === 'eraser'){
    if (!canEdit()){ denyEdit(); return; }
    state.dragging = { type: 'erase' };
    eraseAt(w.x, w.y);
    return;
  }

  if (state.tool === 'select'){
    var handleHit = hitHandle(e.clientX, e.clientY);
    if (handleHit){
      if (!canEdit()){ denyEdit(); return; }
      var snap = {};
      for (var i = 0; i < state.elements.length; i++){
        var el = state.elements[i];
        if (state.selected[el.id]){
          snap[el.id] = JSON.parse(JSON.stringify(el));
        }
      }
      state.dragging = {
        type: 'resize',
        handle: handleHit.name,
        start: { x: w.x, y: w.y },
        origBounds: {
          x: handleHit.bounds.x, y: handleHit.bounds.y,
          w: handleHit.bounds.w, h: handleHit.bounds.h
        },
        snap: snap
      };
      return;
    }

    var hit = hitTop(w.x, w.y);

    if (hit && e.altKey){
      if (!canEdit()){ denyEdit(); return; }
      var copy = JSON.parse(JSON.stringify(hit));
      delete copy._img;
      copy.id = uid();
      delete copy.groupId;
      if (copy.tool === 'image'){
        var img = new Image();
        img.src = copy.src;
        imageCache[copy.id] = img;
      }
      var cleanCopy = sanitizeElement(copy);
      if (!cleanCopy) return;
      state.elements.push(cleanCopy);
      state.selected = {};
      state.selected[cleanCopy.id] = true;
      var snap2 = {};
      snap2[cleanCopy.id] = JSON.parse(JSON.stringify(cleanCopy));
      state.dragging = { type: 'move', sx: w.x, sy: w.y, snap: snap2 };
      pushHistory();
      scheduleRender();
      return;
    }

    if (hit){
      if (collab.active && !collab.isHost && !collab.canDraw){
        if (!state.selected[hit.id]){
          state.selected = {};
          state.selected[hit.id] = true;
        }
        if (hit.groupId){
          for (var gv = 0; gv < state.elements.length; gv++){
            if (state.elements[gv].groupId === hit.groupId){
              state.selected[state.elements[gv].id] = true;
            }
          }
        }
        scheduleRender();
        updateSelectionIndicator();
        return;
      }

      if (hit.locked){
        toast('این آیتم قفل است — برای جابجایی بازش کنید');
        return;
      }
      if (e.ctrlKey || e.metaKey || e.shiftKey){
        if (state.selected[hit.id]){
          delete state.selected[hit.id];
          scheduleRender();
          updateSelectionIndicator();
          return;
        } else {
          state.selected[hit.id] = true;
        }
      } else {
        if (!state.selected[hit.id]){
          state.selected = {};
          state.selected[hit.id] = true;
        }
      }
      if (hit.groupId){
        for (var g = 0; g < state.elements.length; g++){
          if (state.elements[g].groupId === hit.groupId){
            state.selected[state.elements[g].id] = true;
          }
        }
      }
      var snap3 = {};
      for (var i3 = 0; i3 < state.elements.length; i3++){
        var el3 = state.elements[i3];
        if (state.selected[el3.id]){
          snap3[el3.id] = JSON.parse(JSON.stringify(el3));
        }
      }
      state.dragging = { type: 'move', sx: w.x, sy: w.y, snap: snap3 };
    } else {
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey) state.selected = {};
      state.dragging = {
        type: 'marquee',
        sx: w.x, sy: w.y, ex: w.x, ey: w.y,
        shift: !!(e.shiftKey || e.ctrlKey || e.metaKey),
        intersectMode: false
      };
      state.previewSelected = {};
    }
    scheduleRender();
    updateSelectionIndicator();
    return;
  }

  state.last = w;
  var base = {
    id: uid(),
    tool: state.tool,
    color: state.color,
    fill: state.fill,
    width: state.width,
    opacity: state.opacity,
    penStyle: state.penStyle
  };

  if (state.tool === 'pen' || state.tool === 'highlighter'){
    var p0 = { x: w.x, y: w.y, p: e.pressure || 0.5 };
    state.current = Object.assign({}, base, {
      points: [p0],
      usePressure: e.pointerType === 'pen'
    });
  } else {
    state.current = Object.assign({}, base, { x1: w.x, y1: w.y, x2: w.x, y2: w.y });
  }
  scheduleRender();
}

function eraseAt(wx, wy){
  if (!canEdit()) return;
  var hit = hitTop(wx, wy);
  if (!hit || hit.locked) return;
  for (var i = 0; i < state.elements.length; i++){
    if (state.elements[i].id === hit.id){
      delete imageCache[hit.id];
      state.elements.splice(i, 1);
      break;
    }
  }
  scheduleRender();
}

function onMove(e){
  if (rightClickDrag){
    var dx = e.clientX - rightClickDrag.sx;
    var dy = e.clientY - rightClickDrag.sy;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4){
      rightClickDrag.moved = true;
      state.viewport.x = rightClickDrag.vx + dx;
      state.viewport.y = rightClickDrag.vy + dy;
      updateStageBg();
      scheduleRender();
    }
    return;
  }

  if (!state.dragging && !state.current){
    if (state.tool === 'eraser'){
      var w0 = toWorld(e.clientX, e.clientY);
      var hit0 = hitTop(w0.x, w0.y);
      var newId = (hit0 && !hit0.locked) ? hit0.id : null;
      if (newId !== state.hoveredId){
        state.hoveredId = newId;
        scheduleRender();
      }
    } else if (state.hoveredId){
      state.hoveredId = null;
      scheduleRender();
    }
    if (state.tool === 'select' && hasSelection()){
      var h = hitHandle(e.clientX, e.clientY);
      if (h){
        var cursor = 'nwse-resize';
        if (h.name === 'ne' || h.name === 'sw') cursor = 'nesw-resize';
        canvas.style.cursor = cursor;
      } else {
        canvas.style.cursor = '';
      }
    }
    return;
  }

  e.preventDefault();
  var w = toWorld(e.clientX, e.clientY);

  if (state.dragging){
    if (state.dragging.type === 'pan'){
      state.viewport.x = state.dragging.vx + (e.clientX - state.dragging.sx);
      state.viewport.y = state.dragging.vy + (e.clientY - state.dragging.sy);
      updateStageBg();
      scheduleRender();
      return;
    }
    if (state.dragging.type === 'erase'){
      eraseAt(w.x, w.y);
      return;
    }
    if (state.dragging.type === 'move'){
      var ddx = w.x - state.dragging.sx;
      var ddy = w.y - state.dragging.sy;
      for (var i = 0; i < state.elements.length; i++){
        var el = state.elements[i];
        var orig = state.dragging.snap[el.id];
        if (!orig) continue;
        if (orig.tool === 'image' || orig.tool === 'stencil' || orig.tool === 'pdf'){
          el.x = orig.x + ddx;
          el.y = orig.y + ddy;
        } else if (orig.points){
          for (var j = 0; j < el.points.length; j++){
            el.points[j].x = orig.points[j].x + ddx;
            el.points[j].y = orig.points[j].y + ddy;
          }
        } else if (orig.tool === 'text'){
          el.x = orig.x + ddx;
          el.y = orig.y + ddy;
        } else {
          el.x1 = orig.x1 + ddx;
          el.y1 = orig.y1 + ddy;
          el.x2 = orig.x2 + ddx;
          el.y2 = orig.y2 + ddy;
        }
      }
      scheduleRender();
      return;
    }
    if (state.dragging.type === 'resize'){
      var ob = state.dragging.origBounds;
      var dxr = w.x - state.dragging.start.x;
      var dyr = w.y - state.dragging.start.y;
      var nb = { x: ob.x, y: ob.y, w: ob.w, h: ob.h };
      var ax, ay;

      if (state.dragging.handle === 'se'){
        nb.w = Math.max(5, ob.w + dxr); nb.h = Math.max(5, ob.h + dyr);
        ax = ob.x; ay = ob.y;
      } else if (state.dragging.handle === 'nw'){
        nb.w = Math.max(5, ob.w - dxr); nb.h = Math.max(5, ob.h - dyr);
        nb.x = ob.x + (ob.w - nb.w); nb.y = ob.y + (ob.h - nb.h);
        ax = ob.x + ob.w; ay = ob.y + ob.h;
      } else if (state.dragging.handle === 'ne'){
        nb.w = Math.max(5, ob.w + dxr); nb.h = Math.max(5, ob.h - dyr);
        nb.y = ob.y + (ob.h - nb.h);
        ax = ob.x; ay = ob.y + ob.h;
      } else if (state.dragging.handle === 'sw'){
        nb.w = Math.max(5, ob.w - dxr); nb.h = Math.max(5, ob.h + dyr);
        nb.x = ob.x + (ob.w - nb.w);
        ax = ob.x + ob.w; ay = ob.y;
      }

      var obSafeW = ob.w || 1;
      var obSafeH = ob.h || 1;

      if (e.shiftKey){
        var sf = Math.min(nb.w / obSafeW, nb.h / obSafeH);
        if (!isFinite(sf) || sf <= 0) sf = 1;
        var newW = obSafeW * sf;
        var newH = obSafeH * sf;
        if (state.dragging.handle === 'nw'){ nb.x = ob.x + ob.w - newW; nb.y = ob.y + ob.h - newH; }
        else if (state.dragging.handle === 'ne'){ nb.y = ob.y + ob.h - newH; }
        else if (state.dragging.handle === 'sw'){ nb.x = ob.x + ob.w - newW; }
        nb.w = newW; nb.h = newH;
      }

      var sfx = nb.w / obSafeW;
      var sfy = nb.h / obSafeH;
      if (!isFinite(sfx) || sfx === 0) sfx = 1;
      if (!isFinite(sfy) || sfy === 0) sfy = 1;

      for (var i2 = 0; i2 < state.elements.length; i2++){
        var el2 = state.elements[i2];
        var orig2 = state.dragging.snap[el2.id];
        if (!orig2) continue;
        scaleElement(el2, orig2, ax, ay, sfx, sfy);
      }
      scheduleRender();
      return;
    }
    if (state.dragging.type === 'marquee'){
      state.dragging.ex = w.x;
      state.dragging.ey = w.y;
      var dw = Math.abs(state.dragging.ex - state.dragging.sx);
      var dh = Math.abs(state.dragging.ey - state.dragging.sy);
      if (dw > 5 || dh > 5){
        state.dragging.intersectMode = state.dragging.ex > state.dragging.sx;
      }
      updatePreviewSelection();
      scheduleRender();
      return;
    }
  }

  if (!state.current) return;

  if (state.current.points){
    var p = {
      x: state.last.x + (w.x - state.last.x) * 0.75,
      y: state.last.y + (w.y - state.last.y) * 0.75,
      p: e.pressure || 0.5
    };
    state.last = { x: p.x, y: p.y };
    var last = state.current.points[state.current.points.length - 1];
    var dx2 = p.x - last.x;
    var dy2 = p.y - last.y;
    if (dx2 * dx2 + dy2 * dy2 < 2) return;
    state.current.points.push(p);
  } else {
    var ex = w.x, ey = w.y;
    if (e.shiftKey){
      var ww = ex - state.current.x1;
      var hh = ey - state.current.y1;
      var m = Math.max(Math.abs(ww), Math.abs(hh));
      ex = state.current.x1 + Math.sign(ww) * m;
      ey = state.current.y1 + Math.sign(hh) * m;
    }
    state.current.x2 = ex;
    state.current.y2 = ey;
  }
  scheduleRender();
}

function onUp(e){
  document.body.classList.remove('panning');
  state.hoveredId = null;

  if (rightClickDrag){
    if (!rightClickDrag.moved && e.button === 2){
      var w = toWorld(e.clientX, e.clientY);
      var hit = hitTop(w.x, w.y);
      if (hit){
        if (!state.selected[hit.id]){
          state.selected = {};
          state.selected[hit.id] = true;
          if (hit.groupId){
            for (var g = 0; g < state.elements.length; g++){
              if (state.elements[g].groupId === hit.groupId){
                state.selected[state.elements[g].id] = true;
              }
            }
          }
          if (state.tool !== 'select'){
            var sb = document.querySelector('.tool[data-tool="select"]');
            if (sb) sb.click();
          }
          scheduleRender();
          updateSelectionIndicator();
        }
        openElementContextMenu(e.clientX, e.clientY);
      } else {
        openCanvasContextMenu(e.clientX, e.clientY);
      }
    }
    rightClickDrag = null;
    return;
  }

  if (state.dragging){
    if (state.dragging.type === 'marquee'){
      var bx = Math.min(state.dragging.sx, state.dragging.ex);
      var by = Math.min(state.dragging.sy, state.dragging.ey);
      var bw = Math.abs(state.dragging.ex - state.dragging.sx);
      var bh = Math.abs(state.dragging.ey - state.dragging.sy);
      var wasShift = state.dragging.shift;
      var useIntersection = state.dragging.intersectMode;

      if (bw > 4 || bh > 4){
        if (!wasShift) state.selected = {};
        for (var i = 0; i < state.elements.length; i++){
          var el = state.elements[i];
          if (el.locked || el.hidden) continue;
          var b = elementBounds(el);
          var match;
          if (useIntersection){
            match = (b.x < bx + bw && b.x + b.w > bx && b.y < by + bh && b.y + b.h > by);
          } else {
            match = (b.x >= bx && b.y >= by && b.x + b.w <= bx + bw && b.y + b.h <= by + bh);
          }
          if (match) state.selected[el.id] = true;
        }
        expandGroupsInSelection();
      }
      state.previewSelected = {};
    } else if (state.dragging.type === 'move' || state.dragging.type === 'erase' || state.dragging.type === 'resize'){
      pushHistory();
      scheduleRenderLayers();
    }
    state.dragging = null;
    scheduleRender();
    updateSelectionIndicator();
    return;
  }

  if (!state.current) return;
  var elc = state.current;
  state.current = null;
  state.last = null;

  var valid = false;
  if (elc.points){
    valid = elc.points.length > 0;
  } else {
    valid = Math.abs(elc.x2 - elc.x1) > 2 || Math.abs(elc.y2 - elc.y1) > 2;
  }

  if (valid){
    var clean = sanitizeElement(elc);
    if (clean){
      state.elements.push(clean);
      pushHistory();
      scheduleRenderLayers();
    }
  }
  scheduleRender();
}

function onDblClick(e){
  var w = toWorld(e.clientX, e.clientY);
  var hit = hitTop(w.x, w.y);
  if (hit && hit.tool === 'text'){
    if (!canEdit()){ denyEdit(); return; }
    startTextTool(hit.x, hit.y, hit);
    return;
  }
  if (hit && hit.points && state.tool === 'select'){
    state.selected = {};
    state.selected[hit.id] = true;
    scheduleRender();
    updateSelectionIndicator();
    return;
  }
  if (!hit && state.tool === 'hand') resetView();
}

canvas.addEventListener('pointerdown', onDown);
canvas.addEventListener('pointermove', onMove);
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onUp);
canvas.addEventListener('dblclick', onDblClick);
canvas.addEventListener('pointerleave', function(){
  if (state.hoveredId){ state.hoveredId = null; scheduleRender(); }
});

// Multi-touch pinch zoom
canvas.addEventListener('touchstart', function(e){
  if (e.touches.length === 2){
    e.preventDefault();
    var t1 = e.touches[0], t2 = e.touches[1];
    touchState.active = true;
    touchState.touches = 2;
    touchState.startDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    touchState.startZoom = state.viewport.z;
    touchState.startMidX = (t1.clientX + t2.clientX) / 2;
    touchState.startMidY = (t1.clientY + t2.clientY) / 2;
    state.current = null;
    state.dragging = null;
  }
}, { passive: false });

canvas.addEventListener('touchmove', function(e){
  if (touchState.active && e.touches.length === 2){
    e.preventDefault();
    var t1 = e.touches[0], t2 = e.touches[1];
    var dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    var factor = dist / (touchState.startDist || 1);
    var nz = Math.max(0.1, Math.min(5, touchState.startZoom * factor));

    var r = canvas.getBoundingClientRect();
    var mx = touchState.startMidX - r.left;
    var my = touchState.startMidY - r.top;

    state.viewport.x = mx - (mx - state.viewport.x) * (nz / state.viewport.z);
    state.viewport.y = my - (my - state.viewport.y) * (nz / state.viewport.z);
    state.viewport.z = nz;

    updateStageBg();
    updateZoomBadge();
    scheduleRender();
  }
}, { passive: false });

canvas.addEventListener('touchend', function(e){
  if (e.touches.length < 2){
    touchState.active = false;
    touchState.touches = e.touches.length;
  }
});

canvas.addEventListener('contextmenu', function(e){ e.preventDefault(); });
document.addEventListener('contextmenu', function(e){
  if (e.target.closest('.ctx-menu')) return;
  if (e.target === canvas) return;
});

document.addEventListener('pointerdown', function(e){
  if (ctxMenuOpen && !e.target.closest('.ctx-menu')) hideContextMenu();
}, true);

// WHEEL
canvas.addEventListener('wheel', function(e){
  e.preventDefault();
  if (e.ctrlKey || e.metaKey){
    var factor = Math.exp(-e.deltaY * 0.002);
    var nz = Math.max(0.1, Math.min(5, state.viewport.z * factor));
    var r = canvas.getBoundingClientRect();
    var mx = e.clientX - r.left;
    var my = e.clientY - r.top;
    state.viewport.x = mx - (mx - state.viewport.x) * (nz / state.viewport.z);
    state.viewport.y = my - (my - state.viewport.y) * (nz / state.viewport.z);
    state.viewport.z = nz;
    updateStageBg();
    updateZoomBadge();
    scheduleRender();
  } else {
    state.viewport.x -= e.deltaX;
    state.viewport.y -= e.deltaY;
    updateStageBg();
    scheduleRender();
  }
}, { passive: false });

// ═════════════════════════════════════════════════════════
// TEXT TOOL
// ═════════════════════════════════════════════════════════
var textOverlay = null;
var textTarget = null;
var _commitLock = false;

function startTextTool(wx, wy, editEl){
  if (!canEdit()){ denyEdit(); return; }
  if (textOverlay) commitText();

  var r = canvas.getBoundingClientRect();
  var anchorX = wx * state.viewport.z + state.viewport.x + r.left;
  var anchorY = wy * state.viewport.z + state.viewport.y + r.top;

  var color = editEl ? editEl.color : state.color;
  if (!validColor(color)) color = '#18181B';
  var fontSize = editEl ? (editEl.fontSize || 20) : state.textFontSize;
  var fontWeight = (editEl ? editEl.bold : state.textBold) ? '700' : '500';
  var fontStyle = (editEl ? editEl.italic : state.textItalic) ? 'italic' : 'normal';

  textOverlay = document.createElement('textarea');
  textOverlay.spellcheck = false;
  textOverlay.style.cssText =
    'position:fixed;padding:2px 4px;' +
    'font:' + fontStyle + ' ' + fontWeight + ' ' + (fontSize * state.viewport.z) + 'px Vazirmatn, system-ui, sans-serif;' +
    'color:' + color + ';background:transparent;' +
    'border:1px dashed ' + color + ';border-radius:6px;outline:none;resize:none;' +
    'overflow:hidden;direction:rtl;text-align:right;z-index:200;' +
    'caret-color:' + color + ';line-height:1.35;white-space:pre;';
  document.body.appendChild(textOverlay);

  function repositionOverlay(){
    textOverlay.style.width = '1px';
    textOverlay.style.height = 'auto';
    var w = Math.max(30, textOverlay.scrollWidth + 8);
    var h = Math.max(30, textOverlay.scrollHeight);
    textOverlay.style.width = w + 'px';
    textOverlay.style.height = h + 'px';
    textOverlay.style.left = (anchorX - w) + 'px';
    textOverlay.style.top = anchorY + 'px';
  }

  if (editEl){
    textOverlay.value = editEl.text || '';
    for (var i = 0; i < state.elements.length; i++){
      if (state.elements[i].id === editEl.id){
        state.elements.splice(i, 1);
        break;
      }
    }
    textTarget = { x: editEl.x, y: editEl.y, _src: editEl };
    scheduleRender();
  } else {
    textTarget = { x: wx, y: wy };
  }

  repositionOverlay();
  textOverlay.focus();
  try { textOverlay.setSelectionRange(textOverlay.value.length, textOverlay.value.length); } catch(e){}

  textOverlay.addEventListener('input', repositionOverlay);
  textOverlay.addEventListener('blur', commitText);
  textOverlay.addEventListener('keydown', function(ev){
    if (ev.key === 'Escape'){ ev.preventDefault(); ev.stopPropagation(); cancelTextEdit(); }
    if (ev.key === 'Enter' && !ev.shiftKey){ ev.preventDefault(); textOverlay.blur(); }
  });
}

function cancelTextEdit(){
  if (!textOverlay) return;
  var pos = textTarget;
  var ta = textOverlay;
  textOverlay = null;
  textTarget = null;
  ta.removeEventListener('blur', commitText);
  ta.remove();
  if (pos && pos._src) state.elements.push(pos._src);
  scheduleRender();
}

function commitText(){
  if (_commitLock) return;
  if (!textOverlay) return;
  _commitLock = true;
  try {
    var txt = textOverlay.value;
    var pos = textTarget;
    var ta = textOverlay;
    textOverlay = null;
    textTarget = null;
    ta.removeEventListener('blur', commitText);
    ta.remove();
    if (!txt || !txt.trim()){
      if (pos && pos._src) state.elements.push(pos._src);
      scheduleRender();
      return;
    }

    var base = pos._src;
    var newEl = {
      id: uid(),
      tool: 'text',
      text: txt.slice(0, MAX_TEXT_LEN),
      color: base ? base.color : state.color,
      opacity: base ? (base.opacity != null ? base.opacity : 1) : state.opacity,
      fontSize: base ? (base.fontSize || 20) : state.textFontSize,
      bold: base ? !!base.bold : state.textBold,
      italic: base ? !!base.italic : state.textItalic,
      groupId: base ? base.groupId : undefined,
      x: pos.x,
      y: pos.y
    };
    var clean = sanitizeElement(newEl);
    if (clean) state.elements.push(clean);
    pushHistory();
    scheduleRender();
    scheduleRenderLayers();
  } finally {
    _commitLock = false;
  }
}

// ═════════════════════════════════════════════════════════
// EXPORT HELPERS
// ═════════════════════════════════════════════════════════
function getContentBounds(padding){
  padding = padding == null ? 40 : padding;
  if (state.elements.length === 0) return null;
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (el.hidden) continue;
    var b = elementBounds(el);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  if (minX === Infinity) return null;
  return {
    x: minX - padding, y: minY - padding,
    w: (maxX - minX) + padding * 2, h: (maxY - minY) + padding * 2
  };
}

function renderContentToCanvas(scale, bgColor){
  scale = scale || 2;
  var bounds = getContentBounds(40);
  if (!bounds) return null;

  var maxDim = 4500;
  var maxCurrent = Math.max(bounds.w, bounds.h) * scale;
  if (maxCurrent > maxDim) scale = scale * (maxDim / maxCurrent);

  var cv = document.createElement('canvas');
  cv.width  = Math.max(1, Math.ceil(bounds.w * scale));
  cv.height = Math.max(1, Math.ceil(bounds.h * scale));
  var c = cv.getContext('2d');

  c.fillStyle = bgColor || (document.body.classList.contains('dark') ? '#0F0F12' : '#FFFFFF');
  c.fillRect(0, 0, cv.width, cv.height);

  var savedCtx = ctx;
  var savedVx = state.viewport.x;
  var savedVy = state.viewport.y;
  var savedVz = state.viewport.z;

  try {
    if (window.NegarPDF && typeof window.NegarPDF.setExportScale === 'function'){
      window.NegarPDF.setExportScale(scale);
    }
    ctx = c;
    state.viewport.x = 0;
    state.viewport.y = 0;
    state.viewport.z = 1;

    c.setTransform(scale, 0, 0, scale, -bounds.x * scale, -bounds.y * scale);

    for (var i = 0; i < state.elements.length; i++){
      if (state.elements[i].isBackground) drawElement(state.elements[i]);
    }
    for (var j = 0; j < state.elements.length; j++){
      if (!state.elements[j].isBackground) drawElement(state.elements[j]);
    }
  } finally {
    if (window.NegarPDF && typeof window.NegarPDF.clearExportScale === 'function'){
      window.NegarPDF.clearExportScale();
    }
    ctx = savedCtx;
    state.viewport.x = savedVx;
    state.viewport.y = savedVy;
    state.viewport.z = savedVz;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  return { canvas: cv, bounds: bounds, scale: scale };
}

function ensureImagesLoaded(){
  var promises = [];
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (el.tool !== 'image') continue;
    var img = imageCache[el.id];
    if (!img){
      img = new Image();
      img.src = el.src;
      imageCache[el.id] = img;
    }
    if (!img.complete){
      promises.push(new Promise(function(resolve){
        img.onload = resolve;
        img.onerror = resolve;
      }));
    }
  }
  return Promise.all(promises);
}

// ═════════════════════════════════════════════════════════
// EXPORTS
// ═════════════════════════════════════════════════════════
function exportPNG(){
  if (state.elements.length === 0){ toast('بوم خالی است'); return; }
  ensureImagesLoaded().then(function(){
    return window.NegarPDF ? window.NegarPDF.exportAll(2) : Promise.resolve();
  }).then(function(){
    var result = renderContentToCanvas(2);
    if (!result){ toast('محتوایی برای خروجی نیست'); return; }
    var dataURL;
    try {
      dataURL = result.canvas.toDataURL('image/png');
    } catch(e){
      logger.error('toDataURL failed', e);
      toast('خروجی PNG ممکن نشد (تصویر آلوده)', true);
      return;
    }
    var a = document.createElement('a');
    a.download = 'negar-' + Date.now() + '.png';
    a.href = dataURL;
    a.click();
    toast('PNG ذخیره شد (' + result.canvas.width + '×' + result.canvas.height + ')');
  });
}

function escapeXML(s){
  return String(s).replace(/[<>&'"]/g, function(c){
    return { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c];
  });
}

function numXML(v){
  var n = Number(v);
  return isFinite(n) ? String(n) : '0';
}

function mathShapeToSVG(el, opAttr, colorSafe, widthSafe){
  var x1=el.x1,y1=el.y1,x2=el.x2,y2=el.y2;
  var stroke='stroke="'+colorSafe+'" stroke-width="'+widthSafe+'" stroke-linecap="round" stroke-linejoin="round" fill="none"';
  if(el.tool==='coordinate-axes' || el.tool==='number-line'){
    var bx=Math.min(x1,x2),by=Math.min(y1,y2),bw=Math.abs(x2-x1),bh=Math.abs(y2-y1);
    var cx=bx+bw/2,cy=by+bh/2,arrow=Math.max(6,Math.min(14,(el.width||4)*3)),tick=Math.max(3,(el.width||4)*1.5);
    var parts=['<g '+stroke+opAttr+'>'];
    function ln(a,b,c,d){parts.push('<line x1="'+numXML(a)+'" y1="'+numXML(b)+'" x2="'+numXML(c)+'" y2="'+numXML(d)+'"/>');}
    function ah(x,y,angle){ln(x-arrow*Math.cos(angle-Math.PI/6),y-arrow*Math.sin(angle-Math.PI/6),x,y);ln(x,y,x-arrow*Math.cos(angle+Math.PI/6),y-arrow*Math.sin(angle+Math.PI/6));}
    if(el.tool==='number-line'){
      ln(bx,cy,bx+bw,cy);ah(bx+bw,cy,0);
      var count=10,step=bw/(count+1),tl=Math.min(Math.max(5,bh*.22),14),fs=Math.min(16,Math.max(10,bh*.18));
      for(var i=1;i<=count;i++){
        var tx=bx+i*step;ln(tx,cy-tl/2,tx,cy+tl/2);
        parts.push('</g><text x="'+numXML(tx)+'" y="'+numXML(cy+tl/2+2)+'" text-anchor="middle" font-family="Vazirmatn,system-ui,sans-serif" font-size="'+numXML(fs)+'" fill="'+colorSafe+'"'+opAttr+'>'+String(i-5)+'</text><g '+stroke+opAttr+'>');
      }
    }else{
      ln(bx,cy,bx+bw,cy);ah(bx+bw,cy,0);ln(cx,by+bh,cx,by);ah(cx,by,-Math.PI/2);
      var nt=5,sx=bw/(2*nt),sy=bh/(2*nt);
      for(var j=1;j<=nt;j++){
        ln(cx+j*sx,cy-tick/2,cx+j*sx,cy+tick/2);ln(cx-j*sx,cy-tick/2,cx-j*sx,cy+tick/2);
        ln(cx-tick/2,cy-j*sy,cx+tick/2,cy-j*sy);ln(cx-tick/2,cy+j*sy,cx+tick/2,cy+j*sy);
      }
    }
    parts.push('</g>');return parts.join('');
  }
  var pts=mathPolygonPoints(el.tool,x1,y1,x2,y2);
  if(pts.length<2)return '';
  var d='M '+numXML(pts[0].x)+' '+numXML(pts[0].y);
  for(var p=1;p<pts.length;p++)d+=' L '+numXML(pts[p].x)+' '+numXML(pts[p].y);
  if(el.tool!=='right-angle')d+=' Z';
  var fill=(el.tool!=='right-angle'&&el.fill&&el.fill!=='none')?escapeXML(el.fill):'none';
  return '<path d="'+d+'" '+stroke.replace('fill="none"','fill="'+fill+'"')+opAttr+'/>';
}

function elementToSVG(el){
  if (el.hidden) return '';
  var opacity = el.opacity != null ? el.opacity : 1;
  if (el.tool === 'highlighter') opacity *= 0.4;
  var opAttr = opacity < 1 ? ' opacity="' + numXML(opacity) + '"' : '';
  var colorSafe = escapeXML(el.color);
  var widthSafe = numXML(el.width || 4);
  var strokeAttrs = 'stroke="' + colorSafe + '" stroke-width="' + widthSafe + '" stroke-linecap="round" stroke-linejoin="round" fill="none"';

  if (isMathShape(el.tool)){
    return mathShapeToSVG(el, opAttr, colorSafe, widthSafe);
  }
  if (el.tool === 'image'){
    return '<image x="' + numXML(el.x) + '" y="' + numXML(el.y) + '" width="' + numXML(el.width) +
      '" height="' + numXML(el.height) + '" xlink:href="' + escapeXML(el.src) + '"' + opAttr + '/>';
  }
  if (el.tool === 'stencil'){
    var sx = el.w / el.baseW;
    var sy = el.h / el.baseH;
    var avgS = (Math.abs(sx) + Math.abs(sy)) / 2 || 1;
    var fillC = (el.fill && el.fill !== 'none') ? escapeXML(el.fill) : 'none';
    return '<g transform="translate(' + numXML(el.x) + ',' + numXML(el.y) + ') scale(' + numXML(sx) + ',' + numXML(sy) + ')"' + opAttr + '>' +
      '<path d="' + escapeXML(el.path) + '" fill="' + fillC + '" stroke="' + colorSafe +
      '" stroke-width="' + numXML((el.width||4)/avgS) + '" stroke-linejoin="round" stroke-linecap="round"/></g>';
  }
  if (el.points){
    var pts = el.points.map(function(p){ return numXML(p.x) + ',' + numXML(p.y); }).join(' ');
    var avgW = (el.width || 4) * (el.tool === 'highlighter' ? 3.5 : 1.2);
    return '<polyline points="' + pts + '" fill="none" stroke="' + colorSafe +
      '" stroke-width="' + numXML(avgW) + '" stroke-linecap="round" stroke-linejoin="round"' + opAttr + '/>';
  }
  if (el.tool === 'text'){
    var lines = (el.text || '').split('\n');
    var lh = (el.fontSize || 20) * 1.35;
    var tspans = '';
    for (var i = 0; i < lines.length; i++){
      tspans += '<tspan x="' + numXML(el.x) + '" dy="' + numXML(i === 0 ? 0 : lh) + '">' + escapeXML(lines[i]) + '</tspan>';
    }
    var fw = el.bold ? '700' : '500';
    var fs = el.italic ? 'italic' : 'normal';
    return '<text x="' + numXML(el.x) + '" y="' + numXML(el.y + (el.fontSize || 20) * 0.8) +
      '" text-anchor="end" direction="rtl" font-family="Vazirmatn, system-ui, sans-serif" ' +
      'font-size="' + numXML(el.fontSize || 20) + '" font-weight="' + fw +
      '" font-style="' + fs + '" fill="' + colorSafe + '"' + opAttr + '>' + tspans + '</text>';
  }
  if (el.tool === 'line'){
    return '<line x1="' + numXML(el.x1) + '" y1="' + numXML(el.y1) + '" x2="' + numXML(el.x2) + '" y2="' + numXML(el.y2) +
      '" ' + strokeAttrs + opAttr + '/>';
  }
  if (el.tool === 'rect'){
    var rx = Math.min(el.x1, el.x2), ry = Math.min(el.y1, el.y2);
    var rw = Math.abs(el.x2 - el.x1), rh = Math.abs(el.y2 - el.y1);
    var fillR = (el.fill && el.fill !== 'none') ? escapeXML(el.fill) : 'none';
    return '<rect x="' + numXML(rx) + '" y="' + numXML(ry) + '" width="' + numXML(rw) + '" height="' + numXML(rh) +
      '" rx="8" fill="' + fillR + '" ' + strokeAttrs + opAttr + '/>';
  }
  if (el.tool === 'ellipse'){
    var cx = (el.x1 + el.x2) / 2, cy = (el.y1 + el.y2) / 2;
    var rxE = Math.abs(el.x2 - el.x1) / 2, ryE = Math.abs(el.y2 - el.y1) / 2;
    var fillE = (el.fill && el.fill !== 'none') ? escapeXML(el.fill) : 'none';
    return '<ellipse cx="' + numXML(cx) + '" cy="' + numXML(cy) + '" rx="' + numXML(rxE) + '" ry="' + numXML(ryE) +
      '" fill="' + fillE + '" ' + strokeAttrs + opAttr + '/>';
  }
  if (el.tool === 'arrow'){
    var ang = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
    var hl = Math.max(12, el.width * 4);
    var ax1 = el.x2 - hl * Math.cos(ang - Math.PI/7);
    var ay1 = el.y2 - hl * Math.sin(ang - Math.PI/7);
    var ax2 = el.x2 - hl * Math.cos(ang + Math.PI/7);
    var ay2 = el.y2 - hl * Math.sin(ang + Math.PI/7);
    return '<g' + opAttr + '>' +
      '<line x1="' + numXML(el.x1) + '" y1="' + numXML(el.y1) + '" x2="' + numXML(el.x2) + '" y2="' + numXML(el.y2) +
      '" stroke="' + colorSafe + '" stroke-width="' + widthSafe + '" stroke-linecap="round"/>' +
      '<polyline points="' + numXML(ax1) + ',' + numXML(ay1) + ' ' + numXML(el.x2) + ',' + numXML(el.y2) + ' ' + numXML(ax2) + ',' + numXML(ay2) +
      '" fill="none" stroke="' + colorSafe + '" stroke-width="' + widthSafe +
      '" stroke-linecap="round" stroke-linejoin="round"/></g>';
  }
  return '';
}

function exportSVG(){
  if (state.elements.length === 0){ toast('بوم خالی است'); return; }
  if (window.NegarPDF && window.NegarPDF.hasAny()){
    toast('خروجی SVG از صفحات PDF پشتیبانی نمی‌کند؛ برای حفظ صفحات از PNG یا فایل .negar استفاده کنید.', true);
    return;
  }
  ensureImagesLoaded().then(function(){
    return window.NegarPDF ? window.NegarPDF.exportAll(2) : Promise.resolve();
  }).then(function(){
    var bounds = getContentBounds(40);
    if (!bounds) return;
    var bgColor = document.body.classList.contains('dark') ? '#0F0F12' : '#FFFFFF';
    var out = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
        'viewBox="' + numXML(bounds.x) + ' ' + numXML(bounds.y) + ' ' + numXML(bounds.w) + ' ' + numXML(bounds.h) + '" ' +
        'width="' + numXML(bounds.w) + '" height="' + numXML(bounds.h) + '">',
      '<rect x="' + numXML(bounds.x) + '" y="' + numXML(bounds.y) + '" width="' + numXML(bounds.w) +
        '" height="' + numXML(bounds.h) + '" fill="' + bgColor + '"/>'
    ];
    for (var i = 0; i < state.elements.length; i++){
      if (state.elements[i].isBackground) out.push(elementToSVG(state.elements[i]));
    }
    for (var j = 0; j < state.elements.length; j++){
      if (!state.elements[j].isBackground) out.push(elementToSVG(state.elements[j]));
    }
    out.push('</svg>');

    var blob = new Blob([out.join('')], { type: 'image/svg+xml;charset=utf-8' });
    var a = document.createElement('a');
    a.download = 'negar-' + Date.now() + '.svg';
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
    toast('SVG ذخیره شد ✓');
  });
}

function exportToPDF(){
  if (state.elements.length === 0){ toast('بوم خالی است'); return; }

  var doExport = function(){
    ensureImagesLoaded().then(function(){
      return window.NegarPDF ? window.NegarPDF.exportAll(2) : Promise.resolve();
    }).then(function(){
      var result = renderContentToCanvas(2);
      if (!result){ toast('محتوایی برای خروجی نیست'); return; }

      var cv = result.canvas;
      var dataURLPNG;
      try {
        dataURLPNG = cv.toDataURL('image/png');
      } catch(e){
        logger.error('PDF toDataURL failed', e);
        toast('خروجی PDF ممکن نشد (تصویر آلوده)', true);
        return;
      }

      if (window.jspdf && window.jspdf.jsPDF){
        try {
          var JS = window.jspdf.jsPDF;
          var pw = cv.width;
          var ph = cv.height;
          var orientation = pw > ph ? 'landscape' : 'portrait';
          var pdf = new JS({
            orientation: orientation,
            unit: 'px',
            format: [pw, ph],
            hotfixes: ['px_scaling'],
            compress: true
          });
          pdf.addImage(dataURLPNG, 'PNG', 0, 0, pw, ph, undefined, 'FAST');
          pdf.save('negar-' + Date.now() + '.pdf');
          toast('PDF ذخیره شد (' + Math.round(pw) + '×' + Math.round(ph) + ')');
          return;
        } catch (err){ logger.error('jsPDF failed', err); }
      }

      var w = window.open('', '_blank');
      if (!w){ toast('پاپ‌آپ مسدود شد'); return; }
      w.document.write(
        '<!DOCTYPE html><html><head><title>Negar — PDF Export</title><meta charset="utf-8">' +
        '<style>@page{margin:0;size:auto}*{margin:0;padding:0;box-sizing:border-box}html,body{background:#fff}body{display:grid;place-items:center;min-height:100vh}img{max-width:100%;max-height:100vh;object-fit:contain;display:block}@media print{body{min-height:auto}img{max-width:none;max-height:none;width:100%;height:auto}}</style>' +
        '</head><body><img src="' + dataURLPNG + '" onload="setTimeout(function(){window.focus();window.print();},350)"></body></html>'
      );
      w.document.close();
      toast('پنجره چاپ باز شد — Save as PDF را بزنید');
    });
  };

  if (document.fonts && document.fonts.ready){
    document.fonts.ready.then(doExport).catch(doExport);
  } else {
    setTimeout(doExport, 60);
  }
}

// ═════════════════════════════════════════════════════════
// HISTORY
// ═════════════════════════════════════════════════════════
var _historyDebounceTimer = null;

function pushHistory(){
  if (_historyDebounceTimer) clearTimeout(_historyDebounceTimer);
  _historyDebounceTimer = setTimeout(_doPushHistory, 30);
}

function pushHistoryImmediate(){
  if (_historyDebounceTimer) clearTimeout(_historyDebounceTimer);
  _historyDebounceTimer = null;
  _doPushHistory();
}

function _doPushHistory(){
  state.history = state.history.slice(0, state.histIdx + 1);
  var clean = state.elements.map(function(el){
    var c = Object.assign({}, el);
    delete c._img;
    return c;
  });
  state.history.push(JSON.stringify(clean));
  if (state.history.length > 60) state.history.shift();
  state.histIdx = state.history.length - 1;
  updateHist();
  saveToStorage();
  broadcastChange();
}

function undo(){
  if (!canEdit()){ denyEdit(); return; }
  if (state.histIdx <= 0) return;
  if (collab.active && collab.conns.length > 0){
    toast('توجه: واگرد در حالت هم‌کاری، تغییرات طرف مقابل را هم بازمی‌گرداند');
  }
  state.histIdx--;
  state.elements = JSON.parse(state.history[state.histIdx]);
  if (typeof resetDeltaCacheFromState === 'function') resetDeltaCacheFromState();
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (el.tool === 'image' && !imageCache[el.id] && el.src){
      var img = new Image();
      img.src = el.src;
      imageCache[el.id] = img;
      img.onload = function(){ scheduleRender(); };
    }
  }
  state.selected = {};
  scheduleRender();
  scheduleRenderLayers();
  updateHist();
  updateSelectionIndicator();
  saveToStorage();
  broadcastChange();
}

function redo(){
  if (!canEdit()){ denyEdit(); return; }
  if (state.histIdx >= state.history.length - 1) return;
  if (collab.active && collab.conns.length > 0){
    toast('توجه: ازنو در حالت هم‌کاری، تغییرات طرف مقابل را هم بازمی‌گرداند');
  }
  state.histIdx++;
  state.elements = JSON.parse(state.history[state.histIdx]);
  if (typeof resetDeltaCacheFromState === 'function') resetDeltaCacheFromState();
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (el.tool === 'image' && !imageCache[el.id] && el.src){
      var img = new Image();
      img.src = el.src;
      imageCache[el.id] = img;
      img.onload = function(){ scheduleRender(); };
    }
  }
  state.selected = {};
  scheduleRender();
  scheduleRenderLayers();
  updateHist();
  updateSelectionIndicator();
  saveToStorage();
  broadcastChange();
}

function updateHist(){
  document.getElementById('undo').disabled = state.histIdx <= 0;
  document.getElementById('redo').disabled = state.histIdx >= state.history.length - 1;
}

function moveElementBy(el, dx, dy){
  if (el.tool === 'image' || el.tool === 'stencil' || el.tool === 'pdf'){
    el.x += dx; el.y += dy;
  } else if (el.points){
    for (var i = 0; i < el.points.length; i++){
      el.points[i].x += dx; el.points[i].y += dy;
    }
  } else if (el.tool === 'text'){
    el.x += dx; el.y += dy;
  } else {
    el.x1 += dx; el.y1 += dy; el.x2 += dx; el.y2 += dy;
  }
}

// ═════════════════════════════════════════════════════════
// LAYERS PANEL
// ═════════════════════════════════════════════════════════
function layerName(el){
  switch(el.tool){
    case 'pen': return 'قلم';
    case 'highlighter': return 'هایلایت';
    case 'line': return 'خط';
    case 'arrow': return 'فلش';
    case 'rect': return 'مستطیل';
    case 'ellipse': return 'دایره';
    case 'text': return (el.text || 'متن').slice(0, 24);
    case 'image': return 'تصویر';
    case 'pdf': return 'PDF — ص ' + (el.pageNum || '?');
    case 'stencil': return 'شکل';
    case 'triangle': return 'مثلث';
    case 'right-triangle': return 'مثلث قائم';
    case 'parallelogram': return 'متوازی‌الاضلاع';
    case 'trapezoid': return 'ذوزنقه';
    case 'rhombus': return 'لوزی';
    case 'pentagon': return 'پنج‌ضلعی';
    case 'hexagon': return 'شش‌ضلعی';
    case 'octagon': return 'هشت‌ضلعی';
    case 'star': return 'ستاره';
    case 'right-angle': return 'زاویه قائمه';
    case 'coordinate-axes': return 'محور مختصات';
    case 'number-line': return 'محور اعداد';
  }
  return 'آیتم';
}
function layerIcon(el){
  var icons = {
    pen: '✎', highlighter: '✏', line: '╱', arrow: '➔',
    rect: '▭', ellipse: '◯', text: 'T', image: '🖼', stencil: '◆', pdf: '📄',
    triangle: '△', 'right-triangle': '◿', parallelogram: '▱', trapezoid: '⏢',
    rhombus: '◇', pentagon: '⬠', hexagon: '⬡', octagon: '⯃', star: '☆',
    'right-angle': '∟', 'coordinate-axes': '⊕', 'number-line': '↔'
  };
  return icons[el.tool] || '●';
}

var layersListEl = document.getElementById('layers-list');
var _layersRenderTimer = null;

function scheduleRenderLayers(){
  if (_layersRenderTimer) clearTimeout(_layersRenderTimer);
  _layersRenderTimer = setTimeout(function(){
    _layersRenderTimer = null;
    _renderLayersPanelNow();
  }, 80);
}

function renderLayersPanel(){ scheduleRenderLayers(); }

function _renderLayersPanelNow(){
  if (!layersListEl) return;
  if (!document.body.contains(layersListEl)) return;

  layersListEl.innerHTML = '';
  if (state.elements.length === 0){
    var empty = document.createElement('div');
    empty.style.cssText = 'padding:30px 16px;text-align:center;color:var(--text-3);font-size:12px';
    empty.textContent = 'هنوز چیزی روی بوم نیست';
    layersListEl.appendChild(empty);
    return;
  }
  var els = state.elements.slice().reverse();
  var frag = document.createDocumentFragment();
  for (var i = 0; i < els.length; i++){
    (function(el){
      var item = document.createElement('div');
      item.className = 'layer-item' + (state.selected[el.id] ? ' active' : '');
      item.innerHTML =
        '<span class="layer-icon">' + layerIcon(el) + '</span>' +
        '<span class="layer-name">' + escapeXML(layerName(el)) +
          (el.groupId ? '<span class="layer-group-tag">گروه</span>' : '') +
        '</span>' +
        '<button class="layer-btn' + (el.hidden ? ' off' : '') + '" data-act="vis">' +
          (el.hidden ? '🚫' : '👁') + '</button>' +
        '<button class="layer-btn' + (el.locked ? ' off' : '') + '" data-act="lock">' +
          (el.locked ? '🔒' : '🔓') + '</button>';

      item.addEventListener('click', function(ev){
        if (ev.target.closest('[data-act]')) return;
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey){
          state.selected[el.id] = !state.selected[el.id];
        } else {
          state.selected = {};
          state.selected[el.id] = true;
        }
        if (state.tool !== 'select'){
          var sb = document.querySelector('.tool[data-tool="select"]');
          if (sb) sb.click();
        }
        expandGroupsInSelection();
        scheduleRenderLayers();
        scheduleRender();
        updateSelectionIndicator();
      });
      item.querySelector('[data-act="vis"]').addEventListener('click', function(ev){
        ev.stopPropagation();
        if (!canEdit()){ denyEdit(); return; }
        el.hidden = !el.hidden;
        scheduleRenderLayers();
        scheduleRender();
        pushHistory();
      });
      item.querySelector('[data-act="lock"]').addEventListener('click', function(ev){
        ev.stopPropagation();
        if (!canEdit()){ denyEdit(); return; }
        el.locked = !el.locked;
        scheduleRenderLayers();
        pushHistory();
      });
      frag.appendChild(item);
    })(els[i]);
  }
  layersListEl.appendChild(frag);
}

// ═════════════════════════════════════════════════════════
// STENCIL LIBRARY
// ═════════════════════════════════════════════════════════
var STENCILS = [
  { name: 'مستطیل فرایند', w: 100, h: 60, path: 'M0 0 L100 0 L100 60 L0 60 Z' },
  { name: 'تصمیم', w: 100, h: 60, path: 'M50 0 L100 30 L50 60 L0 30 Z' },
  { name: 'شروع/پایان', w: 100, h: 60, path: 'M20 0 L80 0 Q100 0 100 30 Q100 60 80 60 L20 60 Q0 60 0 30 Q0 0 20 0 Z' },
  { name: 'پایگاه داده', w: 100, h: 80, path: 'M0 12 Q0 0 50 0 Q100 0 100 12 L100 68 Q100 80 50 80 Q0 80 0 68 Z M0 12 Q0 24 50 24 Q100 24 100 12 M0 45 Q0 57 50 57 Q100 57 100 45' },
  { name: 'سند', w: 100, h: 80, path: 'M0 0 L100 0 L100 65 L60 65 L50 80 L40 65 L0 65 Z' },
  { name: 'ابر', w: 100, h: 60, path: 'M25 55 Q5 55 5 42 Q5 28 22 28 Q25 10 45 10 Q65 10 72 22 Q92 22 92 40 Q92 55 75 55 Z' },
  { name: 'ستاره', w: 100, h: 100, path: 'M50 5 L61 40 L98 40 L68 62 L79 96 L50 74 L21 96 L32 62 L2 40 L39 40 Z' },
  { name: 'قلب', w: 100, h: 100, path: 'M50 88 Q10 55 10 32 Q10 12 28 12 Q42 12 50 25 Q58 12 72 12 Q90 12 90 32 Q90 55 50 88 Z' },
  { name: 'فلش بلوکی', w: 100, h: 60, path: 'M0 20 L60 20 L60 5 L100 30 L60 55 L60 40 L0 40 Z' },
  { name: 'مستطیل گرد', w: 100, h: 60, path: 'M15 0 L85 0 Q100 0 100 15 L100 45 Q100 60 85 60 L15 60 Q0 60 0 45 L0 15 Q0 0 15 0 Z' },
  { name: 'چند ضلعی', w: 100, h: 100, path: 'M50 3 L97 27 L97 73 L50 97 L3 73 L3 27 Z' },
  { name: 'یادداشت', w: 90, h: 90, path: 'M0 0 L70 0 L90 20 L90 90 L0 90 Z M70 0 L70 20 L90 20' }
];

function buildStencilGrid(){
  var grid = document.getElementById('stencil-grid');
  if (!grid) return;
  grid.innerHTML = '';
  STENCILS.forEach(function(st){
    var btn = document.createElement('button');
    btn.className = 'stencil-btn';
    btn.title = st.name;
    btn.setAttribute('aria-label', st.name);
    var vb = '0 0 ' + st.w + ' ' + st.h;
    btn.innerHTML = '<svg viewBox="' + vb + '" preserveAspectRatio="xMidYMid meet"><path d="' + st.path + '"/></svg>';
    btn.addEventListener('click', function(){ insertStencil(st); });
    grid.appendChild(btn);
  });
}
buildStencilGrid();

function insertStencil(st){
  if (!canEdit()){ denyEdit(); return; }
  var vw = window.innerWidth / state.viewport.z;
  var targetW = Math.min(180, vw * 0.2);
  var scale = targetW / st.w;
  var w = st.w * scale;
  var h = st.h * scale;
  var cx = (-state.viewport.x + window.innerWidth / 2) / state.viewport.z - w / 2;
  var cy = (-state.viewport.y + window.innerHeight / 2) / state.viewport.z - h / 2;

  var id = uid();
  var newEl = {
    id: id,
    tool: 'stencil',
    path: st.path,
    baseW: st.w, baseH: st.h,
    x: cx, y: cy, w: w, h: h,
    color: state.color,
    fill: state.fill,
    width: state.width,
    opacity: state.opacity
  };
  var clean = sanitizeElement(newEl);
  if (!clean){ toast('شکل نامعتبر', true); return; }
  state.elements.push(clean);
  state.selected = {};
  state.selected[clean.id] = true;
  if (state.tool !== 'select'){
    var sb = document.querySelector('.tool[data-tool="select"]');
    if (sb) sb.click();
  }
  pushHistory();
  scheduleRender();
  scheduleRenderLayers();
  updateSelectionIndicator();
  toast('شکل اضافه شد: ' + st.name);
  document.getElementById('stencil-panel').classList.remove('open');
}

// ═════════════════════════════════════════════════════════
// SHARE
// ═════════════════════════════════════════════════════════
function copyToClipboard(text){
  if (navigator.clipboard && navigator.clipboard.writeText){
    return navigator.clipboard.writeText(text);
  }
  return new Promise(function(resolve){
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch(e){}
    ta.remove();
    resolve();
  });
}

function shareViaURL(){
  if (window.NegarPDF && window.NegarPDF.hasAny()){
    toast('PDF در لینک اشتراک‌گذاری جا نمی‌شود؛ از فایل .negar استفاده کنید.', true);
    return;
  }
  if (!window.LZString){ toast('LZ-String لود نشد', true); return; }
  if (state.elements.length === 0){ toast('بوم خالی است'); return; }
  try {
    var totalImg = 0;
    for (var i = 0; i < state.elements.length; i++){
      if (state.elements[i].tool === 'image') totalImg += (state.elements[i].src || '').length;
    }
    if (totalImg > 60000){
      toast('تصاویر بزرگ‌اند — از فایل .negar استفاده کن', true);
      return;
    }
    var json = JSON.stringify(state.elements);
    var compressed = LZString.compressToEncodedURIComponent(json);
    if (compressed.length > 32000){
      toast('بوم بزرگ‌تر از حد URL است — از فایل استفاده کن', true);
      return;
    }
    var url = location.origin + location.pathname + '#b=' + compressed;
    history.replaceState(null, '', url);
    copyToClipboard(url).then(function(){
      toast('لینک کپی شد ✓ (' + compressed.length + ' کاراکتر)');
    });
  } catch(e){
    logger.error('shareViaURL', e);
    toast('خطا در ساخت لینک', true);
  }
}

function loadFromURLHash(){
  if (!location.hash || location.hash.indexOf('#b=') !== 0) return false;
  if (!window.LZString) return false;
  try {
    var compressed = location.hash.slice(3);
    if (compressed.length > 100000) return false;
    var json = LZString.decompressFromEncodedURIComponent(compressed);
    if (!json) return false;
    var els = JSON.parse(json);
    if (!Array.isArray(els) || els.length === 0) return false;
    var validated = sanitizeElementsList(els);
    if (validated.length === 0) return false;

    // Confirm before overwriting existing content
    var hadContent = state.elements.length > 0;
    if (hadContent){
      if (!confirm('این لینک حاوی یک بوم است. محتوای فعلی شما با آن جایگزین می‌شود. ادامه؟')){
        history.replaceState(null, '', location.pathname);
        return false;
      }
      // Backup previous content
      try {
        var backup = JSON.stringify(state.elements).slice(0, 4 * 1024 * 1024);
        localStorage.setItem('negar-url-backup', backup);
      } catch(e){}
    }

    for (var i = 0; i < validated.length; i++){
      if (validated[i].tool === 'image' && validated[i].src){
        var img = new Image();
        img.src = validated[i].src;
        imageCache[validated[i].id] = img;
        img.onload = function(){ scheduleRender(); };
      }
    }
    state.elements = validated;
    history.replaceState(null, '', location.pathname);
    return true;
  } catch(e){
    logger.warn('loadFromURLHash', e);
    return false;
  }
}

function exportNegarFile(){
  if (state.elements.length === 0){ toast('بوم خالی است'); return; }
  var data = {
    version: APP_VERSION,
    app: 'negar',
    savedAt: Date.now(),
    elements: state.elements,
    pdfBlobs: window.NegarPDF ? window.NegarPDF.exportBlobs() : {}
  };
  var pdfIds = Object.keys(data.pdfBlobs || {});
  if (pdfIds.length){
    var approxBytes = 0;
    pdfIds.forEach(function(id){
      approxBytes += Math.floor((data.pdfBlobs[id].base64 || '').length * 3 / 4);
    });
    if (approxBytes > 4 * 1024 * 1024 &&
        !confirm('فایل .negar شامل PDF و حدود ' + (approxBytes / 1024 / 1024).toFixed(1) +
          ' مگابایت داده است. ادامه می‌دهید؟')) return;
  }
  var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  var a = document.createElement('a');
  a.download = 'negar-' + Date.now() + '.negar';
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  toast('فایل .negar ذخیره شد');
}

// ═════════════════════════════════════════════════════════
// IMPORT
// ═════════════════════════════════════════════════════════
async function importNegarData(text){
  try {
    if (typeof text !== 'string' || text.length > 100 * 1024 * 1024){
      toast('فایل بیش از حد بزرگ است', true);
      return;
    }
    var data = JSON.parse(text);
    var els = Array.isArray(data) ? data : data.elements;
    if (!Array.isArray(els)) throw new Error('invalid');
    if (els.length > MAX_IMPORT_ELEMENTS){
      toast('تعداد المان‌ها بیش از حد مجاز است (حداکثر ' + MAX_IMPORT_ELEMENTS + ')', true);
      return;
    }
    if (data && data.pdfBlobs && window.NegarPDF){
      await window.NegarPDF.importBlobs(data.pdfBlobs);
    }
    var valid = sanitizeElementsList(els);
    if (valid.length === 0){
      toast('هیچ المان معتبری یافت نشد', true);
      return;
    }
    // Element IDs are used by selection, history, layers and imageCache.
    // Make every imported ID unique against both the current canvas and this import.
    var usedIds = Object.create(null);
    for (var existingIndex = 0; existingIndex < state.elements.length; existingIndex++){
      if (state.elements[existingIndex].id) usedIds[state.elements[existingIndex].id] = true;
    }
    for (var i = 0; i < valid.length; i++){
      if (!valid[i].id || usedIds[valid[i].id]){
        do { valid[i].id = uid(); } while (usedIds[valid[i].id]);
      }
      usedIds[valid[i].id] = true;
    }
    for (var i = 0; i < valid.length; i++){
      if (valid[i].tool === 'image' && valid[i].src){
        var img = new Image();
        img.src = valid[i].src;
        imageCache[valid[i].id] = img;
        img.onload = function(){ scheduleRender(); };
      }
    }
    state.elements = state.elements.concat(valid);
    state.selected = {};
    if (window.NegarPDF) window.NegarPDF.restoreAll().catch(function(e){
      logger.warn('PDF restore after import failed', e);
    });
    pushHistory();
    scheduleRender();
    scheduleRenderLayers();
    var rejected = els.length - valid.length;
    var msg = valid.length + ' آیتم بارگذاری شد';
    if (rejected > 0) msg += ' — ' + rejected + ' رد شد';
    toast(msg, rejected > 0);
  } catch(e){
    logger.error('import', e);
    toast('فایل نامعتبر', true);
  }
}

// ═════════════════════════════════════════════════════════
// COLLABORATION (PeerJS)
// ═════════════════════════════════════════════════════════
var COLLAB_SESSION_KEY = 'negar-collab-session';
var COLLAB_CLIENT_KEY  = 'negar-collab-client-id';
var COLLAB_TOKEN_KEY   = 'negar-collab-client-token';
var COLLAB_MAX_MEMBERS = 100;
var COLLAB_PATCH_DEBOUNCE = 110;
var COLLAB_MEMBERS_DEBOUNCE = 300;
var COLLAB_CACHE_DEBOUNCE = 1200;
var COLLAB_COMPRESS_THRESHOLD = 1200;

function membersCacheKey(roomId){
  return 'negar-collab-members-' + (roomId || 'default');
}

function getMyClientId(){
  var id = null;
  try { id = localStorage.getItem(COLLAB_CLIENT_KEY); } catch(e){}
  if (!id || !RE_CLIENT.test(id)){
    id = 'c_' + secureId(16);
    try { localStorage.setItem(COLLAB_CLIENT_KEY, id); } catch(e){}
  }
  return id;
}
function getMyToken(){
  var t = null;
  try { t = localStorage.getItem(COLLAB_TOKEN_KEY); } catch(e){}
  if (!t || !RE_TOKEN.test(t)){
    t = secureId(32);
    try { localStorage.setItem(COLLAB_TOKEN_KEY, t); } catch(e){}
  }
  return t;
}
function getSession(){
  try {
    var s = localStorage.getItem(COLLAB_SESSION_KEY);
    return s ? JSON.parse(s) : null;
  } catch(e){ return null; }
}
function setSession(s){
  try { localStorage.setItem(COLLAB_SESSION_KEY, JSON.stringify(s)); } catch(e){}
}
function clearSession(){
  try { localStorage.removeItem(COLLAB_SESSION_KEY); } catch(e){}
}
function loadMembersCache(roomId){
  try {
    var s = localStorage.getItem(membersCacheKey(roomId));
    var obj = s ? (JSON.parse(s) || {}) : {};
    if (!isPlainObject(obj)) return {};
    var clean = Object.create(null);
    for (var id in obj){
      if (!RE_CLIENT.test(id)) continue;
      var m = obj[id];
      if (!isPlainObject(m)) continue;
      clean[id] = {
        name: (typeof m.name === 'string' ? m.name.slice(0, 24) : 'ناشناس'),
        canDraw: !!m.canDraw,
        isHost: !!m.isHost,
        token: (typeof m.token === 'string' && RE_TOKEN.test(m.token)) ? m.token : null
      };
    }
    return clean;
  } catch(e){ return {}; }
}
function wipeMembersCache(roomId){
  try { localStorage.removeItem(membersCacheKey(roomId)); } catch(e){}
}

var collab = {
  peer: null,
  conns: [],
  guestConn: null,
  members: Object.create(null),
  roomId: null,
  isHost: false,
  active: false,
  connecting: false,
  canDraw: true,
  canDrawReceived: false,
  myClientId: getMyClientId(),
  myToken: getMyToken(),
  myName: '',
  reconnectTimer: null,
  reconnectAttempt: 0,
  intentionalClose: false,
  hostClaimRetries: 0,
  deltaCache: Object.create(null),
  dirtySinceLastPatch: false,
  memberBroadcastTimer: null,
  cacheSaveTimer: null,
  msgRate: Object.create(null)
};

function packMessage(obj, threshold){
  threshold = threshold || COLLAB_COMPRESS_THRESHOLD;
  var json = JSON.stringify(obj);
  if (json.length > threshold && window.LZString){
    try {
      return { t: 'z', d: LZString.compressToUTF16(json) };
    } catch(e){}
  }
  return { t: 'j', d: json };
}
function unpackMessage(msg){
  if (!msg) return null;
  if (msg.t === 'z'){
    if (typeof msg.d !== 'string' || msg.d.length > MAX_MESSAGE_BYTES) return null;
    try {
      var json = LZString.decompressFromUTF16(msg.d);
      if (!json || json.length > MAX_MESSAGE_BYTES) return null;
      return JSON.parse(json);
    } catch(e){ return null; }
  }
  if (msg.t === 'j'){
    if (typeof msg.d !== 'string' || msg.d.length > MAX_MESSAGE_BYTES) return null;
    try { return JSON.parse(msg.d); } catch(e){ return null; }
  }
  return null;
}

function rateLimitOk(clientId){
  var now = Date.now();
  var bucket = collab.msgRate[clientId];
  if (!bucket || now - bucket.start > 1000){
    collab.msgRate[clientId] = { start: now, count: 1 };
    return true;
  }
  bucket.count++;
  return bucket.count <= MAX_MSG_RATE_PER_SEC;
}

function resetDeltaCacheFromState(){
  collab.deltaCache = Object.create(null);
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    try { collab.deltaCache[el.id] = JSON.stringify(el); } catch(e){}
  }
}

function computeDeltaOps(){
  var ops = [];
  var presentIds = Object.create(null);
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    presentIds[el.id] = true;
    var json;
    try { json = JSON.stringify(el); } catch(e){ json = ''; }
    if (collab.deltaCache[el.id] !== json){
      ops.push({ op: 'u', el: el });
      collab.deltaCache[el.id] = json;
    }
  }
  for (var id in collab.deltaCache){
    if (!presentIds[id]){
      ops.push({ op: 'd', id: id });
      delete collab.deltaCache[id];
    }
  }
  return ops;
}

function applyDeltaOps(ops){
  if (!ops || !ops.length) return false;
  var idxMap = Object.create(null);
  for (var i = 0; i < state.elements.length; i++){
    idxMap[state.elements[i].id] = i;
  }
  var changed = false;
  for (var j = 0; j < ops.length; j++){
    var op = ops[j];
    if (!isPlainObject(op)) continue;
    if (op.op === 'u'){
      var clean = sanitizeElement(op.el);
      if (!clean) continue;
      var idx = idxMap[clean.id];
      if (idx != null){
        state.elements[idx] = clean;
      } else {
        idxMap[clean.id] = state.elements.length;
        state.elements.push(clean);
      }
      try { collab.deltaCache[clean.id] = JSON.stringify(clean); } catch(e){}
      changed = true;
    } else if (op.op === 'd'){
      if (typeof op.id !== 'string' || !RE_ID.test(op.id)) continue;
      var idx2 = idxMap[op.id];
      if (idx2 != null){
        state.elements[idx2] = null;
        delete collab.deltaCache[op.id];
        changed = true;
      }
    }
  }
  if (changed){
    var filtered = [];
    for (var k = 0; k < state.elements.length; k++){
      if (state.elements[k] !== null) filtered.push(state.elements[k]);
    }
    state.elements = filtered;
  }
  return changed;
}

function rehydrateImages(){
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!el.id) el.id = uid();
    if (el.tool === 'image' && el.src && !imageCache[el.id]){
      var img = new Image();
      img.src = el.src;
      imageCache[el.id] = img;
      img.onload = function(){ scheduleRender(); };
    }
  }
}

function memberList(){
  var arr = [];
  for (var id in collab.members){
    var m = collab.members[id];
    if (!m) continue;
    arr.push({
      clientId: m.clientId,
      name: m.name,
      canDraw: !!m.canDraw,
      online: !!m.online,
      isHost: !!m.isHost
    });
  }
  return arr;
}

function onlineMemberCount(){
  var n = 0;
  for (var id in collab.members){
    if (collab.members[id] && collab.members[id].online) n++;
  }
  return n || 1;
}

function saveMembersCacheNow(){
  if (!collab.isHost) return;
  try {
    var cache = Object.create(null);
    for (var id in collab.members){
      var m = collab.members[id];
      if (!m) continue;
      cache[id] = { name: m.name, canDraw: m.canDraw, isHost: m.isHost, token: m.token || null };
    }
    localStorage.setItem(membersCacheKey(collab.roomId), JSON.stringify(cache));
  } catch(e){}
}

function scheduleCacheSave(){
  if (collab.cacheSaveTimer) return;
  collab.cacheSaveTimer = setTimeout(function(){
    collab.cacheSaveTimer = null;
    saveMembersCacheNow();
  }, COLLAB_CACHE_DEBOUNCE);
}

function updateCollabBadge(){
  var badge = document.getElementById('collab-badge');
  if (!badge) return;
  var idle = document.getElementById('collab-idle');
  var active = document.getElementById('collab-active');
  var codeEl = document.getElementById('collab-code');
  var roleLabel = document.getElementById('collab-role-label');
  var viewerBanner = document.getElementById('collab-viewer-banner');
  var recon = document.getElementById('collab-reconnect');

  if (collab.active || collab.roomId){
    badge.classList.add('show');
    var memberCount = onlineMemberCount();

    var roleText = collab.isHost
      ? 'میزبان'
      : (collab.canDraw ? 'ویرایشگر' : 'تماشاچی');
    badge.querySelector('.collab-text').textContent =
      roleText + ' • ' + memberCount + ' نفر';

    if (idle) idle.style.display = 'none';
    if (active) active.style.display = 'block';
    if (codeEl) codeEl.textContent = collab.roomId || '';
    if (roleLabel){
      roleLabel.textContent = collab.isHost
        ? 'میزبان اتاق'
        : (collab.canDraw ? 'شما ویرایشگر هستید' : 'شما فقط تماشاچی هستید');
    }
    if (viewerBanner){
      viewerBanner.classList.toggle('show', !collab.isHost && !collab.canDraw);
    }
    if (recon){
      recon.classList.toggle('show', !collab.active);
    }
  } else {
    badge.classList.remove('show');
    if (idle) idle.style.display = 'block';
    if (active) active.style.display = 'none';
  }
}

function updateCollabMembersUI(){
  var container = document.getElementById('collab-members');
  if (!container) return;
  var countEl = document.getElementById('collab-member-count');

  var members = [];
  for (var id in collab.members) if (collab.members[id]) members.push(collab.members[id]);
  members.sort(function(a, b){
    if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
    if (a.online !== b.online) return a.online ? -1 : 1;
    return (a.name || '').localeCompare(b.name || '');
  });

  if (countEl) countEl.textContent = members.length;

  // Build with DOM to avoid XSS via names / ids
  container.innerHTML = '';
  for (var k = 0; k < members.length; k++){
    var m = members[k];
    var isMe = (m.clientId === collab.myClientId);
    var initial = (m.name || '?').trim().charAt(0).toUpperCase() || '?';

    var row = document.createElement('div');
    row.className = 'collab-member' +
      (m.online ? '' : ' offline') +
      (m.isHost ? ' is-host' : '');

    var avatar = document.createElement('span');
    avatar.className = 'collab-avatar';
    avatar.textContent = initial;
    row.appendChild(avatar);

    var nameEl = document.createElement('span');
    nameEl.className = 'collab-member-name';
    nameEl.textContent = m.name || 'ناشناس';
    if (isMe){
      var youEl = document.createElement('span');
      youEl.style.cssText = 'color:var(--text-3);font-weight:400';
      youEl.textContent = ' (شما)';
      nameEl.appendChild(youEl);
    }
    row.appendChild(nameEl);

    var dot = document.createElement('span');
    dot.className = 'collab-online-dot' + (m.online ? ' on' : '');
    row.appendChild(dot);

    if (collab.isHost && !m.isHost){
      var lab = document.createElement('label');
      lab.className = 'collab-perm';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!m.canDraw;
      cb.setAttribute('data-client', m.clientId);
      cb.addEventListener('change', function(){
        setMemberPermission(this.getAttribute('data-client'), this.checked);
      });
      lab.appendChild(cb);
      var labSpan = document.createElement('span');
      labSpan.textContent = 'اجازه کشیدن';
      lab.appendChild(labSpan);
      row.appendChild(lab);
    } else if (!m.isHost){
      var badge = document.createElement('span');
      badge.className = 'collab-perm-badge ' + (m.canDraw ? 'allow' : 'deny');
      badge.textContent = m.canDraw ? '✓ مجاز' : '✗ تماشاچی';
      row.appendChild(badge);
    } else {
      var hostBadge = document.createElement('span');
      hostBadge.className = 'collab-perm-badge allow';
      hostBadge.textContent = 'میزبان';
      row.appendChild(hostBadge);
    }

    if (collab.isHost && !m.isHost && !m.online){
      var rm = document.createElement('button');
      rm.className = 'collab-member-remove';
      rm.title = 'حذف از لیست';
      rm.textContent = '×';
      // Capture this row's client ID; `var m` is function-scoped and
      // otherwise every remove button can target the final loop member.
      rm.addEventListener('click', (function(clientId){
        return function(ev){
          ev.stopPropagation();
          if (collab.members[clientId]){
            delete collab.members[clientId];
            scheduleCacheSave();
            scheduleMembersBroadcast();
            updateCollabMembersUI();
            updateCollabBadge();
          }
        };
      })(m.clientId));
      row.appendChild(rm);
    }

    container.appendChild(row);
  }
}

function setMemberPermission(clientId, canDraw){
  if (!collab.isHost) return;
  if (!RE_CLIENT.test(clientId)) return;
  var m = collab.members[clientId];
  if (!m || m.isHost) return;
  m.canDraw = !!canDraw;
  scheduleCacheSave();
  scheduleMembersBroadcast();
  updateCollabMembersUI();
  toast((canDraw ? 'اجازه کشیدن داده شد به ' : 'اجازه کشیدن گرفته شد از ') + (m.name || 'کاربر'));
}

function startCollabHost(name, reuseCode){
  if (collab.active || collab.connecting) return;
  if (!window.Peer){ toast('PeerJS لود نشد', true); return; }
  name = (name || '').trim();
  if (!name){ toast('نام خود را وارد کنید'); return; }

  collab.connecting = true;
  collab.roomId = reuseCode && RE_ROOM.test(reuseCode) ? reuseCode : ('negar-' + secureId(8));
  collab.isHost = true;
  collab.myName = name.slice(0, 24);
  collab.canDraw = true;
  collab.intentionalClose = false;
  collab.hostClaimRetries = 0;
  collab.members = Object.create(null);

  collab.members[collab.myClientId] = {
    clientId: collab.myClientId,
    token: collab.myToken,
    name: collab.myName,
    canDraw: true,
    online: true,
    isHost: true
  };

  var cache = loadMembersCache(collab.roomId);
  for (var id in cache){
    if (id === collab.myClientId) continue;
    if (!RE_CLIENT.test(id)) continue;
    var m = cache[id];
    collab.members[id] = {
      clientId: id,
      token: m.token || null,
      name: m.name,
      canDraw: !!m.canDraw,
      online: false,
      isHost: false
    };
  }

  setSession({ role: 'host', roomId: collab.roomId, name: collab.myName });
  resetDeltaCacheFromState();
  updateCollabBadge();
  updateCollabMembersUI();

  createHostPeer(collab.roomId);
}

function createHostPeer(code){
  try { if (collab.peer) collab.peer.destroy(); } catch(e){}
  collab.peer = new Peer(code, { debug: 0 });

  collab.peer.on('open', function(){
    collab.active = true;
    collab.connecting = false;
    collab.hostClaimRetries = 0;
    resetDeltaCacheFromState();
    updateCollabBadge();
    updateCollabMembersUI();
    scheduleMembersBroadcast();
    toast('اتاق آماده است — کد: ' + code);
  });

  collab.peer.on('connection', function(conn){ setupHostConn(conn); });

  collab.peer.on('error', function(err){
    logger.warn('host peer error', err);
    collab.connecting = false;
    if (err && err.type === 'unavailable-id' && collab.isHost && collab.hostClaimRetries < 12){
      collab.hostClaimRetries++;
      var backoff = 500 * collab.hostClaimRetries + Math.random() * 500;
      setTimeout(function(){
        if (!collab.intentionalClose && collab.isHost) createHostPeer(code);
      }, backoff);
      return;
    }
    if (err && err.type === 'peer-unavailable') return;
    toast('خطای اتصال: ' + ((err && err.type) || 'unknown'), true);
  });

  collab.peer.on('disconnected', function(){
    if (!collab.intentionalClose){
      try { collab.peer.reconnect(); } catch(e){}
    }
  });
}

function setupHostConn(conn){
  collab.conns.push(conn);
  var registeredClientId = null;
  var helloReceived = false;

  conn.on('data', function(raw){
    var data = unpackMessage(raw);
    if (!data || typeof data.type !== 'string') return;

    if (!helloReceived && data.type !== 'hello') return;

    if (data.type === 'hello'){
      if (helloReceived) return; // only one hello per connection
      if (typeof data.clientId !== 'string' || !RE_CLIENT.test(data.clientId)) return;
      if (typeof data.token !== 'string' || !RE_TOKEN.test(data.token)) return;

      // Prevent host impersonation
      if (collab.members[data.clientId] && collab.members[data.clientId].isHost) return;

      var online = onlineMemberCount();
      var existing = collab.members[data.clientId];
      var isReturning = !!existing;
      if (!isReturning && online >= COLLAB_MAX_MEMBERS){
        try {
          conn.send(packMessage({
            type: 'rejected',
            reason: 'room-full',
            max: COLLAB_MAX_MEMBERS
          }));
        } catch(e){}
        setTimeout(function(){ try { conn.close(); } catch(e){} }, 500);
        return;
      }

      // Token check for returning clients
      if (existing && existing.token && existing.token !== data.token) {
        // identity mismatch — reject
        try { conn.send(packMessage({ type: 'rejected', reason: 'identity' })); } catch(e){}
        setTimeout(function(){ try { conn.close(); } catch(e){} }, 300);
        return;
      }

      // Default: new members are viewers
      var canDraw = existing ? !!existing.canDraw : false;
      collab.members[data.clientId] = {
        clientId: data.clientId,
        token: data.token,
        name: (typeof data.name === 'string' ? data.name.slice(0, 24) : 'ناشناس'),
        canDraw: canDraw,
        online: true,
        isHost: false
      };
      conn._clientId = data.clientId;
      helloReceived = true;
      registeredClientId = data.clientId;

      try {
        conn.send(packMessage({
          type: 'welcome',
          you: { clientId: data.clientId, canDraw: canDraw },
          members: memberList(),
          elements: state.elements
        }, 400));
      } catch(e){}

      scheduleCacheSave();
      scheduleMembersBroadcast();
      updateCollabMembersUI();
      updateCollabBadge();
    }

    else if (data.type === 'patch'){
      if (!registeredClientId) return;
      if (!rateLimitOk(registeredClientId)) return;
      var me = collab.members[registeredClientId];
      if (!me || !me.canDraw) return;
      var changed = applyDeltaOps(data.ops);
      if (changed){
        scheduleRender();
        scheduleRenderLayers();
        var relay = packMessage({ type: 'patch', ops: data.ops });
        for (var i = 0; i < collab.conns.length; i++){
          if (collab.conns[i] !== conn){
            try { collab.conns[i].send(relay); } catch(e){}
          }
        }
      }
    }

    else if (data.type === 'bye'){
      if (registeredClientId && collab.members[registeredClientId]){
        collab.members[registeredClientId].online = false;
      }
      scheduleCacheSave();
      scheduleMembersBroadcast();
      updateCollabMembersUI();
      updateCollabBadge();
    }
  });

  conn.on('close', function(){
    collab.conns = collab.conns.filter(function(c){ return c !== conn; });
    if (registeredClientId && collab.members[registeredClientId]){
      collab.members[registeredClientId].online = false;
    }
    scheduleCacheSave();
    scheduleMembersBroadcast();
    updateCollabMembersUI();
    updateCollabBadge();
  });

  conn.on('error', function(e){ logger.warn('host conn error', e); });
}

function actuallyBroadcastMembers(){
  if (!collab.isHost) return;
  saveMembersCacheNow();
  var msg = packMessage({ type: 'members', members: memberList() }, 400);
  for (var i = 0; i < collab.conns.length; i++){
    try { collab.conns[i].send(msg); } catch(e){}
  }
}

function scheduleMembersBroadcast(){
  if (!collab.isHost) return;
  if (collab.memberBroadcastTimer) return;
  collab.memberBroadcastTimer = setTimeout(function(){
    collab.memberBroadcastTimer = null;
    actuallyBroadcastMembers();
  }, COLLAB_MEMBERS_DEBOUNCE);
}

function startCollabJoin(code, name){
  if (collab.active || collab.connecting) return;
  if (!window.Peer){ toast('PeerJS لود نشد', true); return; }
  code = (code || '').trim();
  name = (name || '').trim();
  if (!name){ toast('نام خود را وارد کنید'); return; }
  if (!code){ toast('کد اتاق را وارد کنید'); return; }
  if (!RE_ROOM.test(code)){ toast('فرمت کد اتاق صحیح نیست', true); return; }

  collab.connecting = true;
  collab.roomId = code;
  collab.isHost = false;
  collab.myName = name.slice(0, 24);
  collab.intentionalClose = false;
  collab.reconnectAttempt = 0;
  collab.canDrawReceived = false;
  collab.canDraw = false;

  collab.members = Object.create(null);
  collab.members[collab.myClientId] = {
    clientId: collab.myClientId,
    token: collab.myToken,
    name: collab.myName,
    canDraw: false,
    online: true,
    isHost: false
  };

  setSession({ role: 'guest', roomId: code, name: collab.myName });
  resetDeltaCacheFromState();
  updateCollabBadge();
  updateCollabMembersUI();

  createGuestPeerAndConnect();
}

function createGuestPeerAndConnect(){
  try { if (collab.peer) collab.peer.destroy(); } catch(e){}
  collab.peer = new Peer(null, { debug: 0 });

  collab.peer.on('open', function(){
    var conn = collab.peer.connect(collab.roomId, { reliable: true });
    collab.guestConn = conn;
    setupGuestConn(conn);
  });

  collab.peer.on('error', function(err){
    logger.warn('guest peer error', err);
    collab.connecting = false;
    if (err && err.type === 'peer-unavailable'){
      toast('اتاق پیدا نشد — کد را بررسی کنید', true);
      clearSession();
      stopCollab();
      return;
    }
    if (err && (err.type === 'network' || err.type === 'server-error')){
      scheduleGuestReconnect();
    }
  });

  collab.peer.on('disconnected', function(){
    if (!collab.intentionalClose){
      try { collab.peer.reconnect(); } catch(e){}
    }
  });
}

function setupGuestConn(conn){
  conn.on('open', function(){
    collab.active = true;
    collab.connecting = false;
    collab.reconnectAttempt = 0;
    try {
      conn.send(packMessage({
        type: 'hello',
        clientId: collab.myClientId,
        token: collab.myToken,
        name: collab.myName
      }));
    } catch(e){}
    updateCollabBadge();
  });

  conn.on('data', function(raw){
    var data = unpackMessage(raw);
    if (!data || typeof data.type !== 'string') return;

    if (data.type === 'welcome'){
      // Backup local canvas before overwriting
      var hadContent = state.elements.length > 0;
      if (hadContent){
        try {
          localStorage.setItem('negar-before-collab', JSON.stringify(state.elements).slice(0, 4 * 1024 * 1024));
        } catch(e){}
      }

      collab.members = Object.create(null);
      if (Array.isArray(data.members)){
        data.members.forEach(function(m){
          if (!isPlainObject(m) || !RE_CLIENT.test(m.clientId)) return;
          collab.members[m.clientId] = {
            clientId: m.clientId,
            name: (typeof m.name === 'string' ? m.name.slice(0, 24) : 'ناشناس'),
            canDraw: !!m.canDraw,
            online: !!m.online,
            isHost: !!m.isHost
          };
        });
      }
      if (data.you && RE_CLIENT.test(data.you.clientId)){
        var prev = collab.canDraw;
        collab.canDraw = !!data.you.canDraw;
        if (collab.canDrawReceived && prev !== collab.canDraw){
          toast(collab.canDraw ? 'اجازه کشیدن داده شد ✓' : 'اجازه کشیدن لغو شد');
        }
        collab.canDrawReceived = true;
      }

      var incoming = sanitizeElementsList(data.elements);
      state.elements = incoming;
      rehydrateImages();
      resetDeltaCacheFromState();
      scheduleRender();
      scheduleRenderLayers();
      updateCollabMembersUI();
      updateCollabBadge();
      toast('به اتاق متصل شدید');
    }

    else if (data.type === 'members'){
      collab.members = Object.create(null);
      var prevCanDraw = collab.canDraw;
      if (Array.isArray(data.members)){
        data.members.forEach(function(m){
          if (!isPlainObject(m) || !RE_CLIENT.test(m.clientId)) return;
          collab.members[m.clientId] = {
            clientId: m.clientId,
            name: (typeof m.name === 'string' ? m.name.slice(0, 24) : 'ناشناس'),
            canDraw: !!m.canDraw,
            online: !!m.online,
            isHost: !!m.isHost
          };
          if (m.clientId === collab.myClientId){
            collab.canDraw = !!m.canDraw;
          }
        });
      }
      if (collab.canDrawReceived && prevCanDraw !== collab.canDraw){
        toast(collab.canDraw ? 'اجازه کشیدن داده شد ✓' : 'اجازه کشیدن لغو شد');
      }
      collab.canDrawReceived = true;
      updateCollabMembersUI();
      updateCollabBadge();
    }

    else if (data.type === 'patch'){
      var changed = applyDeltaOps(data.ops);
      if (changed){
        scheduleRender();
        scheduleRenderLayers();
      }
    }

    else if (data.type === 'rejected'){
      if (data.reason === 'room-full'){
        toast('اتاق پر است (حداکثر ' + (data.max || 100) + ' نفر)', true);
      } else if (data.reason === 'identity'){
        toast('خطای هویت — دوباره تلاش کنید', true);
      } else {
        toast('اتصال رد شد', true);
      }
      clearSession();
      stopCollab();
      return;
    }

    else if (data.type === 'host-left'){
      toast('میزبان اتاق را ترک کرد', true);
      collab.active = false;
      updateCollabBadge();
      scheduleGuestReconnect();
    }
  });

  conn.on('close', function(){
    if (collab.intentionalClose) return;
    collab.active = false;
    updateCollabBadge();
    scheduleGuestReconnect();
  });

  conn.on('error', function(e){ logger.warn('guest conn error', e); });
}

function scheduleGuestReconnect(){
  if (collab.intentionalClose || collab.isHost) return;
  if (collab.reconnectAttempt >= 15){
    toast('اتصال مجدد ناموفق بود — از اتاق خارج شدید', true);
    clearSession();
    stopCollab();
    return;
  }
  collab.reconnectAttempt++;
  var base = Math.min(20000, 800 * Math.pow(1.5, Math.min(collab.reconnectAttempt, 10)));
  var jitter = Math.random() * base * 0.5;
  var delay = base + jitter;
  var sec = Math.round(delay / 1000);
  if (collab.reconnectAttempt <= 2){
    toast('اتصال قطع شد — تلاش مجدد در ' + sec + ' ثانیه');
  }
  clearTimeout(collab.reconnectTimer);
  collab.reconnectTimer = setTimeout(function(){
    if (collab.intentionalClose || collab.isHost) return;
    createGuestPeerAndConnect();
  }, delay);
}

var _collabBroadcastTimer = null;
function broadcastChange(){
  if (!collab.active) return;
  if (collab.isHost){
    if (collab.conns.length === 0) return;
  } else {
    if (!collab.canDraw) return;
    if (!collab.guestConn) return;
  }
  clearTimeout(_collabBroadcastTimer);
  _collabBroadcastTimer = setTimeout(function(){
    var ops = computeDeltaOps();
    if (!ops.length) return;
    var payload = packMessage({ type: 'patch', ops: ops });
    if (collab.isHost){
      for (var i = 0; i < collab.conns.length; i++){
        try { collab.conns[i].send(payload); } catch(e){}
      }
    } else {
      try { collab.guestConn.send(payload); } catch(e){}
    }
  }, COLLAB_PATCH_DEBOUNCE);
}

// ═════════════════════════════════════════════════════════
// COLLAB CLEANUP
// ═════════════════════════════════════════════════════════
function destroyPeerSafely(peer){
  if (!peer) return;
  try { peer.removeAllListeners && peer.removeAllListeners(); } catch(e){}
  try { peer.destroy(); } catch(e){}
}

function stopCollab(){
  var oldConns = collab.conns.slice();
  var oldGuestConn = collab.guestConn;
  var oldPeer = collab.peer;

  collab.intentionalClose = true;
  clearTimeout(collab.reconnectTimer);
  clearTimeout(collab.memberBroadcastTimer);
  clearTimeout(collab.cacheSaveTimer);
  clearTimeout(_collabBroadcastTimer);

  for (var i = 0; i < oldConns.length; i++){
    try { oldConns[i].close(); } catch(e){}
  }
  if (oldGuestConn){ try { oldGuestConn.close(); } catch(e){} }

  destroyPeerSafely(oldPeer);

  collab = {
    peer: null, conns: [], guestConn: null,
    members: Object.create(null),
    roomId: null, isHost: false, active: false, connecting: false,
    canDraw: true, canDrawReceived: false,
    myClientId: getMyClientId(), myToken: getMyToken(), myName: '',
    reconnectTimer: null, reconnectAttempt: 0,
    intentionalClose: false, hostClaimRetries: 0,
    deltaCache: Object.create(null), dirtySinceLastPatch: false,
    memberBroadcastTimer: null, cacheSaveTimer: null,
    msgRate: Object.create(null)
  };
  updateCollabBadge();
  updateCollabMembersUI();
}

function leaveCollabPermanent(){
  if (collab.isHost){
    var msg = packMessage({ type: 'host-left' });
    for (var i = 0; i < collab.conns.length; i++){
      try { collab.conns[i].send(msg); } catch(e){}
    }
    wipeMembersCache(collab.roomId);
  } else if (collab.guestConn){
    try { collab.guestConn.send(packMessage({ type: 'bye', clientId: collab.myClientId })); } catch(e){}
  }
  clearSession();
  stopCollab();
  toast('اتصال قطع شد');
}

// ═════════════════════════════════════════════════════════
// AUTO-REJOIN
// ═════════════════════════════════════════════════════════
function autoRejoin(){
  var s = getSession();
  if (!s || !s.roomId || !s.name) return false;
  if (!RE_ROOM.test(s.roomId)){ clearSession(); return false; }

  var nameEl = document.getElementById('collab-name');
  if (nameEl) nameEl.value = s.name;

  var attempts = 0;
  var maxAttempts = 60;
  var tryStart = function(){
    if (typeof window.Peer !== 'undefined'){
      try {
        if (s.role === 'host'){
          startCollabHost(s.name, s.roomId);
        } else {
          startCollabJoin(s.roomId, s.name);
        }
      } catch(e){ logger.warn('autoRejoin start', e); }
    } else if (attempts++ < maxAttempts){
      setTimeout(tryStart, 250);
    } else {
      logger.warn('autoRejoin: PeerJS never loaded');
    }
  };
  setTimeout(tryStart, 300);
  return true;
}

// ═════════════════════════════════════════════════════════
// TOOLS UI
// ═════════════════════════════════════════════════════════
var toolBtns = document.querySelectorAll('.tool[data-tool]');
for (var i = 0; i < toolBtns.length; i++){
  (function(btn){
    btn.addEventListener('click', function(){
      state.tool = btn.getAttribute('data-tool');
      document.body.dataset.tool = state.tool;
var brandLogo = document.querySelector('.brand-badge__mark');
if (brandLogo) brandLogo.addEventListener('error', function(){ brandLogo.hidden = true; });
      state.hoveredId = null;
      if (state.tool !== 'select') state.selected = {};
      if (textOverlay) commitText();
      for (var j = 0; j < toolBtns.length; j++){
        toolBtns[j].classList.toggle('active', toolBtns[j] === btn);
      }
      if (typeof syncMathShapesUI === 'function') syncMathShapesUI();
      updateTextSection();
      updateSelectionIndicator();
      scheduleRender();
    });
  })(toolBtns[i]);
}

function updateTextSection(){
  var sec = document.getElementById('text-section');
  if (!sec) return;
  var show = state.tool === 'text';
  if (!show && hasSelection()){
    var ids = selectedIds();
    for (var i = 0; i < ids.length; i++){
      var el = findById(ids[i]);
      if (el && el.tool === 'text'){ show = true; break; }
    }
  }
  sec.style.display = show ? 'block' : 'none';
}

function updateSelectionIndicator(){
  var ind = document.getElementById('selection-indicator');
  if (!ind) return;
  ind.classList.toggle('show', hasSelection());
}

// ═════════════════════════════════════════════════════════
// APPLY-TO-SELECTION
// ═════════════════════════════════════════════════════════
function applyColorToSelection(color){
  if (!canEdit()) return false;
  if (!validColor(color)) return false;
  var changed = false;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!state.selected[el.id]) continue;
    if (el.tool === 'image') continue;
    el.color = color;
    changed = true;
  }
  if (changed){ pushHistory(); scheduleRender(); }
  return changed;
}

function applyWidthToSelection(width){
  if (!canEdit()) return false;
  var w = num(width, 1, 64, 4);
  var changed = false;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!state.selected[el.id]) continue;
    if (el.tool === 'image' || el.tool === 'text') continue;
    el.width = w;
    changed = true;
  }
  if (changed){ pushHistory(); scheduleRender(); }
  return changed;
}

function applyOpacityToSelection(op){
  if (!canEdit()) return false;
  var v = num(op, 0.05, 1, 1);
  var changed = false;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!state.selected[el.id]) continue;
    el.opacity = v;
    changed = true;
  }
  if (changed){ pushHistory(); scheduleRender(); }
  return changed;
}

function applyPenStyleToSelection(style){
  if (!canEdit()) return false;
  if (!PEN_STYLES[style]) return false;
  var changed = false;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (!state.selected[el.id]) continue;
    if (el.tool !== 'pen' && el.tool !== 'highlighter') continue;
    el.penStyle = style;
    changed = true;
  }
  if (changed){ pushHistory(); scheduleRender(); }
  return changed;
}

// ═════════════════════════════════════════════════════════
// RECENT COLORS
// ═════════════════════════════════════════════════════════
function addRecentColor(color){
  if (!color || !validColor(color)) return;
  recentColors = recentColors.filter(function(c){ return c !== color; });
  recentColors.unshift(color);
  if (recentColors.length > 8) recentColors.length = 8;
  try { localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(recentColors)); } catch(e){}
  renderRecentColors();
}

function renderRecentColors(){
  var el = document.getElementById('recent-colors');
  var section = document.getElementById('recent-section');
  if (!el || !section) return;
  if (recentColors.length === 0){
    section.style.display = 'none';
    return;
  }
  section.style.display = 'block';
  el.innerHTML = '';
  recentColors.forEach(function(c){
    if (!validColor(c)) return;
    var btn = document.createElement('button');
    btn.style.background = c;
    btn.title = c;
    btn.setAttribute('aria-label', 'رنگ ' + c);
    btn.addEventListener('click', function(){
      state.color = c;
      document.getElementById('swatch-dot').style.setProperty('--c', state.color);
      document.getElementById('color-input').value = c;
      for (var j = 0; j < colorBtns.length; j++) colorBtns[j].classList.remove('active');
      if (applyColorToSelection(c)) toast('رنگ اعمال شد');
    });
    el.appendChild(btn);
  });
}

// ═════════════════════════════════════════════════════════
// COLORS
// ═════════════════════════════════════════════════════════
var colorBtns = document.querySelectorAll('#colors button');
for (var k = 0; k < colorBtns.length; k++){
  (function(btn){
    btn.addEventListener('click', function(){
      var c = btn.getAttribute('data-c');
      if (!validColor(c)) return;
      state.color = c;
      addRecentColor(c);
      document.getElementById('swatch-dot').style.setProperty('--c', state.color);
      document.getElementById('color-input').value = state.color;
      for (var j = 0; j < colorBtns.length; j++){
        colorBtns[j].classList.toggle('active', colorBtns[j] === btn);
      }
      if (applyColorToSelection(c)) toast('رنگ اعمال شد');
    });
  })(colorBtns[k]);
}

document.getElementById('color-input').addEventListener('input', function(){
  if (!validColor(this.value)) return;
  state.color = this.value;
  document.getElementById('swatch-dot').style.setProperty('--c', state.color);
  for (var j = 0; j < colorBtns.length; j++) colorBtns[j].classList.remove('active');
});
document.getElementById('color-input').addEventListener('change', function(){
  if (!validColor(this.value)) return;
  addRecentColor(this.value);
  if (applyColorToSelection(this.value)) toast('رنگ اعمال شد');
});

// FILLS
var fillBtns = document.querySelectorAll('#fills button');
for (var f = 0; f < fillBtns.length; f++){
  (function(btn){
    btn.addEventListener('click', function(){
      var v = btn.getAttribute('data-f');
      if (!validColor(v)) return;
      state.fill = v;
      for (var j = 0; j < fillBtns.length; j++){
        fillBtns[j].classList.toggle('active', fillBtns[j] === btn);
      }
    });
  })(fillBtns[f]);
}

// WIDTHS
var widthBtns = document.querySelectorAll('#widths button');
for (var m = 0; m < widthBtns.length; m++){
  (function(btn){
    btn.addEventListener('click', function(){
      var w = parseInt(btn.getAttribute('data-w'), 10);
      if (!isFinite(w)) return;
      state.width = w;
      for (var j = 0; j < widthBtns.length; j++){
        widthBtns[j].classList.toggle('active', widthBtns[j] === btn);
      }
      if (applyWidthToSelection(w)) toast('ضخامت اعمال شد');
    });
  })(widthBtns[m]);
}

// OPACITY
var opacityInput = document.getElementById('opacity');
var opacityValue = document.getElementById('opacity-value');
opacityInput.addEventListener('input', function(){
  state.opacity = parseInt(this.value, 10) / 100;
  opacityValue.textContent = this.value + '%';
});
opacityInput.addEventListener('change', function(){
  var op = parseInt(this.value, 10) / 100;
  if (applyOpacityToSelection(op)) toast('شفافیت اعمال شد');
});

// PEN STYLES
var penStyleBtns = document.querySelectorAll('#pen-styles button');
for (var s = 0; s < penStyleBtns.length; s++){
  (function(btn){
    btn.addEventListener('click', function(){
      var style = btn.getAttribute('data-style');
      if (!PEN_STYLES[style]) return;
      state.penStyle = style;
      for (var j = 0; j < penStyleBtns.length; j++){
        penStyleBtns[j].classList.toggle('active', penStyleBtns[j] === btn);
      }
      if (applyPenStyleToSelection(style)) toast('سبک قلم اعمال شد');
    });
  })(penStyleBtns[s]);
}

// PRESSURE TOGGLE
var pressureToggle = document.getElementById('pressure-toggle');
pressureToggle.checked = state.usePressure;
pressureToggle.addEventListener('change', function(){
  state.usePressure = this.checked;
  try { localStorage.setItem('negar-pressure', JSON.stringify(state.usePressure)); } catch(e){ logger.warn('Pressure preference could not be saved'); }
  toast(state.usePressure ? 'حساسیت فشار فعال' : 'حساسیت فشار غیرفعال');
});

// TEXT FONT SIZE
var textSizeBtns = document.querySelectorAll('#text-sizes button');
for (var ts = 0; ts < textSizeBtns.length; ts++){
  (function(btn){
    btn.addEventListener('click', function(){
      var fs = parseInt(btn.getAttribute('data-fs'), 10);
      if (!isFinite(fs)) return;
      state.textFontSize = fs;
      applyToSelectedText(function(el){ el.fontSize = fs; });
      for (var j = 0; j < textSizeBtns.length; j++){
        textSizeBtns[j].classList.toggle('active', textSizeBtns[j] === btn);
      }
      pushHistory();
      scheduleRender();
    });
  })(textSizeBtns[ts]);
}

// TEXT FORMATS
var textFmtBtns = document.querySelectorAll('#text-formats button');
for (var tf = 0; tf < textFmtBtns.length; tf++){
  (function(btn){
    btn.addEventListener('click', function(){
      var fmt = btn.getAttribute('data-fmt');
      if (fmt === 'bold'){
        state.textBold = !state.textBold;
        applyToSelectedText(function(el){ el.bold = state.textBold; });
        btn.classList.toggle('active', state.textBold);
      } else {
        state.textItalic = !state.textItalic;
        applyToSelectedText(function(el){ el.italic = state.textItalic; });
        btn.classList.toggle('active', state.textItalic);
      }
      pushHistory();
      scheduleRender();
    });
  })(textFmtBtns[tf]);
}

function applyToSelectedText(fn){
  if (!canEdit()) return false;
  var any = false;
  for (var i = 0; i < state.elements.length; i++){
    var el = state.elements[i];
    if (state.selected[el.id] && el.tool === 'text'){
      fn(el);
      any = true;
    }
  }
  return any;
}

// PANEL
var panel = document.getElementById('panel');
document.getElementById('swatch').addEventListener('click', function(e){
  e.stopPropagation();
  panel.classList.toggle('open');
});
panel.addEventListener('click', function(e){ e.stopPropagation(); });
document.addEventListener('click', function(){ panel.classList.remove('open'); });

// HELP MODAL
var helpModal = document.getElementById('help-modal');
function openHelp(){ helpModal.classList.add('open'); }
function closeHelp(){ helpModal.classList.remove('open'); }
document.getElementById('help-btn').addEventListener('click', openHelp);
document.getElementById('help-close').addEventListener('click', closeHelp);
document.getElementById('help-backdrop').addEventListener('click', closeHelp);

// SIDE PANELS
function openPanel(id){
  document.querySelectorAll('.side-panel').forEach(function(p){
    p.classList.toggle('open', p.id === id);
  });
  if (id === 'layers-panel') _renderLayersPanelNow();
}
document.getElementById('layers-toggle').addEventListener('click', function(e){
  e.stopPropagation();
  var p = document.getElementById('layers-panel');
  if (p.classList.contains('open')) p.classList.remove('open');
  else openPanel('layers-panel');
});
document.getElementById('stencil-toggle').addEventListener('click', function(e){
  e.stopPropagation();
  var p = document.getElementById('stencil-panel');
  if (p.classList.contains('open')) p.classList.remove('open');
  else openPanel('stencil-panel');
});

document.querySelectorAll('[data-close]').forEach(function(btn){
  btn.addEventListener('click', function(){
    var id = btn.getAttribute('data-close');
    var el = document.getElementById(id);
    if (el) el.classList.remove('open');
  });
});

// ACTIONS
document.getElementById('undo').addEventListener('click', undo);
document.getElementById('redo').addEventListener('click', redo);

document.getElementById('clear').addEventListener('click', function(){
  if (!state.elements.length) return;
  if (!canEdit()){ denyEdit(); return; }
  if (!confirm('همه‌ی محتوای بوم پاک شود؟ این عمل با Ctrl+Z قابل بازگشت است اما تاریخچه با ریفرش از بین می‌رود.')) return;
  state.elements = [];
  state.selected = {};
  imageCache = {};
  if (window.NegarPDF) window.NegarPDF.cleanup(true);
  pushHistoryImmediate();
  scheduleRender();
  scheduleRenderLayers();
  updateSelectionIndicator();
  toast('پاک شد');
});

document.getElementById('export').addEventListener('click', exportPNG);
document.getElementById('export-pdf').addEventListener('click', exportToPDF);
document.getElementById('export-svg').addEventListener('click', exportSVG);
document.getElementById('theme').addEventListener('click', toggleTheme);

// Share UI
document.getElementById('share-btn').addEventListener('click', function(){
  document.getElementById('share-modal').classList.add('open');
});
document.getElementById('share-url').addEventListener('click', shareViaURL);
document.getElementById('share-file').addEventListener('click', exportNegarFile);
document.getElementById('share-svg').addEventListener('click', exportSVG);
document.getElementById('share-import').addEventListener('click', function(){
  if (!canEdit()){ denyEdit(); return; }
  document.getElementById('negar-input').click();
});
document.getElementById('negar-input').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0];
  if (!file) return;
  if (!canEdit()){ denyEdit(); e.target.value = ''; return; }
  if (file.size > 100 * 1024 * 1024){
    toast('فایل بیش از حد بزرگ است', true);
    e.target.value = '';
    return;
  }
  var reader = new FileReader();
  reader.onload = function(ev){ importNegarData(ev.target.result); };
  reader.onerror = function(){ toast('خطا در خواندن فایل', true); };
  reader.readAsText(file);
  e.target.value = '';
  document.getElementById('share-modal').classList.remove('open');
});

// Collab UI
document.getElementById('collab-btn').addEventListener('click', function(){
  document.getElementById('collab-modal').classList.add('open');
  updateCollabBadge();
  updateCollabMembersUI();
});

document.getElementById('collab-host').addEventListener('click', function(){
  var name = (document.getElementById('collab-name').value || '').trim();
  startCollabHost(name);
});

document.getElementById('collab-join-btn').addEventListener('click', function(){
  var name = (document.getElementById('collab-name').value || '').trim();
  var code = document.getElementById('collab-input').value;
  startCollabJoin(code, name);
});

document.getElementById('collab-input').addEventListener('keydown', function(e){
  if (e.key === 'Enter'){
    e.preventDefault();
    var name = (document.getElementById('collab-name').value || '').trim();
    startCollabJoin(this.value, name);
  }
});

document.getElementById('collab-name').addEventListener('keydown', function(e){
  if (e.key === 'Enter'){
    e.preventDefault();
    var ci = document.getElementById('collab-input');
    if (ci && ci.value.trim()){
      startCollabJoin(ci.value, this.value);
    } else {
      document.getElementById('collab-host').click();
    }
  }
});

document.getElementById('collab-leave').addEventListener('click', function(){
  if (confirm('از اتاق خارج می‌شوید؟ با رفرش دیگر به‌طور خودکار وصل نمی‌شوید.')){
    leaveCollabPermanent();
  }
});

document.getElementById('collab-copy-code').addEventListener('click', function(){
  if (!collab.roomId) return;
  copyToClipboard(collab.roomId).then(function(){
    toast('کد اتاق کپی شد: ' + collab.roomId);
  });
});

// UPLOAD
document.getElementById('upload-btn').addEventListener('click', function(){
  if (!canEdit()){ denyEdit(); return; }
  fileInput.click();
});

fileInput.addEventListener('change', function(e){
  if (!canEdit()){ denyEdit(); e.target.value = ''; return; }
  var files = Array.prototype.slice.call(e.target.files || []);
  if (!files.length) return;
  processFiles(files).then(function(){
    pushHistory();
    scheduleRender();
    scheduleRenderLayers();
  });
  e.target.value = '';
});

function processFiles(files){
  var offsetY = 0;
  var chain = Promise.resolve();
  files.forEach(function(file){
    chain = chain.then(function(){
      return handleFile(file).then(function(){ offsetY += 20; });
    });
  });
  return chain;
}

// DRAG & DROP
var dragCounter = 0;
window.addEventListener('dragenter', function(e){
  e.preventDefault();
  if (e.dataTransfer && e.dataTransfer.types &&
      (e.dataTransfer.types.indexOf('Files') !== -1)){
    dragCounter++;
    document.body.classList.add('drag-over');
  }
});
window.addEventListener('dragover', function(e){
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', function(e){
  dragCounter--;
  if (dragCounter <= 0){
    dragCounter = 0;
    document.body.classList.remove('drag-over');
  }
});
window.addEventListener('drop', function(e){
  e.preventDefault();
  dragCounter = 0;
  document.body.classList.remove('drag-over');
  var files = Array.prototype.slice.call(e.dataTransfer.files || []);
  if (files.length){
    if (!canEdit()){ denyEdit(); return; }
    hideHint();
    processFiles(files).then(function(){
      pushHistory();
      scheduleRender();
      scheduleRenderLayers();
    });
  }
});

// ZOOM
document.getElementById('zoom-in').addEventListener('click', function(){
  zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.2);
});
document.getElementById('zoom-out').addEventListener('click', function(){
  zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / 1.2);
});
document.getElementById('zoom-value').addEventListener('click', resetView);

function zoomAt(sx, sy, factor){
  var r = canvas.getBoundingClientRect();
  var mx = sx - r.left;
  var my = sy - r.top;
  var nz = Math.max(0.1, Math.min(5, state.viewport.z * factor));
  state.viewport.x = mx - (mx - state.viewport.x) * (nz / state.viewport.z);
  state.viewport.y = my - (my - state.viewport.y) * (nz / state.viewport.z);
  state.viewport.z = nz;
  updateStageBg();
  updateZoomBadge();
  scheduleRender();
}

// TOAST
function toast(msg, isError){
  var t = document.createElement('div');
  t.className = 'toast' + (isError ? ' error' : '');
  t.textContent = msg;
  document.getElementById('toasts').appendChild(t);
  setTimeout(function(){
    t.style.transition = 'opacity .25s, transform .25s';
    t.style.opacity = '0';
    t.style.transform = 'translateY(-8px)';
    setTimeout(function(){ t.remove(); }, 250);
  }, 2200);
}

// PASTE
document.addEventListener('paste', function(e){
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

  if (!canEdit()){ e.preventDefault(); denyEdit(); return; }

  var items = e.clipboardData && e.clipboardData.items;
  if (items){
    for (var i = 0; i < items.length; i++){
      if (items[i].type && items[i].type.indexOf('image') === 0){
        e.preventDefault();
        var blob = items[i].getAsFile();
        if (blob){
          handleImageFile(blob, 0).then(function(){
            pushHistory();
            scheduleRender();
            toast('تصویر چسبانده شد');
          });
        }
        return;
      }
    }
  }

  if (state.clipboard && state.clipboard.length){
    e.preventDefault();
    pasteFromClipboard();
    return;
  }

  if (items){
    for (var j = 0; j < items.length; j++){
      if (items[j].type === 'text/plain'){
        var item = items[j];
        item.getAsString(function(text){
          if (text && text.trim()) addTextAtCenter(text);
        });
        return;
      }
    }
  }
});

function addTextAtCenter(text){
  if (!canEdit()) return;
  var cx = (-state.viewport.x + window.innerWidth / 2) / state.viewport.z;
  var cy = (-state.viewport.y + window.innerHeight / 2) / state.viewport.z;

  var newEl = {
    id: uid(),
    tool: 'text',
    text: (typeof text === 'string' ? text : '').slice(0, MAX_TEXT_LEN),
    color: state.color,
    opacity: state.opacity,
    fontSize: state.textFontSize,
    bold: state.textBold,
    italic: state.textItalic,
    x: cx, y: cy
  };
  var clean = sanitizeElement(newEl);
  if (!clean) return;
  state.elements.push(clean);
  pushHistory();
  scheduleRender();
  toast('متن چسبانده شد');
}

// ═════════════════════════════════════════════════════════
// KEYBOARD (using e.code for layout independence)
// ═════════════════════════════════════════════════════════
var CODE_MAP = {
  KeyV: 'select', KeyH: 'hand', KeyP: 'pen', KeyM: 'highlighter',
  KeyE: 'eraser', KeyT: 'text',
  KeyL: 'line', KeyA: 'arrow', KeyR: 'rect', KeyO: 'ellipse'
};

var arrowTimer = null;

document.addEventListener('keydown', function(e){
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  var mod = e.metaKey || e.ctrlKey;
  var code = e.code;

  if (collab.active && !collab.isHost && !collab.canDraw){
    var isEditShortcut =
      (mod && (code === 'KeyZ' || code === 'KeyY' || code === 'KeyX' ||
               code === 'KeyV' || code === 'KeyD' || code === 'KeyG')) ||
      code === 'Delete' || code === 'Backspace' ||
      code === 'ArrowLeft' || code === 'ArrowRight' ||
      code === 'ArrowUp' || code === 'ArrowDown';
    if (isEditShortcut){
      e.preventDefault();
      denyEdit();
      return;
    }
  }

  if (ctxMenuOpen){
    if (code === 'Escape'){ hideContextMenu(); return; }
    if (code === 'ArrowDown'){
      e.preventDefault();
      ctxMenuActive = Math.min(ctxMenuActive + 1, ctxMenuItems.length - 1);
      if (ctxMenuActive < 0) ctxMenuActive = 0;
      updateMenuActive();
      return;
    }
    if (code === 'ArrowUp'){
      e.preventDefault();
      ctxMenuActive = Math.max(ctxMenuActive - 1, 0);
      updateMenuActive();
      return;
    }
    if (code === 'Enter' && ctxMenuActive >= 0){
      e.preventDefault();
      ctxMenuItems[ctxMenuActive].click();
      return;
    }
    return;
  }

  if (code === 'Space' && !mod){
    if (!state.space){
      state.space = true;
      document.body.classList.add('panning');
    }
    e.preventDefault();
    return;
  }

  if (hasSelection() && (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'ArrowUp' || code === 'ArrowDown')){
    e.preventDefault();
    if (!canEdit()){ denyEdit(); return; }
    var step = e.shiftKey ? 10 : 1;
    var adx = 0, ady = 0;
    if (code === 'ArrowLeft') adx = -step;
    if (code === 'ArrowRight') adx = step;
    if (code === 'ArrowUp') ady = -step;
    if (code === 'ArrowDown') ady = step;
    for (var i = 0; i < state.elements.length; i++){
      var el = state.elements[i];
      if (state.selected[el.id]) moveElementBy(el, adx, ady);
    }
    scheduleRender();
    clearTimeout(arrowTimer);
    arrowTimer = setTimeout(function(){ pushHistoryImmediate(); }, 400);
    return;
  }

  if (mod && code === 'KeyZ' && !e.shiftKey){ e.preventDefault(); undo(); return; }
  if (mod && ((e.shiftKey && code === 'KeyZ') || code === 'KeyY')){ e.preventDefault(); redo(); return; }
  if (mod && e.shiftKey && code === 'KeyS'){ e.preventDefault(); exportSVG(); return; }
  if (mod && e.shiftKey && code === 'KeyE'){ e.preventDefault(); exportNegarFile(); return; }
  if (mod && code === 'KeyS'){ e.preventDefault(); exportPNG(); return; }
  if (mod && code === 'Digit0'){ e.preventDefault(); resetView(); return; }
  if (mod && code === 'KeyP'){ e.preventDefault(); exportToPDF(); return; }

  if (mod && e.shiftKey && code === 'KeyG'){ e.preventDefault(); ungroupSelection(); return; }
  if (mod && code === 'KeyG'){ e.preventDefault(); groupSelection(); return; }
  if (mod && code === 'KeyL'){ e.preventDefault(); document.getElementById('layers-toggle').click(); return; }

  if (mod && code === 'KeyC'){ e.preventDefault(); copySelection(); return; }
  if (mod && code === 'KeyX'){ e.preventDefault(); cutSelection(); return; }
  if (mod && code === 'KeyD'){ e.preventDefault(); duplicateSelection(); return; }
  if (mod && code === 'KeyA'){ e.preventDefault(); selectAll(); return; }
  if (mod && code === 'KeyV'){ e.preventDefault(); pasteFromClipboard(); return; }

  if (code === 'Delete' || code === 'Backspace'){
    if (hasSelection()){ e.preventDefault(); deleteSelection(); }
    return;
  }

  if (code === 'Escape'){
    if (cancelCurrentDrawing()) return;
    state.selected = {};
    panel.classList.remove('open');
    closeHelp();
    hideContextMenu();
    document.querySelectorAll('.side-panel').forEach(function(p){ p.classList.remove('open'); });
    document.querySelectorAll('.help-modal').forEach(function(m){ m.classList.remove('open'); });
    if (textOverlay) commitText();
    updateTextSection();
    updateSelectionIndicator();
    scheduleRender();
    return;
  }

  if (e.key === '?' || (e.shiftKey && code === 'Slash')){
    if (!mod){
      e.preventDefault();
      if (helpModal.classList.contains('open')) closeHelp();
      else openHelp();
      return;
    }
  }

  if (!mod && !e.altKey && CODE_MAP[code]){
    e.preventDefault();
    var btn = document.querySelector('.tool[data-tool="' + CODE_MAP[code] + '"]');
    if (btn) btn.click();
  }
});

document.addEventListener('keyup', function(e){
  if (e.code === 'Space'){
    state.space = false;
    document.body.classList.remove('panning');
  }
});

// THEME
try {
  if (localStorage.getItem('theme') === 'dark') document.body.classList.add('dark');
} catch(e){ logger.warn('Theme preference could not be read'); }

// ═════════════════════════════════════════════════════════
// INIT
// ═════════════════════════════════════════════════════════
if (window.NegarPDF){
  window.NegarPDF.init({
    getState: function(){ return state; },
    getCtx: function(){ return ctx; },
    getDpr: function(){ return dpr; },
    getViewport: function(){ return state.viewport; },
    getColor: function(){ return state.color; },
    scheduleRender: scheduleRender,
    toast: toast,
    logger: logger,
    uid: uid,
    num: num,
    RE_ID: RE_ID,
    pushHistory: pushHistory,
    saveToStorage: saveToStorage
  });
}
resize();

var loadedFromURL = loadFromURLHash();
if (loadedFromURL){
  state.history = [JSON.stringify(state.elements)];
  state.histIdx = 0;
  updateHist();
  scheduleRender();
  scheduleRenderLayers();
  toast('بوم از لینک بازیابی شد');
} else {
  var loaded = loadFromStorage();
  if (loaded){
    state.history = [JSON.stringify(state.elements)];
    state.histIdx = 0;
    updateHist();
    scheduleRender();
    scheduleRenderLayers();
    updateStageBg();
    toast('بوم بازیابی شد');
  } else {
    pushHistoryImmediate();
  }
}

updateHist();
updateZoomBadge();
updateStageBg();
document.getElementById('swatch-dot').style.setProperty('--c', state.color);
renderRecentColors();
updateCollabBadge();
updateCollabMembersUI();
updateSelectionIndicator();
_renderLayersPanelNow();

resetDeltaCacheFromState();
autoRejoin();

window.addEventListener('beforeunload', function(){
  try { localStorage.setItem(VIEWPORT_KEY, JSON.stringify(state.viewport)); } catch(e){}
});

logger.info('Negar v' + APP_VERSION + ' ready');
logger.info('Author: github.com/here-is-leo');

// ═════════════════════════════════════════════════════════
// ═══ UNIFIED SHAPE LIBRARY (math + symbols) ═════════════
// ═════════════════════════════════════════════════════════
(function(){
'use strict';

var MATH_DEFAULTS_KEY = 'negar-math-defaults-v2';
var GRID_SIZE = 24;
var PANEL_ID = 'shape-panel';
var ACTIVE_TAB = 'math';

var SHAPE_DEFS = {
  'triangle':        { label: 'مثلث',          params: {}, schema: [] },
  'right-triangle':  { label: 'مثلث قائم',     params: {}, schema: [] },
  'parallelogram':   { label: 'متوازی‌الاضلاع', params: { skew: 0.22 }, schema: [
    { key: 'skew', label: 'شیب', type: 'number', min: 0, max: 0.5, step: 0.01 } ]},
  'trapezoid':       { label: 'ذوزنقه',         params: { topRatio: 0.6 }, schema: [
    { key: 'topRatio', label: 'نسبت بالا', type: 'number', min: 0.1, max: 0.9, step: 0.02 } ]},
  'rhombus':         { label: 'لوزی',           params: {}, schema: [] },
  'regular-polygon': { label: 'چندضلعی',        params: { sides: 5, rot: -90 }, schema: [
    { key: 'sides', label: 'اضلاع', type: 'number', min: 3, max: 24, step: 1 },
    { key: 'rot',   label: 'چرخش°', type: 'number', min: -180, max: 180, step: 1 } ]},
  'pentagon':        { label: 'پنج‌ضلعی',       params: {}, schema: [] },
  'hexagon':         { label: 'شش‌ضلعی',        params: {}, schema: [] },
  'octagon':         { label: 'هشت‌ضلعی',       params: {}, schema: [] },
  'star':            { label: 'ستاره',          params: { points: 5, innerRatio: 0.382, rot: -90 }, schema: [
    { key: 'points',     label: 'پرها',       type: 'number', min: 3, max: 16, step: 1 },
    { key: 'innerRatio', label: 'نسبت داخلی', type: 'number', min: 0.15, max: 0.85, step: 0.01 },
    { key: 'rot',        label: 'چرخش°',      type: 'number', min: -180, max: 180, step: 1 } ]},
  'right-angle':     { label: 'زاویه',          params: { arcSize: 0.5 }, schema: [
    { key: 'arcSize', label: 'کمان', type: 'number', min: 0.2, max: 0.9, step: 0.05 } ]},
  'coordinate-axes': { label: 'محور مختصات',    params: { ticks: 5, showLabels: true, showArrows: true, showOrigin: true }, schema: [
    { key: 'ticks',      label: 'تیک‌ها', type: 'number', min: 2, max: 20, step: 1 },
    { key: 'showLabels', label: 'اعداد',  type: 'toggle' },
    { key: 'showArrows', label: 'فلش',    type: 'toggle' },
    { key: 'showOrigin', label: 'مبدأ',   type: 'toggle' } ]},
  'number-line':     { label: 'محور اعداد',     params: { ticks: 10, startNum: -5, showLabels: true, showArrows: true }, schema: [
    { key: 'ticks',      label: 'تیک‌ها', type: 'number', min: 2, max: 20, step: 1 },
    { key: 'startNum',   label: 'شروع',   type: 'number', min: -100, max: 100, step: 1 },
    { key: 'showLabels', label: 'اعداد',  type: 'toggle' },
    { key: 'showArrows', label: 'فلش',    type: 'toggle' } ]},
  'angle-arc':       { label: 'زاویه با کمان',  params: { degrees: 90 }, schema: [
    { key: 'degrees', label: 'درجه', type: 'number', min: 5, max: 355, step: 5 } ]}
};
var MATH_SHAPE_IDS = Object.keys(SHAPE_DEFS);

MATH_SHAPE_IDS.forEach(function(id){
  if (ALLOWED_TOOLS.indexOf(id) === -1) ALLOWED_TOOLS.push(id);
});
function isMathShape(tool){ return MATH_SHAPE_IDS.indexOf(tool) !== -1; }

var mathDefaults = { width: 200, height: 200, lockAspect: false, rotation: 0, snapGrid: false, params: {} };
(function(){
  try {
    var s = JSON.parse(localStorage.getItem(MATH_DEFAULTS_KEY) || '{}');
    if (isPlainObject(s)){
      ['width','height','rotation'].forEach(function(k){
        if (typeof s[k] === 'number') mathDefaults[k] = num(s[k], 10, 5000, 200);
      });
      if (typeof s.lockAspect === 'boolean') mathDefaults.lockAspect = s.lockAspect;
      if (typeof s.snapGrid === 'boolean') mathDefaults.snapGrid = s.snapGrid;
      if (isPlainObject(s.params)) mathDefaults.params = s.params;
    }
  } catch(e){}
})();
function _saveMathDefaults(){ try { localStorage.setItem(MATH_DEFAULTS_KEY, JSON.stringify(mathDefaults)); } catch(e){} }

function _sanitizeParams(tool, params){
  var def = SHAPE_DEFS[tool];
  if (!def || !def.schema || !def.schema.length) return {};
  var src = isPlainObject(params) ? params : {};
  var out = {};
  def.schema.forEach(function(f){
    var v = src[f.key];
    if (v === undefined) v = def.params[f.key];
    if (f.type === 'toggle'){ out[f.key] = (v === true || v === 'true'); }
    else {
      var n = Number(v);
      if (!isFinite(n)) n = def.params[f.key] || 0;
      if (f.min != null && n < f.min) n = f.min;
      if (f.max != null && n > f.max) n = f.max;
      out[f.key] = n;
    }
  });
  return out;
}

// ── Sanitize patch ──
var _origSanitize = sanitizeElement;
sanitizeElement = function(el){
  var out = _origSanitize.call(this, el);
  if (out && isMathShape(out.tool)){
    out.rotation = num(el.rotation, -360, 360, 0);
    out.params = _sanitizeParams(out.tool, el.params);
    if (typeof el.lockAspect === 'boolean') out.lockAspect = el.lockAspect;
  }
  return out;
};

// ── Rotation-aware bounds ──
var _origBounds = elementBounds;
elementBounds = function(el){
  if (!isMathShape(el.tool) || !el.rotation) return _origBounds(el);
  var b = _origBounds(el);
  var cx = b.x + b.w/2, cy = b.y + b.h/2;
  var rad = el.rotation * Math.PI/180, cos = Math.cos(rad), sin = Math.sin(rad);
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  [[b.x,b.y],[b.x+b.w,b.y],[b.x+b.w,b.y+b.h],[b.x,b.y+b.h]].forEach(function(c){
    var dx = c[0]-cx, dy = c[1]-cy;
    var rx = cx + dx*cos - dy*sin, ry = cy + dx*sin + dy*cos;
    if (rx<minX) minX=rx; if (rx>maxX) maxX=rx;
    if (ry<minY) minY=ry; if (ry>maxY) maxY=ry;
  });
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
};

// ── Draw patch ──
var _origDrawShape = drawShape;
drawShape = function(el){
  if (isMathShape(el.tool)){ try { _drawMathShape(el); } catch(e){ logger.warn('drawMathShape failed', e); } return; }
  _origDrawShape(el);
};

function _finish(c, canFill){ if (canFill) c.fill(); c.stroke(); }

function _drawMathShape(el){
  var bx = Math.min(el.x1, el.x2), by = Math.min(el.y1, el.y2);
  var bw = Math.abs(el.x2 - el.x1), bh = Math.abs(el.y2 - el.y1);
  if (bw < 0.5 || bh < 0.5) return;
  var cx = bx + bw/2, cy = by + bh/2, P = el.params || {};
  var canFill = el.fill && el.fill !== 'none';

  ctx.save();
  ctx.translate(cx, cy);
  if (el.rotation) ctx.rotate(el.rotation * Math.PI/180);
  ctx.translate(-bw/2, -bh/2);
  ctx.strokeStyle = el.color; ctx.lineWidth = el.width;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (canFill) ctx.fillStyle = el.fill;

  switch(el.tool){
    case 'triangle':
      ctx.beginPath(); ctx.moveTo(bw/2,0); ctx.lineTo(bw,bh); ctx.lineTo(0,bh); ctx.closePath();
      _finish(ctx, canFill); break;
    case 'right-triangle':
      ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(0,bh); ctx.lineTo(bw,bh); ctx.closePath();
      _finish(ctx, canFill); break;
    case 'parallelogram': {
      var sk = bw * (P.skew != null ? P.skew : 0.22);
      ctx.beginPath(); ctx.moveTo(sk,0); ctx.lineTo(bw,0); ctx.lineTo(bw-sk,bh); ctx.lineTo(0,bh); ctx.closePath();
      _finish(ctx, canFill); break;
    }
    case 'trapezoid': {
      var tr = P.topRatio != null ? P.topRatio : 0.6;
      var tw = bw*tr, tx = (bw-tw)/2;
      ctx.beginPath(); ctx.moveTo(tx,0); ctx.lineTo(tx+tw,0); ctx.lineTo(bw,bh); ctx.lineTo(0,bh); ctx.closePath();
      _finish(ctx, canFill); break;
    }
    case 'rhombus':
      ctx.beginPath(); ctx.moveTo(bw/2,0); ctx.lineTo(bw,bh/2); ctx.lineTo(bw/2,bh); ctx.lineTo(0,bh/2); ctx.closePath();
      _finish(ctx, canFill); break;
    case 'regular-polygon':
    case 'pentagon':
    case 'hexagon':
    case 'octagon': {
      var n = el.tool==='pentagon'?5 : el.tool==='hexagon'?6 : el.tool==='octagon'?8 : (Math.round(P.sides)||5);
      var rot = (P.rot != null ? P.rot : -90) * Math.PI/180;
      ctx.beginPath();
      for (var i=0; i<n; i++){
        var a = rot + i*2*Math.PI/n;
        var px = bw/2 + Math.cos(a)*bw/2, py = bh/2 + Math.sin(a)*bh/2;
        i===0 ? ctx.moveTo(px,py) : ctx.lineTo(px,py);
      }
      ctx.closePath(); _finish(ctx, canFill); break;
    }
    case 'star': {
      var pts = Math.max(3, Math.round(P.points)||5);
      var innerR = P.innerRatio != null ? P.innerRatio : 0.382;
      var srot = (P.rot != null ? P.rot : -90) * Math.PI/180;
      ctx.beginPath();
      for (var j=0; j<pts*2; j++){
        var a2 = srot + j*Math.PI/pts, r = j%2===0?1:innerR;
        var px2 = bw/2 + Math.cos(a2)*bw/2*r, py2 = bh/2 + Math.sin(a2)*bh/2*r;
        j===0 ? ctx.moveTo(px2,py2) : ctx.lineTo(px2,py2);
      }
      ctx.closePath(); _finish(ctx, canFill); break;
    }
    case 'right-angle': {
      var as = P.arcSize != null ? P.arcSize : 0.5;
      var arm = Math.min(bw,bh)*as;
      ctx.beginPath(); ctx.moveTo(0,bh-arm); ctx.lineTo(0,bh); ctx.lineTo(arm,bh); ctx.stroke(); break;
    }
    case 'coordinate-axes': _drawAxes(bw,bh,P); break;
    case 'number-line':     _drawNumberLine(bw,bh,P); break;
    case 'angle-arc':       _drawAngleArc(bw,bh,P); break;
  }
  ctx.restore();
}

function _drawAxes(w, h, P){
  var ticks = Math.max(2, Math.round(P.ticks)||5);
  var tickLen = Math.max(3, Math.min(w,h)*0.03), arrow = Math.max(6, Math.min(w,h)*0.05);
  ctx.beginPath();
  ctx.moveTo(0,h/2); ctx.lineTo(w,h/2);
  if (P.showArrows !== false){
    ctx.moveTo(w-arrow,h/2-arrow*0.6); ctx.lineTo(w,h/2); ctx.lineTo(w-arrow,h/2+arrow*0.6);
  }
  ctx.moveTo(w/2,h); ctx.lineTo(w/2,0);
  if (P.showArrows !== false){
    ctx.moveTo(w/2-arrow*0.6,arrow); ctx.lineTo(w/2,0); ctx.lineTo(w/2+arrow*0.6,arrow);
  }
  ctx.stroke();
  var stepX = w/(2*ticks), stepY = h/(2*ticks);
  for (var i=1; i<=ticks; i++){
    ctx.beginPath(); ctx.moveTo(w/2+i*stepX,h/2-tickLen/2); ctx.lineTo(w/2+i*stepX,h/2+tickLen/2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w/2-i*stepX,h/2-tickLen/2); ctx.lineTo(w/2-i*stepX,h/2+tickLen/2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w/2-tickLen/2,h/2-i*stepY); ctx.lineTo(w/2+tickLen/2,h/2-i*stepY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w/2-tickLen/2,h/2+i*stepY); ctx.lineTo(w/2+tickLen/2,h/2+i*stepY); ctx.stroke();
  }
  if (P.showLabels !== false){
    var fs = Math.max(9, Math.min(w,h)*0.05);
    ctx.font = '500 '+fs+'px Vazirmatn, system-ui, sans-serif';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.textAlign='center'; ctx.textBaseline='top'; ctx.direction='ltr';
    for (var k=1; k<=ticks; k++){
      ctx.fillText(String(k), w/2+k*stepX, h/2+tickLen+2);
      ctx.fillText(String(-k), w/2-k*stepX, h/2+tickLen+2);
    }
    ctx.textAlign='right'; ctx.textBaseline='middle';
    for (var m=1; m<=ticks; m++){
      ctx.fillText(String(m), w/2-tickLen-4, h/2-m*stepY);
      ctx.fillText(String(-m), w/2-tickLen-4, h/2+m*stepY);
    }
  }
  if (P.showOrigin !== false){
    ctx.beginPath(); ctx.arc(w/2,h/2, Math.max(2, Math.min(w,h)*0.012), 0, Math.PI*2); ctx.fill();
  }
}

function _drawNumberLine(w, h, P){
  var ticks = Math.max(2, Math.round(P.ticks)||10);
  var startNum = Math.round(P.startNum)||-5;
  var cy = h/2, arrow = Math.max(6, Math.min(w,h)*0.05), tickLen = Math.max(6, Math.min(h*0.4,14));
  ctx.beginPath(); ctx.moveTo(0,cy); ctx.lineTo(w,cy);
  if (P.showArrows !== false){
    ctx.moveTo(w-arrow,cy-arrow*0.6); ctx.lineTo(w,cy); ctx.lineTo(w-arrow,cy+arrow*0.6);
  }
  ctx.stroke();
  var step = w/(ticks+1);
  var fs = Math.max(9, Math.min(h*0.35,14));
  if (P.showLabels !== false){
    ctx.font = '500 '+fs+'px Vazirmatn, system-ui, sans-serif';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.textAlign='center'; ctx.textBaseline='top'; ctx.direction='ltr';
  }
  for (var i=1; i<=ticks; i++){
    ctx.beginPath(); ctx.moveTo(i*step,cy-tickLen/2); ctx.lineTo(i*step,cy+tickLen/2); ctx.stroke();
    if (P.showLabels !== false) ctx.fillText(String(startNum+i-1), i*step, cy+tickLen/2+2);
  }
}

function _drawAngleArc(w, h, P){
  var deg = P.degrees != null ? P.degrees : 90;
  var r = Math.min(w,h), cx = 0, cy = h;
  var a0 = -Math.PI/2 - (deg*Math.PI/180)/2, a1 = a0 + deg*Math.PI/180;
  ctx.beginPath();
  ctx.moveTo(cx,cy); ctx.lineTo(cx+Math.cos(a0)*r, cy+Math.sin(a0)*r);
  ctx.moveTo(cx,cy); ctx.lineTo(cx+Math.cos(a1)*r, cy+Math.sin(a1)*r);
  ctx.stroke();
  var arcR = Math.min(r*0.35, Math.min(w,h)*0.5);
  ctx.beginPath(); ctx.arc(cx,cy,arcR,a0,a1); ctx.stroke();
  var fs = Math.max(10, Math.min(w,h)*0.06);
  ctx.font = '600 '+fs+'px Vazirmatn, system-ui, sans-serif';
  ctx.fillStyle = ctx.strokeStyle;
  ctx.textAlign='left'; ctx.textBaseline='middle'; ctx.direction='ltr';
  var midA = (a0+a1)/2;
  ctx.fillText(deg+'°', cx+Math.cos(midA)*(arcR+fs*0.8), cy+Math.sin(midA)*(arcR+fs*0.8));
}

// ── SVG export patch ──
var _origElementToSVG = elementToSVG;
elementToSVG = function(el){
  if (!isMathShape(el.tool)) return _origElementToSVG(el);
  if (el.hidden) return '';
  var bx = Math.min(el.x1, el.x2), by = Math.min(el.y1, el.y2);
  var bw = Math.abs(el.x2 - el.x1), bh = Math.abs(el.y2 - el.y1);
  if (bw < 0.5 || bh < 0.5) return '';
  var cx = bx+bw/2, cy = by+bh/2, P = el.params || {};
  var opacity = el.opacity != null ? el.opacity : 1;
  var opAttr = opacity < 1 ? ' opacity="'+numXML(opacity)+'"' : '';
  var colorSafe = escapeXML(el.color || '#18181B');
  var fillC = (el.fill && el.fill !== 'none') ? escapeXML(el.fill) : 'none';
  var strokeW = numXML(el.width || 4);
  var baseStroke = ' stroke="'+colorSafe+'" stroke-width="'+strokeW+'" stroke-linecap="round" stroke-linejoin="round"';
  var rot = el.rotation || 0;
  var tfAttr = rot ? ' transform="rotate('+numXML(rot)+' '+numXML(cx)+' '+numXML(cy)+')"' : '';
  function polyD(points){
    return points.map(function(p,i){ return (i===0?'M':'L')+numXML(p[0])+' '+numXML(p[1]); }).join(' ')+' Z';
  }
  var inner = '';
  switch (el.tool){
    case 'triangle':       inner = '<path d="'+polyD([[cx,by],[bx+bw,by+bh],[bx,by+bh]])+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    case 'right-triangle': inner = '<path d="'+polyD([[bx,by],[bx,by+bh],[bx+bw,by+bh]])+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    case 'parallelogram': {
      var sk = bw * (P.skew != null ? P.skew : 0.22);
      inner = '<path d="'+polyD([[bx+sk,by],[bx+bw,by],[bx+bw-sk,by+bh],[bx,by+bh]])+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    }
    case 'trapezoid': {
      var tr = P.topRatio != null ? P.topRatio : 0.6;
      var tw = bw*tr, tx = bx+(bw-tw)/2;
      inner = '<path d="'+polyD([[tx,by],[tx+tw,by],[bx+bw,by+bh],[bx,by+bh]])+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    }
    case 'rhombus':        inner = '<path d="'+polyD([[cx,by],[bx+bw,cy],[cx,by+bh],[bx,cy]])+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    case 'regular-polygon':
    case 'pentagon':
    case 'hexagon':
    case 'octagon': {
      var n = el.tool==='pentagon'?5 : el.tool==='hexagon'?6 : el.tool==='octagon'?8 : (Math.round(P.sides)||5);
      var rotIn = (P.rot != null ? P.rot : -90) * Math.PI/180;
      var ptsArr = [];
      for (var i=0; i<n; i++){
        var a = rotIn + i*2*Math.PI/n;
        ptsArr.push([cx+Math.cos(a)*bw/2, cy+Math.sin(a)*bh/2]);
      }
      inner = '<path d="'+polyD(ptsArr)+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    }
    case 'star': {
      var spts = Math.max(3, Math.round(P.points)||5);
      var innerR = P.innerRatio != null ? P.innerRatio : 0.382;
      var srot = (P.rot != null ? P.rot : -90) * Math.PI/180;
      var sp = [];
      for (var j=0; j<spts*2; j++){
        var a2 = srot + j*Math.PI/spts, r = j%2===0?1:innerR;
        sp.push([cx+Math.cos(a2)*bw/2*r, cy+Math.sin(a2)*bh/2*r]);
      }
      inner = '<path d="'+polyD(sp)+'"'+baseStroke+' fill="'+fillC+'"/>'; break;
    }
    case 'right-angle': {
      var as = P.arcSize != null ? P.arcSize : 0.5;
      var arm = Math.min(bw,bh)*as;
      inner = '<path d="M'+numXML(bx)+' '+numXML(by+bh-arm)+' L'+numXML(bx)+' '+numXML(by+bh)+' L'+numXML(bx+arm)+' '+numXML(by+bh)+'" fill="none"'+baseStroke+'/>'; break;
    }
    case 'coordinate-axes': {
      var tks = Math.max(2, Math.round(P.ticks)||5);
      var tl = Math.max(3, Math.min(bw,bh)*0.03), ar = Math.max(6, Math.min(bw,bh)*0.05);
      inner = '<g fill="none"'+baseStroke+'>';
      inner += '<line x1="'+numXML(bx)+'" y1="'+numXML(cy)+'" x2="'+numXML(bx+bw)+'" y2="'+numXML(cy)+'"/>';
      inner += '<line x1="'+numXML(cx)+'" y1="'+numXML(by+bh)+'" x2="'+numXML(cx)+'" y2="'+numXML(by)+'"/>';
      if (P.showArrows !== false){
        inner += '<polyline points="'+[bx+bw-ar,cy-ar*0.6,bx+bw,cy,bx+bw-ar,cy+ar*0.6].map(numXML).join(',')+'"/>';
        inner += '<polyline points="'+[cx-ar*0.6,by+ar,cx,by,cx+ar*0.6,by+ar].map(numXML).join(',')+'"/>';
      }
      var sx = bw/(2*tks), sy = bh/(2*tks);
      for (var k=1; k<=tks; k++){
        inner += '<line x1="'+numXML(cx+k*sx)+'" y1="'+numXML(cy-tl/2)+'" x2="'+numXML(cx+k*sx)+'" y2="'+numXML(cy+tl/2)+'"/>';
        inner += '<line x1="'+numXML(cx-k*sx)+'" y1="'+numXML(cy-tl/2)+'" x2="'+numXML(cx-k*sx)+'" y2="'+numXML(cy+tl/2)+'"/>';
        inner += '<line x1="'+numXML(cx-tl/2)+'" y1="'+numXML(cy-k*sy)+'" x2="'+numXML(cx+tl/2)+'" y2="'+numXML(cy-k*sy)+'"/>';
        inner += '<line x1="'+numXML(cx-tl/2)+'" y1="'+numXML(cy+k*sy)+'" x2="'+numXML(cx+tl/2)+'" y2="'+numXML(cy+k*sy)+'"/>';
      }
      inner += '</g>'; break;
    }
    case 'number-line': {
      var nt = Math.max(2, Math.round(P.ticks)||10);
      var sn = Math.round(P.startNum)||-5, nar = Math.max(6, Math.min(bw,bh)*0.05);
      var ntl = Math.max(6, Math.min(bh*0.4,14));
      inner = '<g fill="none"'+baseStroke+'>';
      inner += '<line x1="'+numXML(bx)+'" y1="'+numXML(cy)+'" x2="'+numXML(bx+bw)+'" y2="'+numXML(cy)+'"/>';
      if (P.showArrows !== false){
        inner += '<polyline points="'+[bx+bw-nar,cy-nar*0.6,bx+bw,cy,bx+bw-nar,cy+nar*0.6].map(numXML).join(',')+'"/>';
      }
      var nstep = bw/(nt+1);
      for (var ti=1; ti<=nt; ti++){
        inner += '<line x1="'+numXML(bx+ti*nstep)+'" y1="'+numXML(cy-ntl/2)+'" x2="'+numXML(bx+ti*nstep)+'" y2="'+numXML(cy+ntl/2)+'"/>';
      }
      inner += '</g>'; break;
    }
    case 'angle-arc': {
      var deg = P.degrees != null ? P.degrees : 90;
      var rr = Math.min(bw,bh), vx = bx, vy = by+bh;
      var a0 = -Math.PI/2 - (deg*Math.PI/180)/2, a1 = a0 + deg*Math.PI/180;
      var arcR = Math.min(rr*0.35, Math.min(bw,bh)*0.5);
      inner = '<g fill="none"'+baseStroke+'>';
      inner += '<line x1="'+numXML(vx)+'" y1="'+numXML(vy)+'" x2="'+numXML(vx+Math.cos(a0)*rr)+'" y2="'+numXML(vy+Math.sin(a0)*rr)+'"/>';
      inner += '<line x1="'+numXML(vx)+'" y1="'+numXML(vy)+'" x2="'+numXML(vx+Math.cos(a1)*rr)+'" y2="'+numXML(vy+Math.sin(a1)*rr)+'"/>';
      var ax0 = vx+Math.cos(a0)*arcR, ay0 = vy+Math.sin(a0)*arcR;
      var ax1 = vx+Math.cos(a1)*arcR, ay1 = vy+Math.sin(a1)*arcR;
      inner += '<path d="M '+numXML(ax0)+' '+numXML(ay0)+' A '+numXML(arcR)+' '+numXML(arcR)+' 0 '+((deg>180)?1:0)+' 1 '+numXML(ax1)+' '+numXML(ay1)+'"/>';
      inner += '</g>'; break;
    }
  }
  if (!inner) return '';
  return '<g'+tfAttr+opAttr+'>'+inner+'</g>';
};

// ── Icons ──
var ICON_STYLE = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
var MATH_ICONS = {
  'triangle':        '<polygon points="24,6 42,42 6,42" '+ICON_STYLE+'/>',
  'right-triangle':  '<polygon points="8,8 8,40 42,40" '+ICON_STYLE+'/>',
  'parallelogram':   '<polygon points="16,8 44,8 32,40 4,40" '+ICON_STYLE+'/>',
  'trapezoid':       '<polygon points="14,8 34,8 44,40 4,40" '+ICON_STYLE+'/>',
  'rhombus':         '<polygon points="24,4 44,24 24,44 4,24" '+ICON_STYLE+'/>',
  'regular-polygon': '<polygon points="24,4 43,18 36,42 12,42 5,18" '+ICON_STYLE+'/>',
  'pentagon':        '<polygon points="24,4 43,18 36,42 12,42 5,18" '+ICON_STYLE+'/>',
  'hexagon':         '<polygon points="14,6 34,6 44,24 34,42 14,42 4,24" '+ICON_STYLE+'/>',
  'octagon':         '<polygon points="14,4 34,4 44,14 44,34 34,44 14,44 4,34 4,14" '+ICON_STYLE+'/>',
  'star':            '<polygon points="24,3 30,18 46,18 33,28 38,44 24,34 10,44 15,28 2,18 18,18" '+ICON_STYLE+'/>',
  'right-angle':     '<polyline points="8,42 8,20 30,20" '+ICON_STYLE+'/>',
  'coordinate-axes': '<line x1="4" y1="24" x2="44" y2="24" '+ICON_STYLE+'/><line x1="24" y1="44" x2="24" y2="4" '+ICON_STYLE+'/><polyline points="20,8 24,4 28,8" '+ICON_STYLE+'/><polyline points="40,20 44,24 40,28" '+ICON_STYLE+'/>',
  'number-line':     '<line x1="4" y1="24" x2="44" y2="24" '+ICON_STYLE+'/><line x1="12" y1="19" x2="12" y2="29" '+ICON_STYLE+'/><line x1="24" y1="19" x2="24" y2="29" '+ICON_STYLE+'/><line x1="36" y1="19" x2="36" y2="29" '+ICON_STYLE+'/><polyline points="40,20 44,24 40,28" '+ICON_STYLE+'/>',
  'angle-arc':       '<line x1="4" y1="40" x2="44" y2="40" '+ICON_STYLE+'/><line x1="4" y1="40" x2="36" y2="8" '+ICON_STYLE+'/><path d="M 20 40 A 16 16 0 0 0 14 24" '+ICON_STYLE+'/>'
};

var TRIGGER_ICON =
  '<svg viewBox="0 0 24 24">' +
    '<rect x="3" y="3" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<circle cx="17" cy="7" r="4" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M7 21l-4-7h8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="14" y="14" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/>' +
  '</svg>';

// ═════════════════════════════════════════════════════════
// Panel UI
// ═════════════════════════════════════════════════════════
function _buildPanelHTML(){
  return '' +
    '<div class="shape-panel__head">' +
      '<h3>کتابخانه اشکال</h3>' +
      '<button class="shape-panel__close" aria-label="بستن">' +
        '<svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>' +
      '</button>' +
    '</div>' +
    '<div class="shape-tabs" role="tablist">' +
      '<button data-tab="math" class="active" role="tab">هندسی</button>' +
      '<button data-tab="symbols" role="tab">نمادها</button>' +
    '</div>' +
    '<div class="shape-panel__body">' +
      '<div data-tab-content="math" class="shape-tab-content">' +
        '<section class="math-section"><div class="math-grid"></div></section>' +
        '<section class="math-section" id="math-settings" hidden>' +
          '<h4>ابعاد</h4>' +
          '<div class="math-row">' +
            '<div class="math-inline-field"><span class="lbl">W</span><input type="number" id="math-w" min="10" max="5000" step="1"></div>' +
            '<div class="math-inline-field"><span class="lbl">H</span><input type="number" id="math-h" min="10" max="5000" step="1"></div>' +
            '<button class="math-icon-btn" id="math-lock" title="قفل نسبت" aria-pressed="false">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="math-row">' +
            '<div class="math-inline-field"><span class="lbl">↻</span><input type="number" id="math-rot" min="-360" max="360" step="1"><span class="unit">°</span></div>' +
            '<button class="math-icon-btn" id="math-snap" title="قفل به شبکه" aria-pressed="false">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>' +
            '</button>' +
          '</div>' +
        '</section>' +
        '<section class="math-section" id="math-params-section" hidden>' +
          '<h4>پارامترها</h4>' +
          '<div class="math-params" id="math-params-container"></div>' +
        '</section>' +
        '<div class="shape-hint" id="math-hint"></div>' +
      '</div>' +
      '<div data-tab-content="symbols" class="shape-tab-content" hidden>' +
        '<div class="symbols-slot"></div>' +
      '</div>' +
    '</div>';
}

function _initPanel(){
  if (document.getElementById(PANEL_ID)) return;
  var toolbar = document.querySelector('.toolbar');
  if (!toolbar) return;

  // Hide old stencil trigger + panel (their content will be moved)
  var oldStencilBtn = document.getElementById('stencil-toggle');
  if (oldStencilBtn) oldStencilBtn.style.display = 'none';
  var oldStencilPanel = document.getElementById('stencil-panel');
  if (oldStencilPanel) oldStencilPanel.style.display = 'none';

  // Create unified trigger
  var trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'tool shape-trigger';
  trigger.setAttribute('aria-label', 'کتابخانه اشکال');
  trigger.title = 'کتابخانه اشکال';
  trigger.innerHTML = TRIGGER_ICON;
  trigger.addEventListener('click', function(e){
    e.preventDefault(); e.stopImmediatePropagation();
    _togglePanel();
  }, true);

  // Insert after .tool[data-tool="hand"]
  var handBtn = toolbar.querySelector('.tool[data-tool="hand"]');
  if (handBtn){
    var div1 = document.createElement('div'); div1.className = 'divider';
    var div2 = document.createElement('div'); div2.className = 'divider';
    handBtn.after(div1);
    div1.after(trigger);
    trigger.after(div2);
  } else {
    toolbar.insertBefore(trigger, toolbar.firstChild);
  }

  // Build panel
  var panel = document.createElement('div');
  panel.id = PANEL_ID;
  panel.className = 'shape-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'کتابخانه اشکال');
  panel.innerHTML = _buildPanelHTML();
  document.body.appendChild(panel);

  // Populate math grid
  var mathGrid = panel.querySelector('.math-grid');
  MATH_SHAPE_IDS.forEach(function(id){
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'math-shape-btn';
    b.dataset.shape = id;
    b.title = SHAPE_DEFS[id].label;
    b.setAttribute('aria-label', SHAPE_DEFS[id].label);
    b.innerHTML = '<svg viewBox="0 0 48 48">' + MATH_ICONS[id] + '</svg><span>' + SHAPE_DEFS[id].label + '</span>';
    b.addEventListener('click', function(){ _selectMathShape(id); });
    mathGrid.appendChild(b);
  });

  // Move stencil grid into symbols tab
  var stencilGrid = document.getElementById('stencil-grid');
  var slot = panel.querySelector('.symbols-slot');
  if (stencilGrid && slot){
    slot.appendChild(stencilGrid);
    if (stencilGrid.children.length === 0){
      slot.innerHTML = '<div class="shape-empty">نمادی برای نمایش نیست</div>';
    }
  } else if (slot) {
    slot.innerHTML = '<div class="shape-empty">کتابخانه نمادها بارگذاری نشد</div>';
  }

  // Tab switching
  panel.querySelectorAll('.shape-tabs button').forEach(function(btn){
    btn.addEventListener('click', function(){ _switchTab(btn.dataset.tab); });
  });

  // Close
  panel.querySelector('.shape-panel__close').addEventListener('click', _closePanel);

  // Size/param controls
  ['math-w','math-h','math-rot'].forEach(function(id){
    var inp = document.getElementById(id);
    if (inp) inp.addEventListener('change', _applySizeChange);
  });
  var lockBtn = document.getElementById('math-lock');
  if (lockBtn) lockBtn.addEventListener('click', function(){
    var on = this.classList.toggle('active');
    this.setAttribute('aria-pressed', on);
    var t = _mathTarget();
    if (!t) return;
    if (t.mode === 'edit') t.element.lockAspect = on;
    else { mathDefaults.lockAspect = on; _saveMathDefaults(); }
  });
  var snapBtn = document.getElementById('math-snap');
  if (snapBtn) snapBtn.addEventListener('click', function(){
    var on = this.classList.toggle('active');
    this.setAttribute('aria-pressed', on);
    mathDefaults.snapGrid = on;
    _saveMathDefaults();
  });

  // HUD
  var hud = document.createElement('div');
  hud.id = 'math-hud'; hud.className = 'math-hud';
  document.body.appendChild(hud);

  // Sync on selection/tool change
  canvas.addEventListener('pointerup', function(){ setTimeout(_syncPanel, 0); });
  if (window.MutationObserver){
    new MutationObserver(function(){
      var p = document.getElementById(PANEL_ID);
      if (p && p.classList.contains('open')) _syncPanel();
    }).observe(document.body, { attributes: true, attributeFilter: ['data-tool'] });
  }

  // Esc to close panel (unless drawing)
  document.addEventListener('keydown', function(e){
    if (e.key !== 'Escape') return;
    if (state.current || state.dragging) return;
    var p = document.getElementById(PANEL_ID);
    if (p && p.classList.contains('open')){
      _closePanel();
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
}

function _switchTab(tab){
  var panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  ACTIVE_TAB = tab;
  panel.querySelectorAll('.shape-tabs button').forEach(function(b){
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  panel.querySelectorAll('.shape-tab-content').forEach(function(c){
    c.hidden = c.dataset.tabContent !== tab;
  });
}

function _togglePanel(){
  var panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  if (panel.classList.contains('open')) _closePanel();
  else _openPanel();
}

function _openPanel(){
  var panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  // Close other panels
  document.querySelectorAll('.side-panel.open, .panel.open').forEach(function(x){
    x.classList.remove('open');
  });
  panel.classList.add('open');
  _switchTab(ACTIVE_TAB);
  _syncPanel();
}

function _closePanel(){
  var panel = document.getElementById(PANEL_ID);
  if (panel) panel.classList.remove('open');
}

function _selectMathShape(id){
  state.tool = id;
  document.body.dataset.tool = id;
  mathDefaults.params[id] = _sanitizeParams(id, mathDefaults.params[id] || SHAPE_DEFS[id].params);
  _saveMathDefaults();
  _syncPanel();
  scheduleRender();
}

function _mathTarget(){
  var ids = selectedIds(), mathSel = [];
  for (var i = 0; i < ids.length; i++){
    var el = findById(ids[i]);
    if (el && isMathShape(el.tool)) mathSel.push(el);
  }
  if (mathSel.length === 1) return { mode:'edit', element: mathSel[0] };
  if (isMathShape(state.tool)) return { mode:'default', tool: state.tool };
  return null;
}

function _syncPanelTab(){
  var ids = selectedIds();
  if (ids.length === 1){
    var el = findById(ids[0]);
    if (el){
      if (isMathShape(el.tool)) _switchTab('math');
      else if (el.tool === 'stencil') _switchTab('symbols');
    }
  }
}

function _syncPanel(){
  var panel = document.getElementById(PANEL_ID);
  if (!panel) return;

  var activeId = null, ids = selectedIds();
  if (ids.length === 1){
    var el = findById(ids[0]);
    if (el && isMathShape(el.tool)) activeId = el.tool;
  }
  if (!activeId && isMathShape(state.tool)) activeId = state.tool;
  panel.querySelectorAll('.math-shape-btn').forEach(function(b){
    b.classList.toggle('active', b.dataset.shape === activeId);
  });

  var trigger = document.querySelector('.shape-trigger');
  if (trigger){
    trigger.classList.toggle('active', !!activeId);
    trigger.classList.toggle('has-selection', ids.length > 0 && !!activeId);
  }

  _syncPanelTab();

  var target = _mathTarget();
  var settingsSec = document.getElementById('math-settings');
  var paramsSec = document.getElementById('math-params-section');
  var hintEl = document.getElementById('math-hint');

  if (!target){
    settingsSec.hidden = true;
    paramsSec.hidden = true;
    if (hintEl) hintEl.textContent = 'یک شکل انتخاب کن یا از گرید بالا بکش';
    return;
  }

  settingsSec.hidden = false;

  var w, h, rot, locked;
  if (target.mode === 'edit'){
    var b = _origBounds(target.element);
    w = Math.round(b.w); h = Math.round(b.h);
    rot = target.element.rotation || 0;
    locked = !!target.element.lockAspect;
  } else {
    w = mathDefaults.width; h = mathDefaults.height; rot = mathDefaults.rotation;
    locked = mathDefaults.lockAspect;
  }
  document.getElementById('math-w').value = w;
  document.getElementById('math-h').value = h;
  document.getElementById('math-rot').value = rot;

  var lockBtn = document.getElementById('math-lock');
  if (lockBtn){ lockBtn.classList.toggle('active', locked); lockBtn.setAttribute('aria-pressed', locked); }
  var snapBtn = document.getElementById('math-snap');
  if (snapBtn){ snapBtn.classList.toggle('active', mathDefaults.snapGrid); snapBtn.setAttribute('aria-pressed', mathDefaults.snapGrid); }

  var tool = target.mode === 'edit' ? target.element.tool : target.tool;
  var current = target.mode === 'edit'
    ? _sanitizeParams(tool, target.element.params)
    : _sanitizeParams(tool, mathDefaults.params[tool] || {});

  var container = document.getElementById('math-params-container');
  container.innerHTML = '';
  var schema = SHAPE_DEFS[tool].schema || [];
  if (!schema.length){ paramsSec.hidden = true; }
  else {
    paramsSec.hidden = false;
    schema.forEach(function(f){
      var wrap = document.createElement('div');
      if (f.type === 'toggle'){
        wrap.className = 'math-param-toggle';
        var cb = document.createElement('input');
        cb.type = 'checkbox'; cb.id = 'mp_' + f.key;
        cb.checked = !!current[f.key];
        cb.addEventListener('change', function(){ _updateParam(tool, f.key, cb.checked); });
        var lb = document.createElement('label');
        lb.htmlFor = cb.id; lb.textContent = f.label;
        wrap.appendChild(cb); wrap.appendChild(lb);
      } else {
        wrap.className = 'math-param';
        var lbl = document.createElement('label'); lbl.textContent = f.label;
        var inp = document.createElement('input');
        inp.type = 'number';
        inp.min = f.min != null ? f.min : '';
        inp.max = f.max != null ? f.max : '';
        inp.step = f.step != null ? f.step : 1;
        inp.value = current[f.key];
        inp.addEventListener('change', function(){
          var v = parseFloat(inp.value);
          if (!isFinite(v)) return;
          _updateParam(tool, f.key, v);
        });
        wrap.appendChild(lbl); wrap.appendChild(inp);
      }
      container.appendChild(wrap);
    });
  }

  if (hintEl){
    hintEl.textContent = target.mode === 'edit'
      ? 'تغییرات فوراً اعمال می‌شود'
      : 'برای شکل‌های جدید ذخیره می‌شود';
  }
}

function _updateParam(tool, key, value){
  if (typeof canEdit === 'function' && !canEdit()){ denyEdit(); return; }
  var t = _mathTarget();
  if (!t) return;
  if (t.mode === 'edit'){
    if (t.element.locked){ toast('این شکل قفل است'); return; }
    t.element.params = t.element.params || {};
    t.element.params[key] = value;
    pushHistory(); scheduleRender();
  } else {
    mathDefaults.params[tool] = mathDefaults.params[tool] || {};
    mathDefaults.params[tool][key] = value;
    _saveMathDefaults();
  }
  _syncPanel();
}

function _applySizeChange(){
  if (typeof canEdit === 'function' && !canEdit()){ denyEdit(); return; }
  var t = _mathTarget();
  if (!t) return;
  var wIn = document.getElementById('math-w'), hIn = document.getElementById('math-h'), rotIn = document.getElementById('math-rot');
  var newW = num(parseFloat(wIn.value), 10, 5000, 200);
  var newH = num(parseFloat(hIn.value), 10, 5000, 200);
  var newRot = num(parseFloat(rotIn.value), -360, 360, 0);

  if (t.mode === 'edit'){
    var el = t.element;
    if (el.locked){ toast('این شکل قفل است'); _syncPanel(); return; }
    var b = _origBounds(el), ratio = b.w / (b.h || 1);
    var lockActive = document.getElementById('math-lock').classList.contains('active');
    if (lockActive){
      var dW = Math.abs(newW - b.w), dH = Math.abs(newH - b.h);
      if (dW > dH && dW > 0.5){ newH = newW / ratio; hIn.value = Math.round(newH); }
      else if (dH > dW && dH > 0.5){ newW = newH * ratio; wIn.value = Math.round(newW); }
    }
    var cx = b.x + b.w/2, cy = b.y + b.h/2;
    el.x1 = cx - newW/2; el.y1 = cy - newH/2;
    el.x2 = cx + newW/2; el.y2 = cy + newH/2;
    el.rotation = newRot;
    pushHistory(); scheduleRender();
  } else {
    mathDefaults.width = newW; mathDefaults.height = newH; mathDefaults.rotation = newRot;
    _saveMathDefaults();
  }
}

// ═════════════════════════════════════════════════════════
// Drawing pipeline for math shapes
// ═════════════════════════════════════════════════════════
document.addEventListener('pointerdown', function(e){
  if (e.target !== canvas) return;
  if (!isMathShape(state.tool)) return;
  if (e.button === 1 || e.button === 2 || state.space) return;
  if (e.button !== 0) return;
  if (collab.active && !collab.isHost && !collab.canDraw){ denyEdit(); return; }
  e.stopPropagation(); e.preventDefault();
  if (typeof hideContextMenu === 'function') hideContextMenu();
  if (typeof hideHint === 'function') hideHint();

  document.body.classList.add('drawing-math');

  var w = toWorld(e.clientX, e.clientY);
  if (mathDefaults.snapGrid){
    w.x = Math.round(w.x/GRID_SIZE)*GRID_SIZE;
    w.y = Math.round(w.y/GRID_SIZE)*GRID_SIZE;
  }
  var tool = state.tool;
  var initialParams = _sanitizeParams(tool, mathDefaults.params[tool] || SHAPE_DEFS[tool].params);

  state.current = {
    id: uid(), tool: tool,
    color: state.color, fill: state.fill,
    width: state.width, opacity: state.opacity,
    x1: w.x, y1: w.y, x2: w.x, y2: w.y,
    rotation: mathDefaults.rotation,
    params: JSON.parse(JSON.stringify(initialParams))
  };
  state.dragging = { type: 'math-draw', sx: w.x, sy: w.y };
  try { canvas.setPointerCapture(e.pointerId); } catch(err){}
  scheduleRender();
}, true);

document.addEventListener('pointermove', function(e){
  if (!state.dragging || state.dragging.type !== 'math-draw') return;
  if (!state.current) return;
  e.stopPropagation(); e.preventDefault();

  var w = toWorld(e.clientX, e.clientY);
  if (mathDefaults.snapGrid){
    w.x = Math.round(w.x/GRID_SIZE)*GRID_SIZE;
    w.y = Math.round(w.y/GRID_SIZE)*GRID_SIZE;
  }
  if (e.shiftKey){
    var dx = w.x - state.dragging.sx, dy = w.y - state.dragging.sy;
    var m = Math.max(Math.abs(dx), Math.abs(dy));
    w.x = state.dragging.sx + Math.sign(dx||1)*m;
    w.y = state.dragging.sy + Math.sign(dy||1)*m;
  }
  state.current.x2 = w.x; state.current.y2 = w.y;
  scheduleRender();
  _showHUD(e.clientX, e.clientY, Math.abs(w.x - state.dragging.sx), Math.abs(w.y - state.dragging.sy));
}, true);

document.addEventListener('pointerup', function(e){
  if (!state.dragging || state.dragging.type !== 'math-draw') return;
  if (!state.current) return;
  e.stopPropagation(); e.preventDefault();

  var w = toWorld(e.clientX, e.clientY);
  if (mathDefaults.snapGrid){
    w.x = Math.round(w.x/GRID_SIZE)*GRID_SIZE;
    w.y = Math.round(w.y/GRID_SIZE)*GRID_SIZE;
  }
  if (e.shiftKey){
    var dx = w.x - state.dragging.sx, dy = w.y - state.dragging.sy;
    var m = Math.max(Math.abs(dx), Math.abs(dy));
    w.x = state.dragging.sx + Math.sign(dx||1)*m;
    w.y = state.dragging.sy + Math.sign(dy||1)*m;
  }
  state.current.x2 = w.x; state.current.y2 = w.y;

  var bw = Math.abs(state.current.x2 - state.current.x1);
  var bh = Math.abs(state.current.y2 - state.current.y1);

  try { canvas.releasePointerCapture(e.pointerId); } catch(err){}
  document.body.classList.remove('drawing-math');
  _hideHUD();

  if (bw < 4 || bh < 4){
    state.current = null; state.dragging = null; scheduleRender(); return;
  }
  mathDefaults.params[state.current.tool] = JSON.parse(JSON.stringify(state.current.params));
  _saveMathDefaults();

  var el = state.current;
  state.current = null; state.dragging = null;
  state.elements.push(el);
  pushHistory(); scheduleRender();
  if (typeof scheduleRenderLayers === 'function') scheduleRenderLayers();
  _syncPanel();
}, true);

document.addEventListener('pointercancel', function(){
  if (state.dragging && state.dragging.type === 'math-draw'){
    state.current = null; state.dragging = null;
    document.body.classList.remove('drawing-math');
    _hideHUD(); scheduleRender();
  }
}, true);

function _showHUD(cx, cy, w, h){
  var hud = document.getElementById('math-hud');
  if (!hud) return;
  hud.textContent = Math.round(w) + ' × ' + Math.round(h);
  hud.classList.add('show');
  var pad = 14, x = cx + pad, y = cy + pad;
  var rect = hud.getBoundingClientRect();
  if (x + rect.width > window.innerWidth - 8) x = cx - rect.width - pad;
  if (y + rect.height > window.innerHeight - 8) y = cy - rect.height - pad;
  hud.style.left = x + 'px'; hud.style.top = y + 'px';
}
function _hideHUD(){ var hud = document.getElementById('math-hud'); if (hud) hud.classList.remove('show'); }

// Boot
if (document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', _initPanel);
} else {
  _initPanel();
}

window.NegarShapes = {
  mathShapes: MATH_SHAPE_IDS,
  defaults: mathDefaults,
  resync: _syncPanel
};

})();

})();

