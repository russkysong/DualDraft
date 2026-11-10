function Header({ busy }) {
  return (
    <header className="app-header">
      <div className="brand">
        <h1>DualDraft — Format Generator</h1>
        <p className="tagline">Side-by-side Korean ↔ English documents, formatted for review</p>
      </div>
      <div className="auth-block">
        <span className={`engine-chip${busy ? ' is-busy' : ''}`} title="Built-in free translation engine — no key, no account.">
          <span className="dot" aria-hidden="true"></span>
          Free engine · no key
        </span>
      </div>
    </header>
  );
}

window.Header = Header;
