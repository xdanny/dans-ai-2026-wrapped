// Paths start at this module, so the same site works at / or /owner/project/.
const base = new URL("../", import.meta.url);
const header = document.querySelector("header[data-nav]");
function link(path, label, name) {
  const a = document.createElement("a");
  a.href = new URL(path, base);
  a.textContent = label;
  if (name && name === header.dataset.nav) a.setAttribute("aria-current", "page");
  return a;
}
if (header) {
  const main = document.querySelector("main");
  if (main) {
    main.id ||= "main";
    const skip = document.createElement("a");
    skip.href = "#" + main.id;
    skip.className = "field-skip";
    skip.textContent = "Skip to content";
    header.prepend(skip);
  }
  header.classList.add("field-nav");
  const shell = document.createElement("div");
  shell.className = "field-row";
  const logo = link("./", "", "home");
  logo.className = "field-logo";
  logo.setAttribute("aria-label", "Dan’s AI 2026 wrapped, home");
  const image = new Image(37, 37);
  image.alt = "";
  image.src = new URL("mark.svg", import.meta.url);
  const title = document.createElement("span");
  title.textContent = "Dan’s AI";
  const year = document.createElement("span");
  year.className = "field-year";
  year.textContent = " 2026";
  title.append(year);
  logo.append(image, title);
  const nav = document.createElement("nav");
  nav.className = "field-links";
  nav.setAttribute("aria-label", "Experiments");
  nav.append(link("01-skill-distillation/", "Skill distillation", "transfer"), link("02-fine-tuning/", "Post-training", "training"),
             link("03-hyperplane/", "Hyperplane", "workflows"));
  const actions = document.createElement("nav");
  actions.className = "field-shortcuts";
  actions.setAttribute("aria-label", "Try it");
  for (const [name, text, glyph] of [["sql", "Run SQL", ">_"], ["play", "Play game", "▶"]]) {
    const a = link(name === "sql" ? "01-skill-distillation/sql/" : "03-hyperplane/play/", text, name);
    const icon = document.createElement("span");
    icon.className = "field-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = glyph;
    a.prepend(icon);
    actions.append(a);
  }
  shell.append(logo, nav, actions);
  header.append(shell);
  if (!document.querySelector("link[rel=icon]")) {
    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.href = image.src;
    document.head.append(icon);
  }
}
