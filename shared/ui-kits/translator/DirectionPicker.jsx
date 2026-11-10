/* DirectionPicker — bilingual language-choice surface.
   One title line per row (EN · KR), then a clean 2-col bordered grid showing
   the actual source/target arrangement that direction will produce. */

function DirectionPicker({ value, onChange }) {
  const ROWS = [
    {
      id: 'auto',
      title: { en: 'Auto-detect', kr: '자동 감지' },
      // Auto is language-neutral, so keep the design-system EN | KR convention
      // and use the cells as a description rather than a sample translation.
      cells: [
        { lang: 'en', label: 'Description', text: 'The tool reads the first paragraphs and chooses the direction for you. Recommended for mixed or unfamiliar documents.' },
        { lang: 'kr', label: '설명',         text: '문서의 첫 단락을 분석하여 번역 방향을 자동으로 결정합니다. 혼합 문서나 출처가 불분명한 문서에 권장됩니다.' },
      ],
    },
    {
      id: 'kor-to-eng',
      title: { en: 'Korean → English', kr: '한국어 → 영어' },
      // Source (KR) on the left, target (EN) on the right — mirrors the
      // actual DOCX output for this direction.
      cells: [
        { lang: 'kr', label: '원문',        text: '본 계약 당사자들은 본 계약이 대한민국 법률에 의해 규율되고 해석되는 것에 동의한다.' },
        { lang: 'en', label: 'Translation', text: 'The parties hereto agree that this Agreement shall be governed by and construed in accordance with the laws of the Republic of Korea.' },
      ],
    },
    {
      id: 'eng-to-kor',
      title: { en: 'English → Korean', kr: '영어 → 한국어' },
      // Source (EN) on the left, target (KR) on the right.
      cells: [
        { lang: 'en', label: 'Source',     text: 'The Company hereby grants the Employee a non-exclusive, non-transferable license to use the Materials.' },
        { lang: 'kr', label: '번역문',      text: '회사는 직원에게 자료를 사용할 수 있는 비독점적이고 양도 불가능한 라이선스를 부여한다.' },
      ],
    },
  ];

  return (
    <section className="step" aria-label="Translation direction">
      <div className="step-label">
        <span className="step-num">2</span>
        <span className="step-title">Direction <span className="step-title-sub">· 번역 방향</span></span>
      </div>
      <div className="dir-picker">

      <div className="dir-rows" role="radiogroup" aria-label="Translation direction">
        {ROWS.map((row) => {
          const selected = value === row.id;
          return (
            <button
              type="button"
              key={row.id}
              role="radio"
              aria-checked={selected}
              className={`dir-row${selected ? ' is-selected' : ''}`}
              onClick={() => onChange(row.id)}
            >
              <div className="dir-row-head">
                <span className="dir-radio" aria-hidden="true">
                  <span className="dir-radio-dot"></span>
                </span>
                <span className="dir-row-title">
                  {row.title.en} <span className="dir-sep" aria-hidden="true">·</span> {row.title.kr}
                </span>
              </div>
              <div className="dir-grid">
                {row.cells.map((cell, i) => (
                  <div className={`dir-cell ${cell.lang === 'kr' ? 'kr' : 'en'}`} key={i}>
                    <div className="dir-cell-label">{cell.label}</div>
                    <div className="dir-cell-text">{cell.text}</div>
                  </div>
                ))}
              </div>
            </button>
          );
        })}
      </div>
      </div>
    </section>
  );
}

window.DirectionPicker = DirectionPicker;
