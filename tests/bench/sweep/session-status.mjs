// Capture the state before teardown so automation failures stay distinguishable
// from renderer crashes and parent process exits. Never include a profile or command line.
export function watchSession({page,app,child}) {
  const process = app?.process() ?? child;
  let crashed = false;
  page.once('crash', () => { crashed = true; });
  return async () => {
    // An exit may reach Playwright slightly before the process status reaches Node.
    if (page.isClosed() && process && process.exitCode == null && process.signalCode == null) {
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); process.off('exit',finish); resolve(); };
        const timer = setTimeout(finish,250);
        process.once('exit',finish);
      });
    }
    return { closed:page.isClosed(), crashed, exitCode:process?.exitCode ?? null, signal:process?.signalCode ?? null };
  };
}
