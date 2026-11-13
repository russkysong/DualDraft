// Browser-rendered illustration; stop motion when hidden, offscreen, or explicitly paused.
const preview = document.querySelector('[data-gif-preview]');
const toggle = document.querySelector('[data-gif-toggle]');
const animation = document.querySelector('[data-workflow-animation]');
if (preview && toggle && animation) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const frame = animation.querySelector('.frame');
  const typed = animation.querySelector('.typed');
  const original = typed?.textContent;
  let visible = false, paused = motion.matches, running = false;
  let request = 0, elapsed = 0, previous = null;
  const put = (selector, text) => {
    const element = animation.querySelector(selector);
    if (element.textContent !== text) element.textContent = text;
  };
  const render = (time) => {
    const reset = time >= 7.2;
    const t = reset ? 0 : time;
    frame.style.opacity = time < 6.9 ? '1' : String(time < 7.2 ? 1 - (time - 6.9) / .3 : time < 7.5 ? 0 : (time - 7.5) / .5);
    frame.classList.toggle('editing', t >= .8 && t < 3.65);
    frame.classList.toggle('replacing', t >= 1.2);
    frame.classList.toggle('reviewed', t >= 3.65);
    frame.classList.toggle('downloaded', t >= 4.65);
    const text = original.slice(0, Math.max(0, Math.floor((t - 1.2) * 28)));
    if (typed.textContent !== text) typed.textContent = text;
    put('#phase', t < .8 ? 'Compare the original and draft' : t < 3.65 ? 'Edit the translation beside its source' : 'Review, then download Word');
    put('#draftLabel', t < 1.2 ? 'Editable' : 'Edited');
    put('#reviewLabel', t < 3.65 ? 'Mark reviewed' : 'Reviewed');
    put('#action', t < 4.65 ? 'Download .docx' : 'Downloaded');
  };
  const tick = (now) => {
    if (!running) return;
    if (previous !== null) elapsed += Math.min(now - previous, 100);
    previous = now;
    render((elapsed / 1000) % 8);
    request = requestAnimationFrame(tick);
  };
  const update = () => {
    const playing = visible && !paused && !document.hidden;
    animation.classList.toggle('is-playing', playing);
    if (typed && playing !== running) {
      running = playing;
      previous = null;
      if (playing) request = requestAnimationFrame(tick);
      else { cancelAnimationFrame(request); request = 0; }
    }
    toggle.textContent = paused ? 'Play' : 'Pause';
    toggle.setAttribute('aria-label', paused ? 'Play sample animation' : 'Pause sample animation');
  };
  toggle.hidden = false;
  toggle.addEventListener('click', () => { paused = !paused; update(); });
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); }, { threshold: .2 }).observe(preview);
  motion.addEventListener('change', () => { paused = motion.matches; update(); });
  document.addEventListener('visibilitychange', update);
}
