/**
 * Shared pure studio utilities (blackbody Kelvin-to-RGB conversion & browser file downloads).
 */

export interface RgbUnit {
  r: number;
  g: number;
  b: number;
}

/**
 * Tanner Helland approximation converting correlated color temperature (1500K–10000K)
 * into normalized linear-ish RGB channels in [0, 1].
 */
export function kelvinToRgb(kelvin: number): RgbUnit {
  const temp = Math.max(1500, Math.min(10000, kelvin)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  return {
    r: Math.max(0, Math.min(255, r)) / 255,
    g: Math.max(0, Math.min(255, g)) / 255,
    b: Math.max(0, Math.min(255, b)) / 255,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerDataDownload(
  data: BlobPart | Uint8Array | ArrayBuffer | string,
  filename: string,
  mimeType: string,
): void {
  const blob =
    data instanceof Uint8Array
      ? new Blob([new Uint8Array(data)], { type: mimeType })
      : new Blob([data], { type: mimeType });
  triggerBlobDownload(blob, filename);
}
