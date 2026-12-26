// An opaque frame can occupy its own renderer. Follow the CDP target hierarchy
// before its worker starts. Keep Chromium's native session ids for every target.
import { EventEmitter } from 'node:events';

const activate = {
  autoAttach: true, waitForDebuggerOnStart: true, flatten: false,
  filter: [{ type: 'iframe' }, { type: 'worker' }, { type: 'worklet' }],
};

function childSession(parent, sessionId) {
  const events = new EventEmitter();
  const waiting = new Map();
  let serial = 0;
  events.send = async (method, params = {}) => {
    const id = ++serial;
    const message = JSON.stringify({ id, method, params });
    const ack = Promise.withResolvers();
    waiting.set(id, ack);
    try {
      await parent.send('Target.sendMessageToTarget', { sessionId, message });
      const reply = await ack.promise;
      if (reply.error) throw Error(reply.error.message);
      return reply.result;
    } finally { waiting.delete(id); }
  };
  events.receive = message => {
    const reply = JSON.parse(message);
    if (reply.id) waiting.get(reply.id)?.resolve(reply);
    else events.emit(reply.method, reply.params);
  };
  events.close = () => {
    for (const request of waiting.values()) request.resolve({});
  };
  return events;
}

export function throughFrames(cdp, errors) {
  const workers = new EventEmitter();
  const parents = new Map();
  const frames = new Map();
  function remove({ sessionId }) {
    const frame = frames.get(sessionId);
    if (frame) {
      for (const [id, parent] of parents) if (parent === frame) remove({ sessionId: id });
      frame.close();
      frames.delete(sessionId);
    } else workers.emit('Target.detachedFromTarget', { sessionId });
    parents.delete(sessionId);
  }
  function follow(endpoint) {
    endpoint.on('Target.attachedToTarget', async info => {
      const { sessionId } = info;
      parents.set(sessionId, endpoint);
      if (info.targetInfo.type !== 'iframe') return workers.emit('Target.attachedToTarget', info);
      const frame = childSession(endpoint, sessionId);
      frames.set(sessionId, frame);
      follow(frame);
      try {
        await frame.send('Target.setAutoAttach', activate);
        if (frames.has(sessionId)) await frame.send('Runtime.runIfWaitingForDebugger');
      } catch (error) {
        if (frames.has(sessionId)) errors.push(error);
      }
    });
    endpoint.on('Target.detachedFromTarget', remove);
    endpoint.on('Target.receivedMessageFromTarget', event => {
      const frame = frames.get(event.sessionId);
      if (frame) frame.receive(event.message);
      else workers.emit('Target.receivedMessageFromTarget', event);
    });
  }
  follow(cdp);
  workers.send = (method, params) => {
    if (method === 'Target.setAutoAttach') return cdp.send(method, activate);
    const parent = parents.get(params.sessionId);
    if (!parent) throw Error('Detached worker target ' + params.sessionId);
    return parent.send(method, params);
  };
  return workers;
}
