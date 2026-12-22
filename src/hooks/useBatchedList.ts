import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

const PRELOAD_MARGIN = '1200px 0px';

export function useBatchedList<T>(items: T[], batchSize: number) {
  const [shown, setShown] = useState<{ items: T[]; count: number }>({
    items,
    count: batchSize,
  });
  const count = shown.items === items ? shown.count : batchSize;
  const hasMore = count < items.length;
  const visible = useMemo(() => items.slice(0, count), [items, count]);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const showMore = useCallback(() => {
    startTransition(() => setShown({ items, count: count + batchSize }));
  }, [items, count, batchSize]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!hasMore || !sentinel || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) showMore();
      },
      { rootMargin: PRELOAD_MARGIN }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, showMore]);

  return { visible, hasMore, showMore, sentinelRef };
}
