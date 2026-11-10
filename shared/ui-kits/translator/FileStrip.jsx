function FileStrip({ fileName, direction, paragraphs, counts, onSwap, onReset, busy }) {
  const dirLabel = direction === 'kor-to-eng' ? 'Korean → English' : 'English → Korean';
  return (
    <section className="file-strip">
      <div className="file-strip-main">
        <div className="file-strip-name">
          <strong>{fileName}</strong>
          <span className="badge">{dirLabel}</span>
        </div>
        <div className="file-strip-meta">
          {paragraphs} paragraph{paragraphs === 1 ? '' : 's'}
          <span className="dot-sep" aria-hidden="true"></span>
          {counts.hangul.toLocaleString()} Hangul
          <span className="dot-sep" aria-hidden="true"></span>
          {counts.latin.toLocaleString()} Latin
        </div>
      </div>
      <div className="file-strip-actions">
        <button className="link" onClick={onSwap} disabled={busy}>swap direction</button>
        <button className="link danger" onClick={onReset} disabled={busy}>change file</button>
      </div>
    </section>
  );
}

window.FileStrip = FileStrip;
