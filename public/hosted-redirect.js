(() => {
  if (location.hostname !== 'harini692007.github.io') return;

  const path = location.pathname.replace(/^\/Email-Priority-Manager(?=\/|$)/, '') || '/';
  const destination = new URL(`${path}${location.search}${location.hash}`,
    'https://mailsense-harini-692007.onrender.com');
  location.replace(destination.href);
})();
