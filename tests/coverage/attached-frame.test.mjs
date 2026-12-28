import assert from 'node:assert/strict';
import test from 'node:test';
import { attachedFrame, frameAt } from '../e2e/fixtures/attached-frame.mjs';

function host() {
  const children = [], released = [];
  const main = { childFrames:() => children };
  const page = { mainFrame:() => main };
  const element = { contentFrame:() => null };
  function add(owner) {
    const child = {
      isDetached:() => false,
      parentFrame:() => main,
      frameElement:() => ({
        evaluate:(same, original) => same(owner, original),
        dispose:() => released.push(child),
      }),
    };
    children.push(child);
    return child;
  }
  return { page, element, add, released };
}

test('a null direct lookup needs the same frame owner even when names match', async () => {
  const { page, element, add, released } = host();
  const first = add({ ...element });
  const correct = add(element);
  add({ ...element });
  assert.equal(await attachedFrame(page, element), correct);
  assert.deepEqual(released, [first, correct]);
});

test('a replacement cannot stand in for a missing iframe', async () => {
  const { page, element, add, released } = host();
  const replacement = add({ ...element });
  await assert.rejects(attachedFrame(page, element), /No attached child/);
  assert.deepEqual(released, [replacement]);
});

test('release the selector handle on both failure and success', async () => {
  const { page, element, add } = host();
  let releases = 0;
  element.dispose = () => releases++;
  const locator = { elementHandle:() => element };
  await assert.rejects(frameAt(page, locator), /No attached child/);
  const correct = add(element);
  assert.equal(await frameAt(page, locator), correct);
  assert.equal(releases, 2);
});

test('neither direction may return a detached frame or nested guest', async () => {
  const { page, element, add } = host();
  const frame = add(element);
  frame.isDetached = () => true;
  await assert.rejects(attachedFrame(page, element), assert.AssertionError);
  element.contentFrame = () => frame;
  await assert.rejects(attachedFrame(page, element), assert.AssertionError);
  frame.isDetached = () => false;
  assert.equal(await attachedFrame(page, element), frame);
  frame.parentFrame = () => ({});
  await assert.rejects(attachedFrame(page, element), assert.AssertionError);
});
