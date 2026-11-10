// Fake bilingual fixtures
const KOR_PAIRS = [
  { source: '본 계약 당사자들은 본 계약이 대한민국 법률에 의해 규율되고 해석되는 것에 동의한다.', translation: 'The parties hereto agree that this Agreement shall be governed by and construed in accordance with the laws of the Republic of Korea.' },
  { source: '제3조 (계약기간) 본 계약의 유효기간은 체결일로부터 1년으로 한다.', translation: 'Article 3 (Term) The term of this Agreement shall be one (1) year from the date of execution.' },
  { source: '"기밀정보"란 본 계약의 이행 과정에서 일방 당사자가 상대방으로부터 취득하는 일체의 정보를 의미한다.', translation: '"Confidential Information" means any and all information obtained by a Party from the other Party in the course of performance of this Agreement.' },
];
const ENG_PAIRS = [
  { source: 'The Company hereby grants the Employee a non-exclusive, non-transferable license to use the Materials solely for the purposes set forth herein.', translation: '회사는 본 계약에 명시된 목적에 한하여 직원에게 자료를 사용할 수 있는 비독점적이고 양도 불가능한 라이선스를 부여한다.' },
  { source: 'Section 4.1 — Each Party shall comply with all applicable laws and regulations of the Republic of Korea.', translation: '제4.1조 — 각 당사자는 대한민국의 모든 관련 법률 및 규정을 준수하여야 한다.' },
  { source: 'Notwithstanding the foregoing, neither Party shall be liable for indirect, incidental, or consequential damages.', translation: '전술한 내용에도 불구하고, 어느 당사자도 간접적, 부수적 또는 결과적 손해에 대하여 책임을 지지 않는다.' },
];

function App() {
  const [fileName, setFileName] = React.useState(null);
  const [direction, setDirection] = React.useState(null);
  // Pre-pickup direction preference. 'auto' lets the tool decide from the
  // first paragraphs (default); explicit kor-to-eng / eng-to-kor locks it.
  const [dirChoice, setDirChoice] = React.useState('auto');
  const [paragraphs, setParagraphs] = React.useState(0);
  const [counts, setCounts] = React.useState({ hangul: 0, latin: 0 });

  const [dragging, setDragging] = React.useState(false);
  const [busyKind, setBusyKind] = React.useState(null); // null | 'previewing' | 'translating'
  const [progress, setProgress] = React.useState(null);
  const [preview, setPreview] = React.useState(null);
  const [error, setError] = React.useState(null);
  const cancelRef = React.useRef(null);

  const busy = !!busyKind;

  function pickFake(name, detectedDir) {
    // If the user has locked a direction via the picker, honour it; else use
    // the detected direction (mirrors the auto-detection in App.svelte).
    const dir = dirChoice === 'auto' ? detectedDir : dirChoice;
    setFileName(name);
    setDirection(dir);
    setParagraphs(47);
    setCounts(dir === 'kor-to-eng' ? { hangul: 1283, latin: 12 } : { hangul: 8, latin: 2104 });
    setPreview(null);
    setError(null);
  }
  function resetDoc() {
    setFileName(null); setDirection(null); setParagraphs(0); setCounts({hangul:0,latin:0});
    setPreview(null); setError(null);
  }
  function swap() {
    setDirection((d) => (d === 'kor-to-eng' ? 'eng-to-kor' : 'kor-to-eng'));
  }

  function onDragOver(e) { e.preventDefault(); setDragging(true); }
  function onDragLeave() { setDragging(false); }
  function onDrop(e) {
    e.preventDefault(); setDragging(false);
    pickFake('dropped-document.hwpx', 'kor-to-eng');
  }

  async function fakeJob(kind, total, onTick) {
    setBusyKind(kind);
    setError(null);
    let cancelled = false;
    cancelRef.current = () => { cancelled = true; };
    for (let i = 1; i <= total; i++) {
      await new Promise((r) => setTimeout(r, kind === 'previewing' ? 380 : 90));
      if (cancelled) {
        setBusyKind(null); setProgress(null);
        setError(`${kind === 'previewing' ? 'Preview' : 'Translation'} cancelled.`);
        return false;
      }
      onTick(i);
    }
    setBusyKind(null); setProgress(null);
    return true;
  }

  async function runPreview() {
    setProgress({ done: 0, total: 3 });
    const ok = await fakeJob('previewing', 3, (done) => setProgress({ done, total: 3 }));
    if (!ok) return;
    setPreview(direction === 'kor-to-eng' ? KOR_PAIRS : ENG_PAIRS);
  }
  async function runTranslate() {
    setProgress({ done: 0, total: paragraphs });
    const ok = await fakeJob('translating', paragraphs, (done) => setProgress({ done, total: paragraphs }));
    if (!ok) return;
    // "download"
    const blob = new Blob([`Fake bilingual export of ${fileName}`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = (fileName || 'document').replace(/\.(docx|hwpx|pdf)$/i, '') + '.bilingual.txt';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  function cancel() { cancelRef.current?.(); }
  function skeleton() {
    setError('Skeleton mode is faked in this UI kit — wire it up to bilingual.ts to generate a real source-only DOCX.');
  }

  const loaded = !!(fileName && direction);

  return (
    <main className="koreng-app">
      <Header busy={busy} />
      {!loaded ? (
        <>
          <DropZone
            dragging={dragging}
            onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
            onPickFake={pickFake}
          />
          <DirectionPicker value={dirChoice} onChange={setDirChoice} />
        </>
      ) : (
        <>
          <FileStrip
            fileName={fileName} direction={direction}
            paragraphs={paragraphs} counts={counts}
            onSwap={swap} onReset={resetDoc} busy={busy}
          />
          <Actions
            hasKey={hasKey} busyKind={busyKind} progress={progress}
            onTranslate={runTranslate} onPreview={runPreview}
            onSkeleton={skeleton} onCancel={cancel}
          />
          {preview && (
            <PreviewCanvas direction={direction} pairs={preview} onDismiss={() => setPreview(null)} />
          )}
        </>
      )}
      <ErrorBanner message={error} />
    </main>
  );
}

window.App = App;
