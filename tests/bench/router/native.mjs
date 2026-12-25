// The real Web port stays in the renderer. The native process requests
// authorization and a synchronous handoff result for each destination.
export class NativeRouter {
  constructor(host) {
    this.host = host;
    this.id = crypto.randomUUID();
  }

  exchange(command) {
    const result = globalThis.__trialExchange(this.id, JSON.stringify(command));
    if (!result) throw Error('Detached native router');
    return JSON.parse(result);
  }

  call(command) {
    let result = this.exchange(command);
    while (!Object.hasOwn(result, 'done')) {
      const ok = result.deliver !== undefined
        ? this.host.deliver(result.deliver, result.envelope, result.attach)
        : this.host.eligible(result.eligible, result.capability);
      result = this.exchange(ok === true);
    }
    return result.done ?? undefined;
  }

  register(window, tag, hash, at) { return this.call({ op: 'register', window, tag, hash, at }); }
  endpoint(key) { return this.call({ op: 'endpoint', key }); }
  emit(key, channelId, bytes) {
    this.call({ op: 'route', key, envelope: { type: 'inc.channel.emit', channelId }, bytes });
  }
  route(key, control, bytes) {
    this.call({ op: 'route', key, envelope: JSON.parse(control), bytes });
  }
  retire(key) { this.call({ op: 'retire', key }); }
  destroy(key) { this.call({ op: 'destroy', key }); }
  revoke(key) { this.call({ op: 'revoke', key }); }
  free() { this.exchange(null); }
}
