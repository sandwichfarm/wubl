import type { FlowMotionInput } from '@wubl/device/flow';

type State = Exclude<FlowMotionInput['status'], 'sample'>;

/** Record the musical scene, never the permission or a sensor trace. */
export function bindTilt(
  orient: (beta: number, gamma: number, angle: number) => void,
  status: (state: State, notice: string) => void,
) {
  let enabled = false;
  let latest = -1;
  let recorded = -1;
  function receive(input: FlowMotionInput) {
    if (input.status === 'sample') {
      if (!enabled || input.frame <= latest) return;
      latest = input.frame;
      orient(input.beta, input.gamma, input.angle);
      return;
    }
    enabled = input.status === 'on';
    latest = recorded = -1;
    const notice = input.status === 'denied' ? 'Motion access is turned off in your browser settings.'
      : input.status === 'unavailable' ? 'Motion sensor isn’t available on this device.' : '';
    status(input.status, notice);
  }
  function stamp(sampling: boolean) {
    if (!sampling || latest === recorded) return {};
    recorded = latest;
    return { frame: recorded };
  }
  return { receive, stamp };
}
