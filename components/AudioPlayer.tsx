"use client";

import { useState } from "react";

type AudioPlayerProps = {
  hash: string;
  parts: number;
};

export function AudioPlayer({ hash, parts }: AudioPlayerProps) {
  const [part, setPart] = useState(0);
  const src = `/api/audio?hash=${encodeURIComponent(hash)}&part=${part}`;

  return (
    <div className="player">
      <p className="meta">
        Hindi audio, part {part + 1} of {parts}
      </p>
      <audio
        key={src}
        controls
        src={src}
        onEnded={() => {
          if (part + 1 < parts) {
            setPart(part + 1);
          }
        }}
      />
    </div>
  );
}
