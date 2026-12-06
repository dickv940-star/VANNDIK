(() => {
  if (window.location.hostname !== 'vanndik.pages.dev') return;

  // The Pages middleware explicitly marks pages eligible only after geography,
  // consent-region and publisher-content rights checks have passed.
  const eligibility = document.querySelector('meta[name="vanndik-ads-eligibility"]');
  if (!eligibility || eligibility.content !== 'eligible') return;

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7217622114912432';
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
})();
