(() => {
  const frames = [...document.querySelectorAll("#record figure")];
  const steps = document.querySelector(".steps");
  const links = [...steps.querySelectorAll("a")];
  const next = steps.querySelector(".forward");
  const previous = steps.querySelector(".back");
  let current = 0;
  function show(index, updateURL) {
    current = (index + frames.length) % frames.length;
    frames.forEach((f, i) => {
      f.hidden = i !== current;
      if (i === current) links[i].setAttribute("aria-current", "step");
      else links[i].removeAttribute("aria-current");
    });
    if (updateURL) history.replaceState(null, "", "#" + frames[current].id);
    next.textContent = current === frames.length - 1 ? "Play again ↺" : "Next frame →";
    previous.disabled = !current;
    if (previous.disabled && document.activeElement === previous) next.focus({preventScroll:true});
  }
  function followHash() {
    show(Math.max(0, frames.findIndex(f => "#" + f.id === location.hash)), false);
  }
  steps.hidden = false;
  next.addEventListener("click", () => show(current + 1, true));
  previous.addEventListener("click", () => show(current - 1, true));
  links.forEach((link, i) => link.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    show(i, true);
  }));
  steps.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show(current + (event.key === "ArrowRight" ? 1 : -1), true);
    if (links.includes(event.target)) links[current].focus({preventScroll:true});
  });
  window.addEventListener("hashchange", followHash);
  followHash();
})();
