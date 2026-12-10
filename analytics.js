// Anonymous, cookie-free stats for real people only: one page view per load and one event per
// link click, sent to /api/event. Nothing is stored in the browser. See server/analytics.go.
//
// To keep bots out, nothing is sent from automated browsers (navigator.webdriver, headless UAs),
// and a page view only counts once someone is evidently there: the tab is visible and they
// interact with the page or stay for 2 seconds. Prerendered pages, background tabs and
// fetch-and-leave scrapers never qualify.
(() => {
  if (navigator.webdriver || /headless/i.test(navigator.userAgent)) return;

  const DWELL_MS = 2000;
  let viewSent = false;
  let dwellTimer = 0;

  function send(event) {
    try {
      fetch('/api/event', {
        method: 'POST',
        keepalive: true, // lets clicks that navigate away still arrive
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: location.pathname, human: true, ...event }),
      }).catch(() => {});
    } catch {}
  }

  function sendView() {
    if (viewSent || document.visibilityState !== 'visible') return;
    viewSent = true;
    clearTimeout(dwellTimer);
    for (const type of INTERACTIONS) removeEventListener(type, sendView, true);
    document.removeEventListener('visibilitychange', onVisibility);
    send({ kind: 'view', ref: document.referrer });
  }

  // Count the view after 2 visible seconds; hidden time doesn't count toward it.
  function onVisibility() {
    clearTimeout(dwellTimer);
    if (document.visibilityState === 'visible') dwellTimer = setTimeout(sendView, DWELL_MS);
  }

  const INTERACTIONS = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'];
  for (const type of INTERACTIONS) addEventListener(type, sendView, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  onVisibility();

  // A short, readable name for where a link goes.
  function describe(el) {
    if (el.dataset.copy !== undefined) {
      return el.dataset.copy.includes('@') ? 'copy:email' : 'copy:' + el.dataset.copy.slice(0, 60);
    }
    let url;
    try { url = new URL(el.getAttribute('href'), location.href); } catch { return null; }
    if (url.protocol === 'mailto:') return 'email';
    if (url.protocol === 'tel:') return 'phone';
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.origin === location.origin) {
      // In-page anchors ("#projects") keep their hash; other pages are just their path.
      return url.pathname === location.pathname && url.hash ? url.pathname + url.hash : url.pathname;
    }
    const path = url.pathname.replace(/\/+$/, '');
    return url.hostname.replace(/^www\./, '') + path;
  }

  function onClick(e) {
    const el = e.target.closest('a[href], [data-copy]');
    if (!el) return;
    const target = describe(el);
    if (!target) return;
    sendView(); // a click is an interaction; make sure the view goes first
    if (viewSent) send({ kind: 'click', target });
  }

  document.addEventListener('click', onClick, true);
  // Middle-click opens in a new tab without firing "click".
  document.addEventListener('auxclick', (e) => { if (e.button === 1) onClick(e); }, true);
})();
