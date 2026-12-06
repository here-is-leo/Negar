/* ═══════════════════════════════════════════════════════════
   Negar Collaboration Module
   - E2EE (AES-GCM 128-bit) با کلید در URL fragment
   - کنترل دسترسی (تماشاگر / ویرایشگر)
   - لینک به سبک Excalidraw: #room=<40-hex>,<22-char-base64url>
   ═══════════════════════════════════════════════════════════ */
(function(){
'use strict';

var WS_BASE = 'wss://negar-relay.YOUR-SUBDOMAIN.workers.dev'; // ← تغییر دهید

var Collab = {
  enabled: false,
  roomId: null,
  roomKey: null,          // CryptoKey
  socket: null,
  clientId: null,
  clientName: 'مهمان',
  isHost: false,
  role: 'editor',         // 'editor' | 'viewer'
  members: new Map(),     // clientId -> { name, role, isHost, online, lastSeen }
  isApplyingRemote: false,
  _reconnectTimer: null,
  _heartbeatTimer: null,
  _pollTimer: null,
  _lastSig: new Map(),    // id -> signature
  _sendTimer: null,
  _sendQueue: []
};

// ────────── helpers ──────────
function waitApp() {
  return new Promise(function(resolve) {
    if (window.__negar) return resolve();
    var n = 0;
    var i = setInterval(function() {
      if (window.__negar) { clearInterval(i); resolve(); }
      else if (++n > 100) { clearInterval(i); }
    }, 50);
  });
}

function b64uEncode(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  var bin = atob(str);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function genRoomId() {
  var a = new Uint8Array(20);
  crypto.getRandomValues(a);
  var s = '';
  for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16);
  return s;
}
async function genKey() {
  var k = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 128 }, true, ['encrypt', 'decrypt']
  );
  var raw = await crypto.subtle.exportKey('raw', k);
  return { key: k, keyStr: b64uEncode(new Uint8Array(raw)) };
}
async function importKey(keyStr) {
  var raw = b64uDecode(keyStr);
  if (raw.length !== 16) throw new Error('invalid key');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptMsg(obj, key) {
  var iv = crypto.getRandomValues(new Uint8Array(12));
  var data = new TextEncoder().encode(JSON.stringify(obj));
  var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, data);
  var combined = new Uint8Array(12 + ct.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ct), 12);
  return b64uEncode(combined);
}
async function decryptMsg(b64, key) {
  var all = b64uDecode(b64);
  var iv = all.slice(0, 12);
  var ct = all.slice(12);
  var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
  return JSON.parse(new TextDecoder().decode(pt));
}

function getClientId() {
  var id = localStorage.getItem('negar-client-id');
  if (!id || !/^c_[a-f0-9]{20,40}$/.test(id)) {
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    id = 'c_';
    for (var i = 0; i < a.length; i++) id += (a[i] < 16 ? '0' : '') + a[i].toString(16);
    localStorage.setItem('negar-client-id', id);
  }
  return id;
}

// ────────── signature برای تشخیص تغییرات ──────────
function elSig(el) {
  var s = el.id + '|' + el.tool;
  if (el.x !== undefined) s += '|' + Math.round(el.x) + ',' + Math.round(el.y);
  if (el.x1 !== undefined) s += '|' + Math.round(el.x1) + ',' + Math.round(el.y1) + ',' + Math.round(el.x2) + ',' + Math.round(el.y2);
  if (el.points && el.points.length) {
    s += '|p' + el.points.length;
    s += ',' + Math.round(el.points[0].x) + ',' + Math.round(el.points[el.points.length-1].x);
  }
  if (el.text) s += '|t' + el.text.length;
  if (el.width !== undefined) s += '|w' + el.width;
  if (el.color) s += '|c' + el.color;
  if (el.fill) s += '|f' + el.fill;
  if (el.hidden) s += '|h';
  if (el.opacity !== undefined) s += '|o' + el.opacity;
  return s;
}

function cleanEl(el) {
  // فقط فیلدهای قابل سریالایز شدن (بدون _img و _pdf و ...)
  var out = {};
  for (var k in el) {
    if (k.charAt(0) === '_') continue;
    out[k] = el[k];
  }
  return out;
}

