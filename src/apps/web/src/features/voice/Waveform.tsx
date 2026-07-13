import { useEffect, useState } from "react";

interface WaveformProps {
  active: boolean;
}

export function Waveform({ active }: WaveformProps) {
  const [bars, setBars] = useState<number[]>(Array(20).fill(4));

  useEffect(() => {
    if (!active) {
      setBars(Array(20).fill(4));
      return;
    }

    const interval = setInterval(() => {
      setBars(
        Array(20)
          .fill(0)
          .map(() => Math.random() * 36 + 4),
      );
    }, 100);

    return () => clearInterval(interval);
  }, [active]);

  return (
    <div className="waveform" aria-hidden="true">
      {bars.map((height, i) => (
        <span
          key={i}
          className="waveform__bar"
          style={{ height: `${height}px` }}
        />
      ))}
    </div>
  );
}
