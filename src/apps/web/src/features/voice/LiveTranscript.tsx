interface LiveTranscriptProps {
  text: string;
}

export function LiveTranscript({ text }: LiveTranscriptProps) {
  return (
    <div className="live-transcript">
      {text ? (
        <p className="live-transcript__text">{text}</p>
      ) : (
        <p className="live-transcript__placeholder">正在听...</p>
      )}
    </div>
  );
}
