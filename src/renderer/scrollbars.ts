// The app's own scrollbars (styles.css): a box that scrolls shows its thumb clearly for a moment, then it only hints.
// The same as the studio's pages (studio/web/src/main.jsx), for the wizard and the start-up page.
const timers = new WeakMap<Element, number>();
document.addEventListener('scroll', e => {
  const el = e.target === document ? document.documentElement : e.target;
  if (!(el instanceof Element)) return;
  el.classList.add('is-scrolling');
  clearTimeout(timers.get(el));
  timers.set(el, window.setTimeout(() => el.classList.remove('is-scrolling'), 900));
}, { capture: true, passive: true });

export {};
