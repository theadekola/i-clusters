import { useEffect } from 'react';

// Animate only newly opened surfaces, never polling updates or resource rows.
// Uses the browser's Web Animations API; no inline styles remain afterwards.
export default function InterfaceMotion() {
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)'),
      running = new Map<Element, Animation>();
    const selector = '.modal,.language-options,.profile-dropdown,.header-notification-panel';
    const reveal = (element: Element) => {
      if (
        preference.matches ||
        document.documentElement.dataset.animations === 'off' ||
        document.documentElement.dataset.transitions === 'off' ||
        running.has(element) ||
        typeof (element as HTMLElement).animate !== 'function'
      )
        return;
      const control = (element as HTMLElement).animate(
        [
          { opacity: 0, transform: 'translateY(6px) scale(.985)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)' },
      );
      running.set(element, control);
      control.finished.then(
        () => {
          if (running.get(element) === control) running.delete(element);
        },
        () => {},
      );
    };
    const stop = () => {
      for (const [element, control] of running) {
        control.cancel();
        (element as HTMLElement).style.opacity = '';
        (element as HTMLElement).style.transform = '';
      }
      running.clear();
    };
    const changed = () => {
      if (
        preference.matches ||
        document.documentElement.dataset.animations === 'off' ||
        document.documentElement.dataset.transitions === 'off'
      )
        stop();
    };
    const appearanceObserver = new MutationObserver(changed);
    appearanceObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-animations', 'data-transitions'],
    });
    const observer = new MutationObserver(records => {
      for (const [element, control] of running)
        if (!element.isConnected) {
          control.cancel();
          running.delete(element);
        }
      for (const record of records)
        for (const node of record.addedNodes)
          if (node instanceof Element) {
            if (node.matches(selector)) reveal(node);
            node.querySelectorAll(selector).forEach(reveal);
          }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    preference.addEventListener('change', changed);
    return () => {
      observer.disconnect();
      appearanceObserver.disconnect();
      preference.removeEventListener('change', changed);
      stop();
    };
  }, []);
  return null;
}
