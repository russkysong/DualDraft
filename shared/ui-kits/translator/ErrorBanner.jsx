function ErrorBanner({ message }) {
  if (!message) return null;
  return <p className="error">{message}</p>;
}

window.ErrorBanner = ErrorBanner;
