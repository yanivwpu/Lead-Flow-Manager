/** Group socket notifications, including those received while a refresh is active. */
export function createInboxRefreshScheduler(isFetching: () => boolean, refresh: () => Promise<unknown>, delayMs = 150) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let pending = false;
  let stopped = false;

  function schedule() {
    pending = true;
    if (stopped || running || timer) return;
    timer = setTimeout(async () => {
      timer = undefined;
      if (isFetching()) {
        schedule();
        return;
      }
      pending = false;
      running = true;
      try {
        await refresh();
      } finally {
        running = false;
        if (pending) schedule();
      }
    }, delayMs);
  }

  return {
    schedule,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
