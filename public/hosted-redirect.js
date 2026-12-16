(() => {
  if (location.hostname !== 'harini692007.github.io') return;

  const path = location.pathname.replace(/^\/Email-Priority-Manager(?=\/|$)/, '') || '/';
  const appUrl = 'https://mailsense-harini-692007.onrender.com';
  const destination = new URL(`${path}${location.search}${location.hash}`, appUrl);
  fetch(appUrl, { mode: 'no-cors', cache: 'no-store' }).then(() => {
    location.replace(destination.href);
  }).catch(() => {
    if (path === '/') return;

    const notice = document.createElement('main');
    const message = document.createElement('p');
    message.textContent = 'The MailSense backend is not active yet. Deploy the free demo to enable sign-in.';
    const link = document.createElement('a');
    link.href = 'https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FHarini692007%2FEmail-Priority-Manager';
    link.textContent = 'Deploy MailSense on Render';
    notice.append(message, link);
    document.body.replaceChildren(notice);
  });
})();