// ────────── ارسال پیام رمزنگاری‌شده ──────────
function send(obj) {
  if (!Collab.socket || Collab.socket.readyState !== 1) return;
  Collab._sendQueue.push(obj);
  if (Collab._sendTimer) return;
  Collab._sendTimer = setTimeout(flushSend, 40);
}
async function flushSend() {
  Collab._sendTimer = null;
  var q = Collab._sendQueue;
  Collab._sendQueue = [];
  for (var i = 0; i < q.length; i++) {
    try {
      var enc = await encryptMsg(q[i], Collab.roomKey);
      if (Collab.socket && Collab.socket.readyState === 1) {
        Collab.socket.send(enc);
      }
    } catch (e) { console.warn('[Negar] encrypt failed', e); }
  }
}

// ────────── منطق تغییرات و همگام‌سازی ──────────
function broadcastChange() {
  if (!Collab.enabled || !Collab.canEdit()) return;
  var state = window.__negar.state;
  if (state.current || state.dragging) return; // وسط کشیدن یا رسم

  var added = [], updated = [], removed = [];
  var seen = new Set();
  for (var i = 0; i < state.elements.length; i++) {
    var el = state.elements[i];
    seen.add(el.id);
    var sig = elSig(el);
    var prev = Collab._lastSig.get(el.id);
    if (!prev) added.push(el);
    else if (prev !== sig) updated.push(el);
    Collab._lastSig.set(el.id, sig);
  }
  for (var k of Array.from(Collab._lastSig.keys())) {
    if (!seen.has(k)) { removed.push(k); Collab._lastSig.delete(k); }
  }
  if (!added.length && !updated.length && !removed.length) return;

  send({
    t: 'change',
    from: Collab.clientId,
    added: added.map(cleanEl),
    updated: updated.map(cleanEl),
    removed: removed
  });
}

function applyRemoteChange(msg) {
  if (!msg || msg.t !== 'change') return;
  var state = window.__negar.state;
  var find = window.__negar.findById;
  Collab.isApplyingRemote = true;

  if (msg.added) for (var i = 0; i < msg.added.length; i++) {
    var el = window.__negar.sanitizeElement(msg.added[i]);
    if (!el) continue;
    if (!find(el.id)) state.elements.push(el);
    Collab._lastSig.set(el.id, elSig(el));
  }
  if (msg.updated) for (var j = 0; j < msg.updated.length; j++) {
    var u = window.__negar.sanitizeElement(msg.updated[j]);
    if (!u) continue;
    var ex = find(u.id);
    if (ex) {
      var idx = state.elements.indexOf(ex);
      state.elements[idx] = u;
    } else {
      state.elements.push(u);
    }
    Collab._lastSig.set(u.id, elSig(u));
  }
  if (msg.removed) for (var r = 0; r < msg.removed.length; r++) {
    var id = msg.removed[r];
    var el2 = find(id);
    if (el2) state.elements.splice(state.elements.indexOf(el2), 1);
    Collab._lastSig.delete(id);
  }
  window.__negar.scheduleRender();
  Collab.isApplyingRemote = false;
}

function applyScene(msg) {
  // دریافت کل صحنه (هنگام ورود به اتاق)
  if (!msg || msg.t !== 'sync' || !msg.elements) return;
  var state = window.__negar.state;
  var find = window.__negar.findById;
  Collab.isApplyingRemote = true;
  for (var i = 0; i < msg.elements.length; i++) {
    var el = window.__negar.sanitizeElement(msg.elements[i]);
    if (!el) continue;
    var ex = find(el.id);
    if (ex) state.elements[state.elements.indexOf(ex)] = el;
    else state.elements.push(el);
    Collab._lastSig.set(el.id, elSig(el));
  }
  window.__negar.scheduleRender();
  Collab.isApplyingRemote = false;
}

