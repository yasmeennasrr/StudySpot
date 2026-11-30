'use strict';
/*
 * The private page behind the support e-mail link. The token is read from the #fragment, which
 * the browser never sends to any server or log. All text goes in with textContent.
 */
(function () {
  var API = '/api/v1/support/by-token/';
  var MAX = 2000;
  var INVALID = "This link isn't valid. Send a new request from the StudySpot app.";
  var TOPICS = {
    account_suspended: 'My account was suspended',
    sign_in: "I can't sign in",
    other: 'Something else',
  };
  var STATUS = { open: 'Open', answered: 'Answered', closed: 'Closed' };
  var token = new URLSearchParams(location.hash.replace(/^#/, '')).get('t') || '';
  var sending = false;
  var $ = function (id) { return document.getElementById(id); };

  function show(id) {
    ['loading', 'error', 'ticket'].forEach(function (s) { $(s).hidden = s !== id; });
  }
  function fail(text, invalid) {
    $('error-title').textContent = invalid ? 'Link not valid' : 'Something went wrong';
    $('error-text').textContent = text;
    show('error');
  }
  function validThread(b) { return !!b && typeof b === 'object' && Array.isArray(b.messages); }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return typeof iso === 'string' ? iso : '';
    return d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }
  function setError(text) {
    $('action-error').textContent = text || '';
    $('action-error').hidden = !text;
  }
  function setNotice(text) {
    $('notice').textContent = text || '';
  }

  function request(method, path, payload) {
    var init = { method: method, headers: { Accept: 'application/json' } };
    if (payload) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(payload);
    }
    return fetch(API + encodeURIComponent(token) + path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    });
  }

  function errorText(r, fallback) {
    if (r.status === 404) return INVALID;
    return (r.body && r.body.message) || fallback;
  }

  function updateControls() {
    var text = $('message').value;
    $('counter').textContent = text.length + '/' + MAX;
    $('send').disabled = sending || text.trim().length === 0;
  }

  function render(t) {
    $('reference').textContent = t.reference;
    $('topic').textContent = TOPICS[t.topic] || t.topic;
    var chip = $('status-chip');
    chip.className = 'chip ' + t.status;
    chip.textContent = STATUS[t.status] || t.status;
    var list = $('thread');
    list.textContent = '';
    t.messages.forEach(function (m) {
      var li = document.createElement('li');
      li.className = 'msg ' + (m.author === 'staff' ? 'staff' : 'requester');
      var meta = document.createElement('p');
      meta.className = 'msg-meta';
      var who = document.createElement('strong');
      who.textContent = m.author === 'staff' ? 'StudySpot support' : 'You';
      var at = document.createElement('time');
      at.setAttribute('datetime', m.createdAt);
      at.textContent = when(m.createdAt);
      meta.appendChild(who);
      meta.appendChild(document.createTextNode(' · '));
      meta.appendChild(at);
      var body = document.createElement('p');
      body.className = 'msg-body';
      body.textContent = m.body;
      li.appendChild(meta);
      li.appendChild(body);
      list.appendChild(li);
    });
    show('ticket');
  }

  function send(ev) {
    ev.preventDefault();
    var text = $('message').value.trim();
    if (sending || !text) return;
    sending = true;
    setError('');
    setNotice('');
    updateControls();
    request('POST', '/messages', { message: text }).then(function (r) {
      sending = false;
      if (r.ok && validThread(r.body)) {
        render(r.body);
        $('message').value = '';
        setNotice('Your reply was sent.');
        $('message').focus();
      } else if (r.ok) {
        setError('Something went wrong. Reload the page and check your request.');
      } else if (r.status === 404) {
        fail(INVALID, true);
      } else {
        setError(errorText(r, 'Could not send your reply. Try again.'));
      }
      updateControls();
    }).catch(function () {
      sending = false;
      setError('No connection. Check your internet and try again.');
      updateControls();
    });
  }

  // A different link opened in the same tab: start again with the new token.
  window.addEventListener('hashchange', function () { location.reload(); });
  $('reply').addEventListener('submit', send);
  $('message').addEventListener('input', updateControls);
  updateControls();

  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) {
    fail(INVALID, true);
    return;
  }
  request('GET', '').then(function (r) {
    if (r.ok && validThread(r.body)) render(r.body);
    else if (r.ok) fail('We could not read your request. Try opening the link again.', false);
    else fail(errorText(r, 'Try opening the link again.'), r.status === 404);
  }).catch(function () { fail('No connection. Check your internet and open the link again.'); });
})();
