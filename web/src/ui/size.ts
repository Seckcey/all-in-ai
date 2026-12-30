import { signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/** Phones, upright or on their side. styles.css uses the same condition. */
export const PHONE = '(max-width: 760px), (max-height: 520px) and (orientation: landscape)';

const phone = matchMedia(PHONE);
export const narrow = signal(phone.matches);
phone.addEventListener('change', () => { narrow.value = phone.matches; });

/** How wide an element is, kept up to date. */
export function useWidth(ref: RefObject<HTMLElement | null>, first: number): number {
  const [width, setWidth] = useState(first);
  useEffect(() => {
    const size = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    size.observe(ref.current!);
    return () => size.disconnect();
  }, []);
  return width;
}
