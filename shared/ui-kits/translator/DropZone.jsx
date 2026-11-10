function DropZone({ dragging, onDragOver, onDragLeave, onDrop, onPickFake }) {
  return (
    <section className="step">
      <div className="step-label">
        <span className="step-num">1</span>
        <span className="step-title">Document</span>
      </div>
      <div
        className={`drop-zone${dragging ? ' is-active' : ''}`}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        aria-label="Drop .docx, .hwpx, or .pdf file here"
      >
        <p className="drop-main">Drop a .docx, .hwpx, or .pdf file</p>
        <p className="drop-sub">
          Output saved as <code>&lt;name&gt;.&lt;source&gt;-&lt;target&gt;.docx</code>
        </p>
        <div className="fake-files">
          <button onClick={() => onPickFake('contract-2026.docx', 'kor-to-eng')}>try contract-2026.docx</button>
          <button onClick={() => onPickFake('petition-2026.hwpx', 'kor-to-eng')}>try petition-2026.hwpx</button>
          <button onClick={() => onPickFake('press-release.pdf', 'eng-to-kor')}>try press-release.pdf</button>
        </div>
      </div>
    </section>
  );
}

window.DropZone = DropZone;
