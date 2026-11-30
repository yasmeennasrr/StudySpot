/**
 * Support page (SUP). Administrators only.
 * Requests from students who cannot use the app (a suspended account, a sign-in problem):
 * read the conversation, check who is asking, reply by e-mail, close or reopen, and
 * reactivate a suspended account. Everything a student wrote is rendered as text, never as
 * HTML.
 */
(function () {
  const TOPICS = [
    ['account_suspended', 'Account suspended', 'My account was suspended'],
    ['sign_in', "Can't sign in", "I can't sign in"],
    ['other', 'Other', 'Something else'],
  ];
  const topicName = (t, long) => {
    const row = TOPICS.find(([v]) => v === t);
    return row ? row[long ? 2 : 1] : t;
  };
  const STATUS = { open: 'Open', answered: 'Answered', closed: 'Closed' };
  const ROLE = { user: 'Student', moderator: 'Moderator', admin: 'Administrator' };
  const MAX_REPLY = 4000;

  async function render(container, { api, h, formatDateTime }) {
    const notice = h('div', { class: 'notice', role: 'status', hidden: true });
    const error = h('div', { class: 'error', role: 'alert', hidden: true });
    const body = h('div');

    const say = (text) => {
      notice.textContent = text;
      notice.hidden = false;
    };
    const fail = (err) => {
      error.textContent = err && err.message ? err.message : 'Something went wrong. Try again.';
      error.hidden = false;
    };
    const clear = () => {
      error.hidden = true;
      notice.hidden = true;
    };
    const chip = (status) => h('span', { class: 'role' }, STATUS[status] || status);

    // ------------------------------------------------------------- the list
    const search = h('input', { id: 'sup-q', type: 'search', placeholder: 'Reference or e-mail', maxlength: 100 });
    const statusFilter = h('select', { id: 'sup-status' },
      h('option', { value: 'unresolved' }, 'Open and answered'),
      h('option', { value: 'open' }, 'Open'),
      h('option', { value: 'answered' }, 'Answered'),
      h('option', { value: 'closed' }, 'Closed'),
      h('option', { value: 'all' }, 'All'));
    const topicFilter = h('select', { id: 'sup-topic' },
      h('option', { value: '' }, 'Every topic'),
      TOPICS.map(([v, label]) => h('option', { value: v }, label)));
    const listBox = h('div', { 'aria-live': 'polite' });
    let timer = null;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(loadList, 300);
    });
    statusFilter.addEventListener('change', loadList);
    topicFilter.addEventListener('change', loadList);

    const listView = h('div', {},
      h('div', { class: 'toolbar' },
        h('div', { class: 'field' }, h('label', { for: 'sup-q' }, 'Search'), search),
        h('div', { class: 'field' }, h('label', { for: 'sup-status' }, 'Status'), statusFilter),
        h('div', { class: 'field' }, h('label', { for: 'sup-topic' }, 'Topic'), topicFilter)),
      listBox);

    // Only the newest view and the newest list request may draw.
    let viewSeq = 0;
    let listSeq = 0;

    async function loadList() {
      const view = viewSeq;
      const mine = ++listSeq;
      const stale = () => view !== viewSeq || mine !== listSeq;
      error.hidden = true;
      const params = new URLSearchParams({ status: statusFilter.value, limit: '200' });
      if (topicFilter.value) params.set('topic', topicFilter.value);
      if (search.value.trim()) params.set('q', search.value.trim());
      try {
        const rows = await api('GET', `/staff/support/tickets?${params}`);
        if (stale()) return;
        listBox.replaceChildren(
          rows.length
            ? h('table', {},
                h('thead', {}, h('tr', {},
                  h('th', {}, 'Reference'), h('th', {}, 'Topic'), h('th', {}, 'Account e-mail'),
                  h('th', {}, 'Status'), h('th', {}, 'Last message'), h('th', {}, ''))),
                h('tbody', {}, rows.map((t) => h('tr', { class: 'clickable' },
                  h('td', {}, h('a', {
                    href: '#/support',
                    onclick: (e) => { e.preventDefault(); showDetail(t.id); },
                  }, t.reference)),
                  h('td', {}, topicName(t.topic)),
                  h('td', {}, t.accountEmail,
                    t.replyEmail && t.replyEmail !== t.accountEmail
                      ? h('div', { class: 'hint' }, `Replies go to ${t.replyEmail}`) : null),
                  h('td', {}, chip(t.status)),
                  h('td', { class: 'small' }, formatDateTime(t.lastMessageAt),
                    t.lastAuthor === 'requester' && t.status !== 'closed'
                      ? h('div', { class: 'hint' }, 'awaiting you') : null),
                  h('td', {}, t.emailFailed
                    ? h('span', { title: 'The last e-mail could not be sent', 'aria-label': 'The last e-mail could not be sent' }, '⚠')
                    : null),
                ))))
            : h('div', { class: 'empty' }, 'No requests match.'),
          ...(rows.length === 200 ? [h('p', { class: 'hint' }, 'Showing the newest 200. Search to narrow the list.')] : []),
        );
      } catch (err) {
        if (!stale()) fail(err);
      }
    }

    // ----------------------------------------------------------- the detail
    function showList() {
      viewSeq++;
      clear();
      body.replaceChildren(listView);
      loadList();
    }

    async function showDetail(id) {
      const view = ++viewSeq;
      clear();
      try {
        const detail = await api('GET', `/staff/support/tickets/${id}`);
        if (view === viewSeq) draw(detail);
      } catch (err) {
        if (view === viewSeq) fail(err);
      }
    }

    function accountPanel(t, reactivate) {
      const a = t.account;
      const children = [h('h2', {}, 'Account')];
      if (a) {
        children.push(
          h('p', {}, h('strong', {}, a.displayName), ` · ${a.email} · ${ROLE[a.role] || a.role} · `,
            a.suspended ? h('span', { class: 'role' }, 'Suspended') : 'Active'),
          h('p', { class: 'small' }, h('a', { href: '#/accounts' }, 'Open the Accounts page')));
        if (t.replyEmail && t.replyEmail !== a.email) {
          children.push(h('p', { class: 'hint' }, `Account e-mail: ${a.email}. Reply e-mail: ${t.replyEmail}.`));
        }
      } else {
        children.push(h('p', {}, 'No StudySpot account uses this e-mail.'));
      }
      children.push(h('p', { class: 'hint' }, t.sentSignedIn
        ? 'Sent while signed in to this account.'
        : 'The requester has not proven they own this account. Check before reactivating.'));
      if (a && a.suspended) children.push(reactivate);
      return h('div', { class: 'card', id: 'sup-account' }, children);
    }

    function draw(t) {
      const all = [];
      const mk = (cls, label, run) => {
        const btn = h('button', { class: `btn ${cls}`.trim(), type: 'button' }, label);
        btn.addEventListener('click', () => act(run));
        all.push(btn);
        return btn;
      };
      // One request at a time: every button is off while one is running.
      async function act(run) {
        const view = viewSeq;
        clear();
        all.forEach((b) => { b.disabled = true; });
        try {
          const result = await run();
          if (view !== viewSeq) return;
          if (!result) {
            all.forEach((b) => { b.disabled = false; });
            return;
          }
          draw(result.detail);
          if (result.say) say(result.say);
        } catch (err) {
          if (view !== viewSeq) return;
          fail(err);
          all.forEach((b) => { b.disabled = false; });
        }
      }
      const post = (path, payload) => api('POST', `/staff/support/tickets/${t.id}/${path}`, payload);

      const reply = h('textarea', { id: 'sup-reply', rows: 6, maxlength: MAX_REPLY, 'aria-describedby': 'sup-count' });
      const count = h('div', { class: 'hint', id: 'sup-count' }, `0 / ${MAX_REPLY}`);
      reply.addEventListener('input', () => { count.textContent = `${reply.value.length} / ${MAX_REPLY}`; });
      const sendReply = (close) => async () => {
        const text = reply.value.trim();
        if (!text) throw new Error('Write a reply first.');
        const detail = await post('replies', { message: text, close });
        return {
          detail,
          say: detail.lastEmailError
            ? (close ? 'Reply saved and request closed, but the e-mail could not be sent.' : 'Reply saved, but the e-mail could not be sent.')
            : (close ? 'Reply sent and request closed.' : 'Reply sent.'),
        };
      };

      const send = mk('', 'Send reply', sendReply(false));
      const sendClose = mk('secondary', 'Send and close', sendReply(true));
      const toggle = t.status === 'closed'
        ? mk('secondary', 'Reopen', async () => ({ detail: await post('reopen'), say: 'Request reopened.' }))
        : mk('secondary', 'Close', async () => {
          if (!window.confirm(`Close ${t.reference}? A reply or a reopen restores it.`)) return null;
          return { detail: await post('close'), say: 'Request closed.' };
        });
      const resend = t.lastEmailError
        ? mk('secondary', 'Resend e-mail', async () => {
          const detail = await post('resend-email');
          return { detail, say: detail.lastEmailError ? 'The e-mail still could not be sent.' : 'E-mail sent.' };
        })
        : null;
      const reactivate = t.account && t.account.suspended
        ? mk('danger', 'Reactivate account', async () => {
          if (!window.confirm(`Reactivate ${t.account.email}? They can sign in again.`)) return null;
          await api('POST', `/staff/accounts/${t.account.id}/reactivate`);
          return { detail: await api('GET', `/staff/support/tickets/${t.id}`), say: `${t.account.email} is active again.` };
        })
        : null;
      const back = h('button', { class: 'btn secondary', type: 'button' }, 'Back to list');
      back.addEventListener('click', showList);
      all.push(back);

      body.replaceChildren(
        h('h2', {}, `${t.reference} · ${topicName(t.topic, true)}`),
        h('p', { class: 'muted' }, chip(t.status), ` Opened ${formatDateTime(t.createdAt)}`,
          t.replyEmail && t.replyEmail !== t.accountEmail ? ` · Replies go to ${t.replyEmail}` : ''),
        accountPanel(t, reactivate),
        t.lastEmailError
          ? h('div', { class: 'error', role: 'alert' }, `The last e-mail could not be sent: ${t.lastEmailError}`)
          : null,
        h('div', { class: 'thread' }, t.messages.map((m) => h('div', { class: 'card message' },
          h('div', { class: 'hint' },
            h('strong', {}, m.author === 'staff' ? (m.staffName || 'Staff') : 'Student'),
            ` · ${formatDateTime(m.createdAt)}`),
          h('div', { class: 'pre' }, m.body)))),
        h('div', { class: 'card' },
          h('div', { class: 'field' }, h('label', { for: 'sup-reply' }, 'Your reply'), reply, count),
          h('div', { class: 'row' }, send, sendClose, toggle, resend, back)),
      );
    }

    container.replaceChildren(
      h('h1', {}, 'Support requests'),
      h('p', { class: 'muted' }, 'Requests from students who cannot use the app. Replies go to the student by e-mail.'),
      notice,
      error,
      body,
    );
    showList();
  }

  window.StaffConsole.registerPage({ id: 'support', title: 'Support', story: 'SUP', roles: ['admin'], render });
})();
