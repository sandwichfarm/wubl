import assert from 'node:assert/strict';

export const RESERVED = 'LicenseRef-All-Rights-Reserved';

/** A pre-licence float WAV gains exactly one RIFF INFO chunk on save. Preserve its format and every PCM byte. */
export function reservedWav(original) {
  const info = Buffer.from('LIST\x3a\0\0\0INFOICOP\x20\0\0\0Copyright. All rights reserved.\0ISFT\x05\0\0\0wubl\0\0', 'ascii');
  const wav = Buffer.concat([original, info]);
  wav.writeUInt32LE(wav.length - 8, 4);
  return wav;
}

/** Exercise the restrictive licence prompt in the loopback publishing fixtures. Signing stays a separate step. */
export async function publishReserved(page) {
  assert.equal(new URL(page.url()).hostname, '127.0.0.1');
  await page.locator('[data-nostr-publish]').click();
  const prompt = page.getByRole('alertdialog', { name: 'Licence enforcement', exact: true });
  assert.equal(await prompt.getAttribute('data-license-confirm'), RESERVED);
  await prompt.getByRole('button', { name: 'PUBLISH UNDER © ALL RIGHTS RESERVED', exact: true }).click();
  await prompt.waitFor({ state: 'detached' });
}