// ────────── مدیریت پیام‌های دریافتی ──────────
async function onMessage(raw) {
  try {
    var msg = await decryptMsg(raw, Collab.roomKey);
    if (!msg || msg.from === Collab.clientId) return;

    switch (msg.t) {
      case 'presence':
        handlePresence(msg);
        break;
      case 'sync-req':
        // فقط کوچک‌ترین clientId پاسخ می‌دهد تا از پاسخ‌های تکراری جلوگیری شود
        var online = Array.from(Collab.members.values())
          .filter(function(m){ return m.online && m.clientId !== msg.from; })
          .map(function(m){ return m.clientId; })
          .sort();
        if (online[0] === Collab.clientId) {
          var state = window.__negar.state;
          send({
            t: 'sync',
            from: Collab.clientId,
            to: msg.from,
            elements: state.elements.map(cleanEl)
          });
        }
        break;
      case 'sync':
        if (msg.to === Collab.clientId) applyScene(msg);
        break;
      case 'change':
        applyRemoteChange(msg);
        break;
      case 'role-set':
        if (msg.target === Collab.clientId) {
          Collab.role = (msg.role === 'viewer') ? 'viewer' : 'editor';
          updateUI();
          if (Collab.role === 'viewer') {
            var s = window.__negar.state;
            if (s.current) { s.current = null; window.__negar.scheduleRender(); }
            toast('شما به حالت تماشا تغییر یافتید', false);
          }
        }
        break;
      case 'leave':
        Collab.members.delete(msg.from);
        updateUI();
        break;
    }
  } catch (e) {
    // پیام نامعتبر — نادیده بگیر
  }
}

function handlePresence(msg) {
  var m = Collab.members.get(msg.from) || {};
  m.clientId = msg.from;
  m.name = msg.name || 'مهمان';
  m.isHost = !!msg.isHost;
  m.role = (msg.role === 'viewer') ? 'viewer' : 'editor';
  m.online = true;
  m.lastSeen = Date.now();
  Collab.members.set(msg.from, m);
  updateUI();
}

// ────────── اتصال ──────────
function connect() {
  if (Collab.socket) { try { Collab.socket.close(); } catch(e){} }

  var url = WS_BASE + '/ws/' + Collab.roomId;
  var ws = new WebSocket(url);
  Collab.socket = ws;

  ws.onopen = function() {
    Collab._reconnectTimer = null;
    sendPresence();
    send({ t: 'sync-req', from: Collab.clientId });
    startHeartbeat();
  };

  ws.onmessage = function(e) { onMessage(e.data); };

  ws.onclose = function() {
    stopHeartbeat();
    if (Collab.enabled) {
      setReconnectBanner(true);
      Collab._reconnectTimer = setTimeout(connect, 3000);
    }
  };

  ws.onerror = function() {};

  startPolling();
}

function sendPresence() {
  send({
    t: 'presence',
    from: Collab.clientId,
    name: Collab.clientName,
    isHost: Collab.isHost,
    role: Collab.role
  });
}

function startHeartbeat() {
  stopHeartbeat();
  Collab._heartbeatTimer = setInterval(function() {
    sendPresence();
    // حذف اعضایی که ۴۵ ثانیه ساکت بوده‌اند
    var now = Date.now();
    var changed = false;
    for (var [id, m] of Collab.members) {
      if (m.online && now - m.lastSeen > 45000) {
        m.online = false;
        changed = true;
      }
    }
    if (changed) updateUI();
  }, 15000);
}
function stopHeartbeat() {
  if (Collab._heartbeatTimer) {
    clearInterval(Collab._heartbeatTimer);
    Collab._heartbeatTimer = null;
  }
}

function startPolling() {
  if (Collab._pollTimer) return;
  Collab._pollTimer = setInterval(function() {
    if (!Collab.enabled || !Collab.canEdit()) return;
    if (Collab.isApplyingRemote) return;
    broadcastChange();
  }, 200);
}

// ────────── کنترل دسترسی ──────────
Collab.canEdit = function() {
  return !Collab.enabled || Collab.role === 'editor' || Collab.isHost;
};

