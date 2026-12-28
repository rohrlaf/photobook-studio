/**
 * Self-contained MCP App (ui://photobook/spread-viewer): renders one spread
 * from the tool result's structuredContent (see buildSpreadViewData in core).
 *
 * Inline CSS/JS only — no external requests, so the host's default-deny CSP
 * (script-src/style-src 'unsafe-inline', img-src data:) covers everything.
 * Speaks the MCP Apps JSON-RPC-over-postMessage handshake (spec 2026-01-26):
 * ui/initialize → ui/notifications/initialized, then renders on
 * ui/notifications/tool-result and reports its height via size-changed.
 *
 * The inline script avoids template literals and ${} so this file can hold
 * the HTML in a plain template string.
 */
export const SPREAD_VIEWER_RESOURCE_URI = 'ui://photobook/spread-viewer';

export const SPREAD_VIEWER_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif;
    background: light-dark(#ffffff, #171717);
    color: light-dark(#1a1a1a, #fafafa);
  }
  #app { padding: 12px; }
  .label { font-size: 12px; opacity: 0.55; margin: 0 0 8px 2px; }
  .spread {
    display: flex; gap: 2px; padding: 2px;
    background: light-dark(#d4d4d4, #3a3a3a);
    border-radius: 4px;
    box-shadow: 0 1px 4px rgba(0,0,0,0.25);
  }
  .page {
    position: relative;
    background: #ffffff;
    container-type: inline-size;
    flex: 1 1 0;
    overflow: hidden;
  }
  .frame { position: absolute; overflow: hidden; }
  .frame img { width: 100%; height: 100%; display: block; }
  .frame.text {
    display: flex; align-items: center;
    padding: 2cqw; line-height: 1.4;
    color: #1a1a1a; white-space: pre-wrap;
  }
  .empty {
    position: absolute; inset: 0; display: flex;
    align-items: center; justify-content: center;
    color: #b0b0b0; font-size: 3cqw;
  }
  #error {
    display: none; padding: 12px; font-size: 13px;
    color: light-dark(#b3261e, #ffb4ab); white-space: pre-wrap;
  }
  #fallback {
    display: none; padding: 12px; font-size: 13px;
    white-space: pre-wrap; opacity: 0.8;
  }
</style>
</head>
<body>
<div id="app">
  <div class="label" id="label">Loading spread…</div>
  <div class="spread" id="spread"></div>
  <div id="error"></div>
  <div id="fallback"></div>
</div>
<script>
(function () {
  'use strict';
  var nextId = 1;
  var pending = {};

  function sendRequest(method, params) {
    var id = nextId++;
    window.parent.postMessage({ jsonrpc: '2.0', id: id, method: method, params: params }, '*');
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
    });
  }

  function sendNotification(method, params) {
    window.parent.postMessage({ jsonrpc: '2.0', method: method, params: params }, '*');
  }

  function showError(message) {
    var el = document.getElementById('error');
    el.style.display = 'block';
    el.textContent = message;
    document.getElementById('label').textContent = 'Spread unavailable';
    notifySize();
  }

  function notifySize() {
    var app = document.getElementById('app');
    sendNotification('ui/notifications/size-changed', {
      height: app.offsetHeight,
      width: document.documentElement.clientWidth || undefined,
    });
  }

  function applyHostContext(ctx) {
    if (ctx && ctx.theme) {
      document.documentElement.style.colorScheme = ctx.theme;
    }
  }

  function render(result) {
    var data = result && result.structuredContent;
    if (!data || !data.pages || !data.pages.length) {
      var text = '';
      if (result && result.content) {
        for (var i = 0; i < result.content.length; i++) {
          if (result.content[i].type === 'text') { text += result.content[i].text; }
        }
      }
      if (text) {
        var fb = document.getElementById('fallback');
        fb.style.display = 'block';
        fb.textContent = text;
        document.getElementById('label').textContent = 'Spread preview';
        notifySize();
      } else {
        showError('No spread data in tool result.');
      }
      return;
    }

    var pageW = data.pageWidth;
    var pageH = data.pageHeight;
    var spreadEl = document.getElementById('spread');
    spreadEl.innerHTML = '';

    data.pages.forEach(function (page) {
      var pageEl = document.createElement('div');
      pageEl.className = 'page';
      pageEl.style.aspectRatio = pageW + ' / ' + pageH;

      if (!page.frames.length) {
        var empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'Empty page';
        pageEl.appendChild(empty);
      }

      page.frames.forEach(function (f) {
        var frame = document.createElement('div');
        frame.className = 'frame' + (f.type === 'text' ? ' text' : '');
        frame.style.left = f.x + '%';
        frame.style.top = f.y + '%';
        frame.style.width = f.w + '%';
        frame.style.height = f.h + '%';
        if (f.rotation) {
          frame.style.transform = 'rotate(' + f.rotation + 'deg)';
        }
        if (f.type === 'image') {
          var img = document.createElement('img');
          img.src = f.src;
          img.style.objectFit = f.fit || 'cover';
          if (f.objectPosition) img.style.objectPosition = f.objectPosition;
          img.draggable = false;
          frame.appendChild(img);
        } else {
          frame.textContent = f.text || '';
          frame.style.fontFamily = "'" + (f.fontFamily || 'Inter') + "', sans-serif";
          // pt → % of page width → container query units
          frame.style.fontSize = ((f.fontSize || 12) / pageW) * 100 + 'cqw';
        }
        pageEl.appendChild(frame);
      });

      spreadEl.appendChild(pageEl);
    });

    var nums = data.pages.map(function (p) { return p.number; });
    document.getElementById('label').textContent =
      'Pages ' + nums.join('–') + ' · ' + data.pages.length + ' page' + (data.pages.length > 1 ? 's' : '');
    notifySize();
  }

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || msg.jsonrpc !== '2.0') return;
    if (msg.id !== undefined && pending[msg.id]) {
      var p = pending[msg.id];
      delete pending[msg.id];
      if (msg.error) p.reject(new Error(msg.error.message || 'Request failed'));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'ui/notifications/tool-result') {
      render(msg.params);
    } else if (msg.method === 'ui/notifications/host-context-changed') {
      applyHostContext(msg.params);
    }
  });

  sendRequest('ui/initialize', {
    protocolVersion: '2026-01-26',
    capabilities: {},
    appCapabilities: { availableDisplayModes: ['inline'] },
    clientInfo: { name: 'photobook-spread-viewer', version: '0.1.0' },
  }).then(function (result) {
    applyHostContext(result && result.hostContext);
    sendNotification('ui/notifications/initialized', {});
    notifySize();
  }).catch(function (err) {
    showError('Host handshake failed: ' + err.message);
  });

  window.addEventListener('resize', notifySize);
})();
</script>
</body>
</html>
`;
