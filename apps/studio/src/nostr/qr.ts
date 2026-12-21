/**
 * QR codes, drawn here: the nostrconnect:// pairing link carries a secret and a lightning invoice is a payment, so
 * neither goes to a QR service. Dark modules on white with a four-module quiet zone, so phone cameras read it off a
 * dark screen.
 */
export async function qrSvg(text: string): Promise<string> {
  const QR = await import('qrcode');
  return QR.toString(text, { type: 'svg', margin: 4, errorCorrectionLevel: 'M', color: { dark: '#0A0A0CFF', light: '#FFFFFFFF' } });
}
