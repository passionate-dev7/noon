import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Fits a drawing that is 1440 wide, with its ground at y 800, to the element it fills: never larger than
 * drawn, always standing on the bottom edge, so nothing in it is cropped or drifts off the page's margin.
 */
export function useBox() {
  const ref = useRef<SVGSVGElement>(null);
  const [[width, height], setSize] = useState([innerWidth, 720]);
  useLayoutEffect(() => {
    const read = () => setSize([ref.current!.clientWidth, ref.current!.clientHeight]);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  const small = width <= 760;
  const scale = small ? height / 800 : Math.min(1, width / 1440);
  const left = 720 - width / 2 / scale;
  return {
    ref,
    small,
    /** where the page's left margin falls in the drawing */
    margin: left + (Math.max(0, (width - 1248) / 2) + 24) / scale,
    viewBox: `${left} ${800 - height / scale} ${width / scale} ${height / scale}`,
  };
}
