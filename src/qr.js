// Ekte QR-kode som mobilene skanner for å bli med (lobbyen, ved kartet og i forklaringene).
import qrcode from '../vendor/qrcode.mjs';
export function qrSvg(url) {
  const qr = qrcode(0, 'M');
  qr.addData(url); qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
