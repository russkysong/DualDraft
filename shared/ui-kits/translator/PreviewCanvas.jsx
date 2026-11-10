function PreviewCanvas({ direction, pairs, onDismiss }) {
  return (
    <section className="preview">
      <div className="preview-head">
        <strong>Preview · {pairs.length} paragraph{pairs.length === 1 ? '' : 's'}</strong>
        <button className="link" onClick={onDismiss}>dismiss</button>
      </div>
      <div className="preview-table">
        {pairs.map((pair, i) => (
          <div className="preview-row" key={i}>
            {direction === 'eng-to-kor' ? (
              <>
                <div className="preview-cell src eng">{pair.source}</div>
                <div className="preview-cell tgt kor">{pair.translation}</div>
              </>
            ) : (
              <>
                <div className="preview-cell src kor">{pair.source}</div>
                <div className="preview-cell tgt eng">{pair.translation}</div>
              </>
            )}
          </div>
        ))}
      </div>
      <p className="preview-hint">If this reads right, run <em>Translate &amp; generate</em> to produce the full document.</p>
    </section>
  );
}

window.PreviewCanvas = PreviewCanvas;
