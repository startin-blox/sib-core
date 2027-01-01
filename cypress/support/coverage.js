// Support file of the coverage run (scripts/coverage.mjs): it keeps the
// support of the normal run, and sends what the specs execute to the collector
// of the script, which writes it in coverage/work/.nyc_output.
//
// Nothing here queues a Cypress command: the coverage must not change how the
// specs run, nor make a hook fail.
import './commands.js';

import '@rckeller/cypress-unfetch';

// Plugin to use tab key for testing
import 'cypress-plugin-tab';
// Plugin to test editorMixin (tinyMce in iframe)
import 'cypress-iframe';

Cypress.on('uncaught:exception', () => {
  // returning false here prevents Cypress from
  // failing the test
  return false;
});

const collector = Cypress.env('coverageUrl');
if (collector) {
  // The sources of the unit specs run in the window of the spec, those of the
  // pages in the windows they are loaded in.
  const windows = new Set();
  Cypress.on('window:before:load', win => windows.add(win));

  // A window keeps its coverage under an id of its own: the file of that id is
  // replaced by the last state of the window, whose counters only grow.
  const ids = new WeakMap();
  const send = win => {
    const coverage = win?.__coverage__;
    if (!coverage) return;
    let id = ids.get(win);
    if (!id) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      ids.set(win, id);
    }
    fetch(collector, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ id, data: JSON.stringify(coverage) }),
    }).catch(() => {});
  };
  const sendAll = () => {
    send(window);
    for (const win of windows) send(win);
  };

  Cypress.on('test:after:run', sendAll);
  // The last state of a window can be lost when its spec ends: send it often.
  setInterval(sendAll, 500);
}
