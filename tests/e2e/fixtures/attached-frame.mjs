import assert from 'node:assert/strict';

// When the iframe's node description lacks a frame id, check the browser's
// reverse association against the original DOM node. Never pick by index.
async function findOwner(page, element) {
  for (const child of page.mainFrame().childFrames()) {
    const owner = await child.frameElement();
    try {
      if (await owner.evaluate((node, target) => node === target, element)) return child;
    } finally {
      await owner.dispose();
    }
  }
  throw new Error('No attached child frame belongs to the selected iframe');
}

export async function attachedFrame(page, element) {
  const direct = await element.contentFrame();
  const stage = direct ?? await findOwner(page, element);
  assert.ok(stage.parentFrame() === page.mainFrame() && !stage.isDetached());
  if (!direct) console.log('Verified the live frame by DOM owner after a null contentFrame lookup.');
  return stage;
}

export async function frameAt(page, locator) {
  const element = await locator.elementHandle();
  try { return await attachedFrame(page, element); }
  finally { await element.dispose(); }
}
