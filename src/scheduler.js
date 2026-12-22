const systemScheduler = {
  setTimeout(fn, ms) {
    const timer = setTimeout(fn, ms);
    // Pending challenges must not keep the process (or a test run) alive.
    timer.unref();
    return timer;
  },
  clearTimeout(timer) {
    clearTimeout(timer);
  },
};

module.exports = { systemScheduler };
