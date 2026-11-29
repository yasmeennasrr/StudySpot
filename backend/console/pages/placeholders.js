/**
 * Pages other members build in Sprints 3 and 4. Each owner replaces their entry with
 * a real file in pages/ (and adds a <script> tag in index.html), calling the Staff API
 * with ctx.api(...). Backend routes use @StaffOnly(...) from common/http/staff.guard.ts.
 */
(function () {
  const soon = (story, what) => (container, { h }) => {
    container.replaceChildren(
      h('h1', {}, what),
      h('div', { class: 'empty' }, `This page arrives with ${story}.`),
    );
  };
  // PB-35 "Venues and API keys" is now real: pages/venue-keys.js. No placeholders left;
  // add one here with window.StaffConsole.registerPage({ ..., render: soon(story, title) }).
  void soon;
})();
