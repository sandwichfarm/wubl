export function running(row) {
  return row.studio && row.engine && row.cage && row.pipewire;
}

// Each sample covers the entire guest. Processes can start before the first paint.
export function processSamples(reports) {
  const active = reports.filter(running);
  if (!active.length) throw new Error('No report with the studio and audio stack running');
  return {
    first: active[0],
    peak_guest_mib: Math.max(...active.map(row => row.mem_used_mb)),
  };
}

function inMemory(row) {
  return row.toram && row.medium === 'tmpfs' && running(row);
}

// A blank USB field on its own cannot establish that the boot drive was removed.
export function removalCheck(before) {
  if (!before || !inMemory(before) || !before.usb || !Number.isFinite(before.uptime)) {
    throw new Error('Expected the boot drive to be present before removal from the running RAM session');
  }
  return row => row.uptime > before.uptime && row.usb === '' && inMemory(row);
}
