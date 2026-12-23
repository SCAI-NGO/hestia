// SPDX-License-Identifier: Apache-2.0
import { encodeQR } from 'qr';
import { decodeQR } from 'qr/decode.js';
import { useEffect, useRef, useState } from 'react';

/** Always dark on white, whatever the colours of the page: many cameras read nothing else. */
export function QrCode({ text }: { text: string }) {
  // With the white border of four modules a camera needs.
  const rows = encodeQR(text, 'raw', { border: 4 });
  const path = rows
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return (
    <svg
      className="qr"
      viewBox={`0 0 ${rows.length} ${rows.length}`}
      role="img"
      aria-label="QR code for the new device"
      shapeRendering="crispEdges"
    >
      <rect width="100%" height="100%" fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Shows the camera until it sees a QR code. Nothing of the picture leaves this function. */
export function QrScanner({
  onFound,
  onClose,
}: {
  onFound: (text: string) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState(false);
  const found = useRef(onFound);
  found.current = onFound;

  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    const canvas = document.createElement('canvas');
    const drawing = canvas.getContext('2d', { willReadFrequently: true });

    const look = () => {
      const { current: picture } = video;
      if (ended || !picture || !drawing) return;
      const { videoWidth: width, videoHeight: height } = picture;
      if (width > 0) {
        canvas.width = width;
        canvas.height = height;
        drawing.drawImage(picture, 0, 0);
        try {
          return found.current(decodeQR(drawing.getImageData(0, 0, width, height)));
        } catch {
          // No code in this picture. The next one, then.
        }
      }
      timer = setTimeout(look, 150);
    };

    const begin = async () => {
      // The camera on the back of a phone, if there is one. `mediaDevices` is missing without https.
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      // Closed while the browser was asking.
      if (ended) return camera.getTracks().forEach((track) => void track.stop());
      stream = camera;
      if (!video.current) return;
      video.current.srcObject = camera;
      await video.current.play();
      look();
    };
    begin().catch(() => {
      if (!ended) setProblem(true);
    });

    return () => {
      ended = true;
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, []);

  return (
    <div className="decision">
      {problem ? (
        <p role="alert">
          The camera cannot be used here. Copy the code from the other device instead.
        </p>
      ) : (
        <video ref={video} playsInline muted aria-label="Camera" />
      )}
      <button type="button" onClick={onClose}>
        Close the camera
      </button>
    </div>
  );
}
