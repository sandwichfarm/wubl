/**
 * The pairing QR code, drawn here: the nostrconnect:// link carries the pairing secret, so it never goes to a QR
 * service. Dark modules on white with a four-module quiet zone, so phone cameras read it off a dark screen.
 */
export async function pairingQr(uri: string): Promise<string> {
  const QR = await import('qrcode');
  return QR.toString(uri, { type: 'svg', margin: 4, errorCorrectionLevel: 'M', color: { dark: '#0A0A0CFF', light: '#FFFFFFFF' } });
}
