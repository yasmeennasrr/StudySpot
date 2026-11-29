'use strict';
/*
 * PB-21 / UC-16: the venue code generator ("New code" page, SDS 6.4). Owner: M6.
 * Staff paste the venue API key once (kept in sessionStorage: this tab only), then press
 * "New code" for each receipt. The page calls the venue API with the key in the
 * X-Venue-Api-Key header and draws the returned link as a QR code to print. Tills can
 * call the same API directly: POST /api/v1/venue/receipt-codes.
 * Built with textContent and a canvas only, never innerHTML.
 */
(function () {
  var API = '/api/v1/venue/receipt-codes';
  var STORE = 'studyspot.venueKey';
  var $ = function (id) { return document.getElementById(id); };
  var key = load();

  function load() {
    try { return sessionStorage.getItem(STORE) || ''; } catch (e) { return ''; }
  }
  function save(value) {
    key = value;
    try {
      if (value) sessionStorage.setItem(STORE, value);
      else sessionStorage.removeItem(STORE);
    } catch (e) { /* private mode: the key lives in memory only */ }
  }

  function showSetup(message) {
    $('setup').hidden = false;
    $('generator').hidden = true;
    $('ticket').hidden = true;
    $('api-key').value = '';
    if (message) {
      var p = $('setup').querySelector('.error') || document.createElement('p');
      p.className = 'error';
      p.setAttribute('role', 'alert');
      p.textContent = message;
      $('key-form').prepend(p);
    }
    $('api-key').focus();
  }

  function showGenerator() {
    var old = $('setup').querySelector('.error');
    if (old) old.remove();
    $('setup').hidden = true;
    $('generator').hidden = false;
    $('key-hint').textContent = key.slice(0, 12) + '…';
    $('error').hidden = true;
    $('new-code').focus();
  }

  function drawQr(text) {
    var qr = qrcode(0, 'M'); // version chosen to fit; medium error correction survives smudged paper
    qr.addData(text);
    qr.make();
    var canvas = $('qr');
    var count = qr.getModuleCount();
    var quiet = 4; // the quiet zone the QR standard asks for
    var cell = Math.max(2, Math.floor(canvas.width / (count + quiet * 2)));
    var size = cell * (count + quiet * 2);
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < count; r++) {
      for (var c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
      }
    }
  }

  function showCode(code) {
    drawQr(code.link);
    var a = $('link');
    a.href = code.link;
    a.textContent = code.link;
    $('valid-until').textContent = new Date(code.expiresAt).toLocaleString([], {
      weekday: 'short', hour: '2-digit', minute: '2-digit',
    });
    $('ticket').hidden = false;
    $('copy').textContent = 'Copy link';
    var li = document.createElement('li');
    li.textContent = new Date(code.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) +
      ' · ' + code.token.slice(0, 6) + '…';
    $('history').prepend(li);
    $('history-card').hidden = false;
  }

  function error(text) {
    $('error').textContent = text;
    $('error').hidden = false;
  }

  function newCode() {
    var button = $('new-code');
    button.disabled = true;
    button.textContent = 'Creating…';
    $('error').hidden = true;
    fetch(API, { method: 'POST', headers: { Accept: 'application/json', 'X-Venue-Api-Key': key } })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) { return { res: res, body: body }; });
      })
      .then(function (r) {
        if (r.res.ok) return showCode(r.body);
        if (r.res.status === 401 || r.res.status === 403) {
          save('');
          return showSetup(r.body.message || 'This key does not work. Ask your administrator for a new one.');
        }
        error(r.body.message || 'Could not create a code. Please try again.');
      })
      .catch(function () { error('No connection to StudySpot. Check the internet and try again.'); })
      .then(function () {
        button.disabled = false;
        button.textContent = 'New code';
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('key-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var value = $('api-key').value.trim();
      if (!/^ssv_[A-Za-z0-9_-]{43}$/.test(value)) {
        showSetup('That does not look like a StudySpot venue key. It starts with ssv_ and has 47 characters.');
        return;
      }
      save(value);
      showGenerator();
    });
    $('forget').addEventListener('click', function () { save(''); showSetup(); });
    $('new-code').addEventListener('click', newCode);
    $('print').addEventListener('click', function () { window.print(); });
    $('copy').addEventListener('click', function () {
      var text = $('link').href;
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
        .then(function () { $('copy').textContent = 'Copied'; },
              function () { $('copy').textContent = 'Select the link to copy it'; });
    });
    if (key) showGenerator(); else showSetup();
  });
})();
