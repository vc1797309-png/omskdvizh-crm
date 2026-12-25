import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';

export function QrCameraScanner({ onScan }: { onScan: (payload: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  const [error, setError] = useState('');
  onScanRef.current = onScan;

  useEffect(() => {
    let stopped = false;
    let scanned = false;
    let controls: { stop: () => void } | undefined;
    if (!navigator.mediaDevices?.getUserMedia || !videoRef.current) {
      setError('Камера недоступна в этом браузере. Используйте ручную отметку ниже.');
      return;
    }

    const reader = new BrowserMultiFormatReader(
      new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]]]),
    );
    void reader
      .decodeFromVideoDevice(undefined, videoRef.current, (result) => {
        if (!result || stopped || scanned) return;
        scanned = true;
        controls?.stop();
        onScanRef.current(result.getText());
      })
      .then((scannerControls) => {
        if (stopped || scanned) scannerControls.stop();
        else controls = scannerControls;
      })
      .catch((reason: unknown) => {
        if (stopped) return;
        setError(
          reason instanceof Error
            ? `Не удалось открыть камеру: ${reason.message}`
            : 'Не удалось открыть камеру. Проверьте разрешение браузера.',
        );
      });

    return () => {
      stopped = true;
      controls?.stop();
    };
  }, []);

  return <div className="qr-camera-scanner">
    <video ref={videoRef} muted playsInline aria-label="Изображение с камеры для сканирования QR" />
    <div className="qr-camera-guide" aria-hidden="true" />
    {error && <p role="status">{error}</p>}
  </div>;
}