// ────────── API عمومی ──────────
Collab.init = async function() {
  await waitApp();
  Collab.clientId = getClientId();
  Collab.clientName = localStorage.getItem('negar-client-name') || 'مهمان';

  // لینک اتاق در URL؟
  var hash = location.hash;
  if (hash.indexOf('#room=') === 0) {
    var parts = hash.slice(6).split(',');
    var roomId = parts[0], keyStr = parts[1];
    if (/^[a-f0-9]{40}$/i.test(roomId) && /^[A-Za-z0-9_-]{22}$/.test(keyStr)) {
      try {
        Collab.roomKey = await importKey(keyStr);
        Collab.roomId = roomId;
        var hostMarker = localStorage.getItem('negar-host-' + roomId);
        Collab.isHost = (hostMarker === Collab.clientId);
        Collab.role = 'editor';
        Collab.enabled = true;
        connect();
        updateUI();
      } catch (e) {
        toast('لینک اتاق نامعتبر است', true);
      }
    }
  } else {
    updateUI(); // نمایش دکمه «ایجاد جلسه»
  }
};

Collab.createRoom = async function() {
  if (Collab.enabled) { toast('شما در حال حاضر در یک اتاق هستید', true); return; }
  var roomId = genRoomId();
  var k = await genKey();
  localStorage.setItem('negar-host-' + roomId, Collab.clientId);
  Collab.roomId = roomId;
  Collab.roomKey = k.key;
  Collab.isHost = true;
  Collab.role = 'editor';
  Collab.enabled = true;
  var link = location.origin + location.pathname + '#room=' + roomId + ',' + k.keyStr;
  history.replaceState(null, '', link);
  connect();
  updateUI();
  // کپی لینک در کلیپ‌بورد
  try { await navigator.clipboard.writeText(link); toast('لینک اتاق کپی شد ✓', false); }
  catch(e){ toast('لینک: ' + link, false); }
};

Collab.joinRoom = async function(input) {
  if (Collab.enabled) return;
  input = (input || '').trim();
  var roomId, keyStr;
  if (input.indexOf('#room=') >= 0) {
    var h = input.slice(input.indexOf('#room=') + 6);
    var parts = h.split(',');
    roomId = parts[0]; keyStr = parts[1];
  } else {
    var parts2 = input.split(',');
    roomId = parts2[0]; keyStr = parts2[1];
  }
  if (!/^[a-f0-9]{40}$/i.test(roomId) || !/^[A-Za-z0-9_-]{22}$/.test(keyStr)) {
    toast('لینک اتاق نامعتبر است', true); return;
  }
  try {
    Collab.roomKey = await importKey(keyStr);
    Collab.roomId = roomId;
    var hostMarker = localStorage.getItem('negar-host-' + roomId);
    Collab.isHost = (hostMarker === Collab.clientId);
    Collab.role = 'editor';
    Collab.enabled = true;
    history.replaceState(null, '', '#room=' + roomId + ',' + keyStr);
    connect();
    updateUI();
  } catch (e) {
    toast('لینک اتاق نامعتبر است', true);
  }
};

Collab.leaveRoom = function() {
  if (Collab.socket) {
    try { send({ t: 'leave', from: Collab.clientId }); } catch(e){}
    try { Collab.socket.close(); } catch(e){}
  }
  if (Collab._reconnectTimer) { clearTimeout(Collab._reconnectTimer); Collab._reconnectTimer = null; }
  if (Collab._pollTimer) { clearInterval(Collab._pollTimer); Collab._pollTimer = null; }
  stopHeartbeat();
  Collab.enabled = false;
  Collab.roomId = null;
  Collab.roomKey = null;
  Collab.socket = null;
  Collab.members.clear();
  Collab._lastSig.clear();
  Collab._sendQueue = [];
  history.replaceState(null, '', location.pathname);
  updateUI();
};

Collab.setName = function(name) {
  name = (name || '').trim().slice(0, 32) || 'مهمان';
  Collab.clientName = name;
  localStorage.setItem('negar-client-name', name);
  sendPresence();
  updateUI();
};

