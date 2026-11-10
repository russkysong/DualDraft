function Actions({ hasKey, busyKind, progress, onTranslate, onPreview, onSkeleton, onCancel }) {
  if (busyKind === 'translating' && progress) {
    return (
      <div className="actions actions--busy">
        <p className="progress">Translating {progress.done} / {progress.total}…</p>
        <button onClick={onCancel}>Cancel</button>
      </div>
    );
  }
  if (busyKind === 'previewing') {
    return (
      <div className="actions actions--busy">
        <p className="progress">Previewing 3 paragraphs…</p>
        <button onClick={onCancel}>Cancel</button>
      </div>
    );
  }
  return (
    <div className="actions">
      <div className="actions-secondary">
        <button onClick={onPreview} disabled={!hasKey} title="Translate the first 3 substantive paragraphs.">Preview 3</button>
        <button onClick={onSkeleton}>Skeleton only</button>
      </div>
      <button className="primary" onClick={onTranslate} disabled={!hasKey}>Translate &amp; generate</button>
    </div>
  );
}

window.Actions = Actions;
