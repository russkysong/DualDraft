// Owner unlock links may drop the /app/ prefix. The token lives in the URL
// fragment (never sent to the server, so no _redirects rule can catch it), and
// the page CSP blocks inline scripts — so forward it into the app from this
// same-origin file. replace() keeps the bare-root URL out of history.
if (location.hash.indexOf('unlock=') !== -1) location.replace('/app/' + location.hash)

// Keep the instructions visible and selectable when clipboard access is unavailable.
document.querySelectorAll('.skillcard-copy').forEach((button) => {
  button.addEventListener('click', async () => {
    const card = button.closest('.skillcard')
    const pre = card?.querySelector('pre')
    const status = card?.querySelector('[role="status"]')
    if (!pre || !status) return
    clearTimeout(button._copyTimer)
    try {
      await navigator.clipboard.writeText(pre.textContent)
      button.textContent = 'Copied ✓'
      status.textContent = 'Ready to paste into your AI agent.'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(pre)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      pre.focus()
      status.textContent = 'Prompt selected. Press Ctrl+C or ⌘C to copy.'
    }
    button._copyTimer = setTimeout(() => { button.textContent = 'Copy prompt' }, 2400)
  })
})