Collab.setRole = function(clientId, role) {
  if (!Collab.isHost) { toast('فقط میزبان می‌تواند نقش تعیین کند', true); return; }
  if (clientId === Collab.clientId) return;
  var m = Collab.members.get(clientId);
  if (!m) return;
  m.role = role;
  send({ t: 'role-set', from: Collab.clientId, target: clientId, role: role });
  updateUI();
};

// ────────── UI ──────────
function toast(text, isError) {
  var el = document.getElementById('toasts');
  if (!el) { console.log('[Negar]', text); return; }
  var t = document.createElement('div');
  t.className = 'toast' + (isError ? ' error' : '');
  t.textContent = text;
  el.appendChild(t);
  setTimeout(function(){ if (t.parentNode) t.parentNode.removeChild(t); }, 2500);
}

function setReconnectBanner(show) {
  var el = document.getElementById('collab-reconnect');
  if (el) el.classList.toggle('show', !!show);
}

function updateUI() {
  // دکمه اشتراک‌گذاری
  var shareBtn = document.getElementById('collab-share-btn');
  if (shareBtn) shareBtn.classList.toggle('active', Collab.enabled);

  // پنل: شروع/اتصال
  var startPanel = document.getElementById('collab-start');
  var connectedPanel = document.getElementById('collab-connected');
  if (startPanel) startPanel.style.display = Collab.enabled ? 'none' : '';
  if (connectedPanel) connectedPanel.style.display = Collab.enabled ? '' : 'none';

  // بنر تماشاگر
  var vb = document.getElementById('collab-viewer-banner');
  if (vb) vb.classList.toggle('show', Collab.enabled && Collab.role === 'viewer');

  // بج شناور
  var badge = document.getElementById('collab-badge');
  if (badge) {
    badge.classList.toggle('show', Collab.enabled);
    var txt = document.getElementById('collab-badge-text');
    if (txt) {
      var n = Array.from(Collab.members.values()).filter(function(m){ return m.online; }).length + 1;
      txt.textContent = 'متصل • ' + n + ' نفر';
    }
  }

  // نام
  var nameInput = document.getElementById('collab-name');
  if (nameInput && !nameInput.matches(':focus')) nameInput.value = Collab.clientName;

  // لیست اعضا
  renderMembers();
}

function renderMembers() {
  var list = document.getElementById('collab-members');
  if (!list) return;
  list.innerHTML = '';

  var all = Array.from(Collab.members.values());
  // خودم را هم اضافه کن
  all.push({
    clientId: Collab.clientId,
    name: Collab.clientName,
    isHost: Collab.isHost,
    role: Collab.role,
    online: true,
    _me: true
  });
  // حذف تکراری‌ها
  var seen = new Set();
  all = all.filter(function(m){ if (seen.has(m.clientId)) return false; seen.add(m.clientId); return true; });
  // مرتب‌سازی: میزبان اول
  all.sort(function(a,b){ return (b.isHost?1:0) - (a.isHost?1:0); });

  for (var i = 0; i < all.length; i++) {
    var m = all[i];
    var row = document.createElement('div');
    row.className = 'collab-member' + (m.isHost ? ' is-host' : '') + (m.online ? '' : ' offline');

    var av = document.createElement('div');
    av.className = 'collab-avatar';
    av.textContent = (m.name || '?').charAt(0);
    row.appendChild(av);

    var nm = document.createElement('div');
    nm.className = 'collab-member-name';
    nm.textContent = m.name + (m._me ? ' (شما)' : '');
    row.appendChild(nm);

    if (Collab.isHost && !m._me && !m.isHost) {
      var perm = document.createElement('label');
      perm.className = 'collab-perm';
      perm.title = 'اجازه ویرایش';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = (m.role !== 'viewer');
      (function(targetId){
        cb.onchange = function() {
          Collab.setRole(targetId, cb.checked ? 'editor' : 'viewer');
        };
      })(m.clientId);
      perm.appendChild(cb);
      perm.appendChild(document.createTextNode(' ویرایش'));
      row.appendChild(perm);
    } else {
      var badge2 = document.createElement('span');
      badge2.className = 'collab-perm-badge ' + (m.role === 'viewer' ? 'deny' : 'allow');
      badge2.textContent = m.role === 'viewer' ? 'تماشاگر' : 'ویرایشگر';
      row.appendChild(badge2);
    }

    var dot = document.createElement('span');
    dot.className = 'collab-online-dot' + (m.online ? ' on' : '');
    row.appendChild(dot);

    list.appendChild(row);
  }

  var countEl = document.getElementById('collab-member-count');
  if (countEl) {
    var n = Array.from(Collab.members.values()).filter(function(m){ return m.online; }).length + 1;
    countEl.textContent = toPersianNumber(n);
  }
}

