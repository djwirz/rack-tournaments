/** Calls `fn` every `ms` while the page is visible, and once when it becomes visible again. */
export function startPolling(fn: () => void, ms: number): () => void {
  const tick = (): void => {
    if (document.visibilityState === 'visible') fn();
  };
  const timer = setInterval(tick, ms);
  document.addEventListener('visibilitychange', tick);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', tick);
  };
}
