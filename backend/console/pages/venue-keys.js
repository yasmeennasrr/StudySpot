/**
 * Venues and API keys page (PB-35, FR-043, UC-18). Owner: M6. Administrators only.
 * Issuing a key registers a venue for receipt codes (PB-21). The key is shown once,
 * here, and never again: the backend keeps only its hash. Issuing a new key revokes
 * the old one; revoking stops the venue's tills at once. Names come from the database:
 * always rendered as text, never as HTML.
 */
(function () {
  async function render(container, { api, h, formatDateTime }) {
    const notice = h('div', { class: 'notice', role: 'status', hidden: true });
    const error = h('div', { class: 'error', role: 'alert', hidden: true });
    const secretBox = h('div', { 'aria-live': 'polite' });
    const qrBox = h('div', { 'aria-live': 'polite' });
    const listBox = h('div', { 'aria-live': 'polite' });

    const say = (text) => {
      notice.textContent = text;
      notice.hidden = false;
    };
    const fail = (err) => {
      error.textContent = err.message;
      error.hidden = false;
    };

    /** The one time the key is visible. Cleared when the page reloads or another key is issued. */
    function showSecret(issued) {
      const field = h('input', {
        id: 'venue-key-secret',
        readonly: true,
        value: issued.apiKey,
        spellcheck: 'false',
        autocomplete: 'off',
        style: 'font-family: ui-monospace, monospace; width: 100%;',
      });
      const copy = h('button', { class: 'btn secondary', type: 'button' }, 'Copy key');
      copy.addEventListener('click', async () => {
        field.select();
        try {
          await navigator.clipboard.writeText(issued.apiKey);
          copy.textContent = 'Copied';
        } catch {
          copy.textContent = 'Select and copy it by hand';
        }
      });
      const hide = h('button', { class: 'btn', type: 'button' }, 'I have saved it');
      hide.addEventListener('click', () => secretBox.replaceChildren());
      secretBox.replaceChildren(
        h('div', { class: 'card' },
          h('h2', {}, `API key for ${issued.venueName}`),
          h('p', {}, 'Copy this key now. It is shown only once; StudySpot keeps only a fingerprint of it.'),
          h('div', { class: 'field' }, h('label', { for: 'venue-key-secret' }, 'Venue API key'), field),
          h('p', { class: 'hint' },
            'Give it to the venue manager in person. They paste it into the code generator page at ',
            h('code', {}, `${location.origin}/venue/`),
            ', or their till sends it in the X-Venue-Api-Key header.'),
          issued.replacedKeys > 0
            ? h('p', { class: 'hint' }, 'The venue’s previous key no longer works.')
            : null,
          h('div', { class: 'row' }, copy, hide),
        ),
      );
      field.focus();
      field.select();
    }

    /** Draws [text] as a QR code (vendor/qrcode.js, the same encoder as /venue/). */
    function qrCanvas(text) {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const count = qr.getModuleCount();
      const quiet = 4; // the quiet zone the QR standard asks for
      const cell = Math.max(3, Math.floor(260 / (count + quiet * 2)));
      const size = cell * (count + quiet * 2);
      const canvas = h('canvas', { width: size, height: size, 'aria-label': 'Receipt QR code', role: 'img' });
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#000000';
      for (let row = 0; row < count; row++) {
        for (let col = 0; col < count; col++) {
          if (qr.isDark(row, col)) ctx.fillRect((col + quiet) * cell, (row + quiet) * cell, cell, cell);
        }
      }
      return canvas;
    }

    /** M1: a one-time receipt code made here, without the venue key (demo, test, or a counter with no till). */
    function showCode(venue, code) {
      const link = h('input', {
        id: 'receipt-link',
        readonly: true,
        value: code.link,
        spellcheck: 'false',
        style: 'font-family: ui-monospace, monospace; width: 100%;',
      });
      const copy = h('button', { class: 'btn secondary', type: 'button' }, 'Copy link');
      copy.addEventListener('click', async () => {
        link.select();
        try {
          await navigator.clipboard.writeText(code.link);
          copy.textContent = 'Copied';
        } catch {
          copy.textContent = 'Select and copy it by hand';
        }
      });
      const another = h('button', { class: 'btn', type: 'button' }, 'Another code');
      another.addEventListener('click', () => createCode(venue, another));
      const close = h('button', { class: 'btn secondary', type: 'button' }, 'Close');
      close.addEventListener('click', () => qrBox.replaceChildren());
      qrBox.replaceChildren(
        h('div', { class: 'card' },
          h('h2', {}, `Receipt QR for ${venue.venueName}`),
          h('p', {}, 'Scan it with a phone that has StudySpot, or paste the link in the app under ',
            h('strong', {}, 'Rewards → Have a receipt code?'), '. It works once: the first student to open it ',
            'has 10 minutes to answer. Unscanned, it expires ', formatDateTime(code.expiresAt), '.'),
          window.qrcode ? qrCanvas(code.link) : h('p', { class: 'hint' }, 'The QR drawing script did not load; use the link.'),
          h('div', { class: 'field' }, h('label', { for: 'receipt-link' }, 'Receipt link'), link),
          h('div', { class: 'row' }, copy, another, close),
        ),
      );
      qrBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function createCode(venue, button) {
      button.disabled = true;
      error.hidden = true;
      notice.hidden = true;
      try {
        const code = await api('POST', `/staff/venues/${venue.venueId}/receipt-codes`);
        showCode(venue, code);
        await load();
      } catch (err) {
        fail(err);
      } finally {
        button.disabled = false;
      }
    }

    function actions(venue) {
      const buttons = [];
      if (venue.venueActive) {
        const qr = h('button', { class: 'btn', type: 'button' }, 'Create receipt QR');
        qr.addEventListener('click', () => createCode(venue, qr));
        buttons.push(qr);
        const issue = h('button', { class: `btn ${venue.activeKey ? 'secondary' : ''}`, type: 'button' },
          venue.activeKey ? 'Issue new key' : 'Register and issue key');
        issue.addEventListener('click', async () => {
          if (venue.activeKey && !window.confirm(
            `Issue a new key for ${venue.venueName}? The current key (${venue.activeKey.keyPrefix}…) stops working at once.`,
          )) return;
          issue.disabled = true;
          error.hidden = true;
          notice.hidden = true;
          try {
            const issued = await api('POST', `/staff/venues/${venue.venueId}/api-key`);
            showSecret(issued);
            await load();
          } catch (err) {
            fail(err);
            issue.disabled = false;
          }
        });
        buttons.push(issue);
      }
      if (venue.activeKey) {
        const revoke = h('button', { class: 'btn danger', type: 'button' }, 'Revoke');
        revoke.addEventListener('click', async () => {
          if (!window.confirm(
            `Revoke the key of ${venue.venueName}? Its tills can no longer create receipt codes. Codes already printed still work.`,
          )) return;
          revoke.disabled = true;
          error.hidden = true;
          try {
            await api('POST', `/staff/venues/${venue.venueId}/api-key/revoke`);
            secretBox.replaceChildren();
            say(`The key of ${venue.venueName} is revoked.`);
            await load();
          } catch (err) {
            fail(err);
            revoke.disabled = false;
          }
        });
        buttons.push(revoke);
      }
      if (!buttons.length) return h('span', { class: 'hint' }, 'Closed venue');
      return h('div', { class: 'row' }, buttons);
    }

    async function load() {
      try {
        const rows = await api('GET', '/staff/venues');
        listBox.replaceChildren(
          rows.length
            ? h('table', {},
                h('thead', {}, h('tr', {},
                  h('th', {}, 'Venue'), h('th', {}, 'Receipt codes'), h('th', {}, 'Active key'),
                  h('th', {}, 'Codes, last 24 h'), h('th', {}, ''))),
                h('tbody', {}, rows.map((v) => h('tr', {},
                  h('td', {}, v.venueName, v.venueActive ? null : h('div', { class: 'hint' }, 'Closed in StudySpot')),
                  h('td', {}, v.activeKey ? 'Registered' : h('span', { class: 'hint' }, 'Not registered')),
                  h('td', { class: 'small' },
                    v.activeKey
                      ? [h('code', {}, `${v.activeKey.keyPrefix}…`), h('div', { class: 'hint' }, `Issued ${formatDateTime(v.activeKey.createdAt)}`)]
                      : '—',
                    v.revokedKeys ? h('div', { class: 'hint' }, `${v.revokedKeys} revoked`) : null),
                  h('td', {}, String(v.codesLast24h)),
                  h('td', {}, actions(v)),
                ))),
              )
            : h('div', { class: 'empty' }, 'No venues yet.'),
        );
      } catch (err) {
        fail(err);
      }
    }

    container.replaceChildren(
      h('h1', {}, 'Venues and API keys'),
      h('p', { class: 'muted' },
        'Only registered venues can create one-time receipt codes. A venue has one key at a time; ',
        'each key creates at most 10 codes a minute. Every change is in the security log. ',
        'Create receipt QR makes a code here, without a key, for a demo or a counter with no till.'),
      notice,
      error,
      secretBox,
      qrBox,
      listBox,
    );
    await load();
  }

  window.StaffConsole.registerPage({ id: 'venues', title: 'Venues and API keys', story: 'PB-35', roles: ['admin'], render });
})();
