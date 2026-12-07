const form = document.getElementById('form');
const errorBox = document.getElementById('error');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.add('show');
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.classList.remove('show');

  const data = Object.fromEntries(new FormData(form));
  if ('confirm' in data && data.password !== data.confirm) {
    return showError('Passwords do not match.');
  }
  delete data.confirm;

  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const res = await fetch(form.dataset.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const body = await res.json();
    if (!res.ok) return showError(body.error || 'Something went wrong. Try again.');
    window.location.href = 'dashboard.html';
  } catch {
    showError(location.protocol === 'file:'
      ? 'This app needs its local server. Run "npm start" in the project folder, then open http://localhost:3000.'
      : 'Could not reach the server. Start it with "npm start", then open http://localhost:3000.');
  } finally {
    btn.disabled = false;
  }
});