function toPersianNumber(n) {
  return String(n).replace(/\d/g, function(d){ return '۰۱۲۳۴۵۶۷۸۹'[d]; });
}

// ────────── مسدودکردن ویرایش در حالت تماشاگر ──────────
function installViewerGuards() {
  // جلوگیری از رسم: در فاز capture
  var canvas = document.getElementById('canvas');
  if (canvas) {
    canvas.addEventListener('pointerdown', function(e) {
      if (!Collab.enabled) return;
      if (Collab.role === 'editor' || Collab.isHost) return;
      var st = window.__negar.state;
      // فقط pan/zoom مجاز است
      if (st.tool === 'hand' || st.space) return;
      e.stopPropagation();
      e.preventDefault();
      toast('شما در حالت تماشا هستید', false);
    }, true);

    canvas.addEventListener('pointermove', function(e) {
      if (!Collab.enabled) return;
      if (Collab.role === 'editor' || Collab.isHost) return;
      var st = window.__negar.state;
      if (st.tool === 'hand' || st.space) return;
      if (st.dragging) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
  }

  // جلوگیری از کلیدهای ویرایشی
  window.addEventListener('keydown', function(e) {
    if (!Collab.enabled) return;
    if (Collab.role === 'editor' || Collab.isHost) return;
    var blocked = e.key === 'Delete' || e.key === 'Backspace';
    if (e.ctrlKey || e.metaKey) {
      var k = e.key.toLowerCase();
      if (k === 'v' || k === 'z' || k === 'y') blocked = true;
    }
    if (blocked) {
      e.stopPropagation();
      e.preventDefault();
      toast('شما در حالت تماشا هستید', false);
    }
  }, true);
}

// ────────── بایند UI ──────────
function bindUI() {
  var shareBtn = document.getElementById('collab-share-btn');
  var panel = document.getElementById('collab-panel');
  var closeBtn = document.getElementById('collab-close');
  var createBtn = document.getElementById('collab-create');
  var joinBtn = document.getElementById('collab-join-btn');
  var joinInput = document.getElementById('collab-join-input');
  var leaveBtn = document.getElementById('collab-leave');
  var nameInput = document.getElementById('collab-name');

  if (shareBtn && panel) {
    shareBtn.addEventListener('click', function() {
      panel.classList.toggle('open');
      shareBtn.classList.toggle('active', panel.classList.contains('open') || Collab.enabled);
    });
  }
  if (closeBtn && panel) {
    closeBtn.addEventListener('click', function() { panel.classList.remove('open'); });
  }
  if (createBtn) createBtn.addEventListener('click', function() { Collab.createRoom(); });
  if (joinBtn && joinInput) {
    joinBtn.addEventListener('click', function() { Collab.joinRoom(joinInput.value); });
    joinInput.addEventListener('keydown', function(e){ if (e.key === 'Enter') Collab.joinRoom(joinInput.value); });
  }
  if (leaveBtn) leaveBtn.addEventListener('click', function() { Collab.leaveRoom(); });
  if (nameInput) {
    nameInput.addEventListener('change', function(){ Collab.setName(nameInput.value); });
  }

  // میان‌بر Ctrl+Shift+C
  window.addEventListener('keydown', function(e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (panel) panel.classList.toggle('open');
    }
  });
}

// ────────── راه‌اندازی ──────────
waitApp().then(function() {
  Collab.init();
  bindUI();
  installViewerGuards();
});

window.NegarCollab = Collab;
})();
