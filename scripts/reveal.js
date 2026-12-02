if ('IntersectionObserver' in window) {
  const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
  function finishEntrance(event) {
    if (event.animationName === 'float-in') event.target.classList.remove('is-entering');
  }
  document.addEventListener('animationend', finishEntrance);
  document.addEventListener('animationcancel', finishEntrance);

  const observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (motion.matches && !target.matches(':focus-within')) {
        target.classList.add('is-entering');
      }
    }
  });

  // Keep content already on screen steady, including on a restored scroll position.
  for (const element of document.querySelectorAll('[data-reveal]')) {
    const bounds = element.getBoundingClientRect();
    if (bounds.top >= document.documentElement.clientHeight || bounds.bottom <= 0) {
      observer.observe(element);
    }
  }
}
