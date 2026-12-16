import archive from "./data.js";
import {roles, supervise, votePasses, limits} from "./workflow.mjs";

const $ = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));
const titles = { designer: "Designer", gamer: "Gamer" };
const runNames = ["Original game", "Same pitch", "New pitch"];
const replayMs = 6800;
const replay = $("#replay");
const detail = $("#detail");
const content = $("#content");
const screen = $("#screen");
// The archived records supply observations. The same browser rules admit the
// work, bind votes to each build and decide which steps belong in the replay.
let runs;
try {
  runs = archive.runs.map(record => supervise(record));
} catch (error) {
  $(".compare").hidden = true;
  $(".takeaways").hidden = true;
  replay.textContent = "Replay stopped. The saved evidence did not pass the workflow checks.";
  throw error;
}
let run = 0;
const campaign = () => runs[run];
const stages = () => campaign().stages;
const indexOf = (record, id) => record.stages.findIndex(event => event.id === id);
let step = Math.max(0, indexOf(campaign(), "v2"));
let timer = null;
let paused = false;
const current = () => stages()[step];
const activeBuild = () => current().build;
const version = () => activeBuild()?.number;
const double = n => String(n).padStart(2, "0");
const duration = ms => Math.floor(ms / 60000) + "m " + double(Math.floor(ms / 1000) % 60) + "s";
const el = (tag, cls, value) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value !== undefined) node.textContent = value;
  return node;
};
const button = (label, cls, action) => {
  const item = el("button", cls, label);
  item.type = "button";
  item.addEventListener("click", action);
  return item;
};
function photo(file, alt, cls = "") {
  const img = el("img", cls);
  img.alt = alt;
  img.src = file;
  return img;
}
function choose(nodes, index) {
  [...nodes].forEach((node, i) => node.setAttribute("aria-pressed", String(i === index)));
}
function speech(role, words) {
  const block = el("figure", "speech");
  block.append(photo(role + ".svg", ""), el("figcaption", "", titles[role]),
    el("blockquote", "", "“" + words + "”"));
  return block;
}

// The headings are editorial summaries. Quotations, including the complete
// requests on the two revision tickets, come directly from archived decisions.
const scenes = [
  {
    pitch: ["Gravity slingshot concept", "Astra proposed a hedgehog that uses moving moons to gain speed and carry pollen between flowers."],
    v1: ["Trajectory preview", "The designer landed, but the dotted guide appeared to cross a moving plum. The gamer liked the speed and wanted to play again."],
    "ticket-5": ["Predicted moon positions", "The orchestrator attached both reviews to the ticket. A producer also requested a timed pollen bonus during flight."],
    v2: ["Incorrect aim indicator", "On course 25 the instructions said to aim left, but the game highlighted the right arrow. The designer requested a correction. The gamer had played other courses."],
    "ticket-6": ["Aim indicator after a retry", "The ticket linked both playtests to the same build. The developer had to keep the highlighted arrow in sync with the direction after every retry."],
    v3: ["Aim indicator corrected", "Both reviewers approved. In a separate check, switching between courses 20 and 25 exposed five conflicting hints in v2 and none in v3."],
  },
  {
    pitch: ["Second implementation", "I reused the approved pitch and Pippa’s portrait. A new Hyperplane project started with an empty code folder and built its own courses and controls."],
    v1: ["Dial direction", "The designer approved the physics. The gamer saw “Aim left” with a green marker on the right. The first adjustment appeared to move in the wrong direction."],
    "ticket-5": ["Moving aim marker", "The gamer asked for a marker that moved with the arrow input. The developer separated the current aim from the target."],
    v2: ["Unlabeled markers", "The gamer mistook the moving triangle for the target. Neither shape had a label. The designer approved, and the gamer requested a revision."],
    "ticket-6": ["Aim and target labels", "The ticket asked the developer to label both markers so players could tell which one moved on the first adjustment."],
    v3: ["Labeled controls", "The gamer could distinguish the moving marker from the target and correct the trajectory. Both reviewers approved the build."],
  },
  {
    pitch: ["Constellation concept", "I kept the title and character and asked Astra for another game design. Pippa’s path would trace a constellation between flowers."],
    v1: ["Launch prompt during flight", "Both reviewers saw “Release to fly” after takeoff. The gamer also requested instructions for recovering after a miss."],
    "ticket-5": ["Steering instructions", "The ticket asked for clearer jet controls, separate indicators and advice on the next attempt after a miss."],
    v2: ["Missing retry screen", "The gamer saw “Out of reach” and asked for advice. A separate check found a hint on the next screen. The recorder had stopped too soon."],
    "ticket-6": ["Retry advice and recording", "The developer revised the instructions. The supervisor changed the recorder so both reviewers could see the screen after a miss."],
    v3: ["Recorded retry instructions", "The new hint recommended a 7° launch, full charge and no jets. Both reviewers approved. A separate test followed the advice and landed."],
  },
];

function headline() {
  const {kind, id} = current();
  if (kind === "review") return [
    run === 1 ? "Original concept approvals" : "Independent concept reviews",
    run === 1 ? "The second run reused both approvals from the first concept review. The team built and playtested a new implementation." :
      "Two separate Codex sessions read the pitch. The designer assessed the mechanics. The gamer assessed the appeal of another attempt. Each approved a prototype and identified a risk to test."
  ];
  if (kind === "board") return ["Four development tickets", "The orchestrator assigned each task to a Codex worker. Hyperplane checked each handoff, then gave both reviewers the same Three.js build to play."];
  if (kind === "decision") return campaign().decision.action === "hold" ?
    ["Release on hold", "Both reviewers approved v3 for a demo. The automated pilot cleared the 20-minute target. We still had no independent evidence that 20 million distinct players would try the game in a year."] :
    ["Release criteria met", "The supervisor recorded its release decision."];
  return scenes[run][id];
}

function graph() {
  const {count:n, kind} = current();
  $("#board-count").textContent = n ? n + " tickets" : "Ticket board";
  for (const role of roles) {
    const node = $('[data-role="' + role + '"]');
    const yes = kind === "review" || (activeBuild() && votePasses(activeBuild(), role));
    const status = kind === "pitch" ? (role === "designer" ? "Controls" : "Replay value") :
      kind === "review" ? "Approved idea" : kind === "board" ? "Ready to test" :
      yes ? "Approved" : "Wants a fix";
    node.querySelector("b").textContent = status;
    node.dataset.vote = kind === "pitch" || kind === "board" ? "wait" : yes ? "yes" : "no";
    $("#pipe-" + role).dataset.vote = node.dataset.vote;
    node.setAttribute("aria-label", titles[role] + " · " + status + ". Inspect " +
      (version() ? "v" + version() + " playtest and prompt" : "concept review and prompt"));
  }
}

function pitchScreen() {
  const art = el("div", "pitch-art");
  const type = el("div");
  type.append(el("small", "", run === 1 ? "Original pitch" : "Astra 6.3 · low effort"),
    el("h3", "", "The Gravity Orchard"), el("blockquote", "", "“" + campaign().pitch.line + "”"));
  art.append(type, photo("./play/assets/pilot.png", "Pippa Thrum in a yellow flight suit and bubble helmet."));
  screen.replaceChildren(art);
}

function conceptScreen() {
  const reviews = el("div", "concept");
  reviews.append(el("p", "eyebrow", "Concept review criteria"));
  for (const r of roles) reviews.append(speech(r, campaign().pitch[r]));
  screen.replaceChildren(reviews);
}

function buildScreen() {
  const sheet = el("div", "task-list");
  sheet.append(el("p", "eyebrow", "Hyperplane board · First four tickets"));
  campaign().tickets.slice(0, current().count).forEach((t, i) => {
    const item = button("", "built", () => openBoard(i));
    item.append(el("small", "", double(i + 1)), el("span", "", t.title), el("strong", "", "✓ Done"));
    sheet.append(item);
  });
  screen.replaceChildren(sheet);
}

function fixScreen() {
  const build = activeBuild();
  const number = current().count;
  const ticket = campaign().tickets[number - 1];
  const sheet = el("div", "fix");
  const strip = el("div", "ticket-label");
  strip.append(el("p", "eyebrow", "Ticket " + double(number) + " · Revision"), el("span", "done", "✓ Done"));
  sheet.append(strip, el("h3", "", ticket.title));
  for (const role of roles) {
    if (build[role].changes.length) sheet.append(speech(role, build[role].changes[0]));
  }
  const link = button("Inspect ticket and checks ↗", "inspect", () => openBoard(number - 1));
  sheet.append(link);
  screen.replaceChildren(sheet);
}

function decisionScreen() {
  const {activeMs, courses, flights} = campaign().decision.timing;
  const sheet = el("div", "decision");
  sheet.append(el("p", "eyebrow", "Separate timed flight · Automated browser"));
  const value = el("strong", "", duration(activeMs));
  const track = el("div", "measure");
  track.style.setProperty("--time", Math.min(100, activeMs / (2 * limits.minMs) * 100) + "%");
  const n = el("div", "ticks");
  n.append(el("span", "", "0"), el("span", "", "20 min target"), el("span", "", "40 min"));
  sheet.append(value, track, n, el("p", "", flights + " successful deliveries across " + courses + " courses. Only active flight counted. Human playtime remains unmeasured."));
  const link = el("a", "inspect", "Play the original run’s v3 ↗");
  link.href = "./play/";
  sheet.append(link);
  screen.replaceChildren(sheet);
}

// Indexes pick the target for a camera zoom. The before/after photos are
// untouched images from matching courses in independent browser trials.
const shots = [
  {
    v1: [
      ["r1-v1-d1.jpg", "v1", "The guide crosses the plum’s current position.", 100, 54, 2.4],
      ["r1-v2-preview.jpg", "v2", "The outline predicts where the plum will be.", 94, 52, 1.8],
    ],
    v2: [
      ["r1-v2-d4.jpg", "v2", "The right arrow glows under a left prompt.", 41, 96, 2.7],
      ["r1-v3-d4.jpg", "v3", "The left arrow now matches the prompt.", 41, 96, 2.7],
    ],
  },
  {
    v1: [
      ["r2-v1-g2.jpg", "v1", "The green marker sits on the right despite the left prompt.", 50, 84, 2.1],
      ["r2-v2-g2.jpg", "v2", "The orange triangle now moves toward a fixed diamond.", 50, 84, 2.1],
    ],
    v2: [
      ["r2-v2-g2.jpg", "v2", "The triangle and diamond have no labels.", 50, 84, 2.1],
      ["r2-v3-g2.jpg", "v3", "The two markers read “Your aim” and “Target.”", 50, 84, 2.1],
    ],
  },
  {
    v1: [
      ["r3-v1-g2.jpg", "v1", "The game offers to launch while Pippa is already flying.", 50, 96, 2],
      ["r3-v2-steer.jpg", "v2", "The label says “Tap to steer” and shows two jets.", 50, 96, 2],
    ],
    v2: [
      ["r3-v2-g2.jpg", "v2 miss", "The last frame the gamer saw just says “Out of reach.”", 50, 32, 2.1],
      ["r3-v2-diagnostic.jpg", "v2 retry", "A later test caught this hint. The gamer never saw this frame.", 50, 32, 1.85],
      ["r3-v3-g2.jpg", "v3 retry", "The reviewer now sees the retry instructions.", 50, 32, 1.85],
    ],
  },
];

// Only the first campaign's final build ships as a playable game.
function practiceURL(flight,build) {
  return "./play/?practice=" + flight.course + "-" + flight.hop + "#run-1-" + build.name;
}

function flightScreen() {
  const build = activeBuild();
  const [role, number] = build.focus;
  const flight = build[role].flights[number - 1];
  if (run === 0) {
    const practice = $("#practice");
    practice.href = practiceURL(flight,build);
    practice.textContent = "Practice course " + flight.course + " in v3 ↗";
    practice.hidden = false;
  }
  const approved = build.decision.action !== "revise";
  const pair = approved ? campaign().builds[build.number - 2] : build;
  const frames = shots[run][pair.name];
  const figure = el("figure", "playback");
  const zoom = button("", "zoom", () => {
    if (timer !== null) stop(true);
    zoom.setAttribute("aria-pressed", String(zoom.getAttribute("aria-pressed") !== "true"));
  });
  const image = el("img");
  const magnify = el("span", "magnify");
  magnify.setAttribute("aria-hidden", "true");
  zoom.append(image, magnify);
  zoom.setAttribute("aria-pressed", "false");
  zoom.setAttribute("aria-label", "Magnify the detail in the game frame");
  const caption = el("figcaption");
  const label = el("div", "photo-label");
  const who = el("b");
  const detail = el("span");
  label.setAttribute("aria-live", "polite");
  label.append(who, detail);
  const buttons = el("div", "switch");
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-label", "Compare recorded frames before and after the change");
  function paint(index) {
    const [file, version, desc, x, y, scale] = frames[index];
    image.style.transformOrigin = x + "% " + y + "%";
    image.style.setProperty("--zoom", scale);
    image.src = "media/frames/" + file;
    image.alt = version + " · " + flight.name + ". " + desc;
    who.textContent = (file.includes("diagnostic") ? "Separate test" : titles[role]) +
      " · " + flight.name + " · " + version;
    detail.textContent = desc;
    choose(buttons.children, index);
  }
  frames.forEach((f, index) => {
    const label = frames.length === 2 ? (index ? "After" : "Before") : f[1];
    const tab = button(label, "", () => { if (timer !== null) stop(true); paint(index); });
    tab.setAttribute("aria-label", label + (frames.length === 2 ? " · " + f[1] : ""));
    buttons.append(tab);
  });
  paint(approved ? frames.length - 1 : 0);
  caption.append(label, buttons);
  figure.append(zoom, caption);
  screen.replaceChildren(figure);
}

const display = {
  pitch:pitchScreen, review:conceptScreen, board:buildScreen,
  ticket:fixScreen, test:flightScreen, decision:decisionScreen
};
function nextAction(next) {
  if (!next) return "Compare all three runs ↓";
  if (next.kind === "ticket") return "Open ticket " + next.count + " →";
  if (next.kind === "test") return (current().kind === "board" ? "View playtests for " : "Test the fix in ") + next.build.name + " →";
  return {review:"Read both reviews", board:"View development tickets", decision:"Check release criteria"}[next.kind] + " →";
}

// Each button still represents one recorded step. Place revision tickets
// between the playtest that prompted them and the build that followed.
function stageButton(stage, i) {
  const {kind, build} = stage;
  const node = button("", "step-" + kind, () => navigate(i));
  const label = (title, hint) => {
    node.append(el("b", "", title));
    if (hint) node.append(el("small", "", hint));
  };
  let action;
  if (kind === "pitch") {
    label(run === 1 ? "Same pitch" : "New pitch", "Astra 6.3");
    action = run === 1 ? "Read the original pitch reused in this run" : "Read Astra’s game idea";
  } else if (kind === "review") {
    for (const role of roles) {
      const branch = el("span", "branch");
      branch.append(el("b", "", titles[role]), el("small", "", role === "designer" ? "Controls" : "Replay value"));
      node.append(branch);
    }
    action = "Read the two independent concept reviews";
  } else if (kind === "board") {
    label("Board", stage.count + " tickets");
    action = "See the orchestrator’s first build assignments";
  } else if (kind === "test") {
    const both = votePasses(build, "both");
    node.style.gridColumn = (2 * build.number - 1) + " / span 2";
    label("Test " + build.name);
    if (both) node.append(el("span", "agreed", "✓"));
    const dissent = roles.filter(role => !votePasses(build, role));
    action = both ? "Both reviewers approved the demo" :
      (dissent.length === 2 ? "Both reviewers" : "The " + dissent[0]) + " requested changes after playing in the browser";
  } else if (kind === "ticket") {
    node.style.gridColumn = (2 * build.number) + " / span 2";
    label("Ticket " + stage.count);
    action = "Review the fixes requested after " + build.name;
  } else {
    label("Release", campaign().decision.action === "hold" ? "On hold" : "Approved");
    action = "Check the separate playtime and audience requirements";
  }
  const name = [...node.querySelectorAll("b, small")].map(c => c.textContent).join(" ");
  node.setAttribute("aria-label", "Step " + (i + 1) + " · " + name + ". " + action);
  node.title = action;
  return node;
}

function timeline() {
  const rail = $("#timeline");
  if (rail.dataset.run === String(run)) return;
  rail.dataset.run = String(run);
  const tests = el("div", "test-loop");
  tests.style.setProperty("--columns", 2 * campaign().builds.length);
  const steps = [];
  stages().forEach((stage, i) => {
    const node = stageButton(stage, i);
    if (stage.kind === "test" || stage.kind === "ticket") {
      if (!tests.childElementCount) steps.push(tests);
      tests.append(node);
    } else {
      steps.push(node);
    }
  });
  rail.replaceChildren();
  for (const item of steps) {
    if (rail.childElementCount) {
      const line = el("span", "wire");
      line.setAttribute("aria-hidden", "true");
      rail.append(line);
    }
    rail.append(item);
  }
}
function render() {
  timeline();
  const [title, copy] = headline();
  $("#story-title").textContent = title;
  $("#story-copy").textContent = copy;
  $("#counter").textContent = double(step + 1) + " / " + double(stages().length);
  $("#prev").disabled = step === 0;
  $("#next").disabled = !stages()[step + 1];
  $("#forward").textContent = nextAction(stages()[step + 1]);
  $("#run").value = String(run);
  all("#timeline button").forEach((b, i) => {
    if (i === step) b.setAttribute("aria-current", "step");
    else b.removeAttribute("aria-current");
  });
  graph();
  $("#practice").hidden = true;
  display[current().kind]();
}

function syncURL() {
  history.replaceState(null, "", "#run-" + (run + 1) + "-" + current().id);
}
function readURL() {
  const match = /^#run-(\d+)-([a-z0-9-]+)$/.exec(location.hash);
  const target = match ? Number(match[1]) - 1 : -1;
  if (runs[target] && indexOf(runs[target], match[2]) >= 0) {
    run = target;
    step = indexOf(campaign(), match[2]);
    render();
    replay.scrollIntoView({block:"start"});
    return true;
  }
  return false;
}
function stop(pause = false) {
  clearTimeout(timer);
  timer = null;
  paused = pause;
  $("#start span").textContent = paused ? "Resume" : "Replay from start";
  replay.classList.remove("playing");
}
function navigate(target, newRun = run) {
  stop();
  run = newRun;
  step = Math.max(0, Math.min(target, stages().length - 1));
  render();
  syncURL();
}
function autoplay(target) {
  navigate(target);
  if (!stages()[step + 1]) return;
  replay.classList.add("playing");
  $("#start span").textContent = "Pause";
  timer = window.setTimeout(() => autoplay(step + 1), replayMs);
}

function showModal(title, ...nodes) {
  if (timer !== null) stop(true);
  $("#detail-title").textContent = title;
  content.replaceChildren(...nodes);
  detail.classList.remove("movie");
  detail.showModal();
  detail.scrollTop = 0;
}
function openFilm() {
  const film = el("video");
  film.controls = true;
  film.playsInline = true;
  film.poster = "./media/poster.png";
  film.src = "./media/hyperplane.mp4";
  const captions = el("track");
  captions.default = true;
  captions.kind = "captions";
  captions.srclang = "en";
  captions.label = "English";
  captions.src = "./media/hyperplane.vtt";
  film.append(captions);
  showModal("The Gravity Orchard · 1:36", film);
  detail.classList.add("movie");
  film.play().catch(() => { /* Keep the native play button available. */ });
}
function openRole(role) {
  const name = titles[role];
  const build = activeBuild();
  const concept = !version();
  const title = name + (concept ? " · Concept review" : " · Playtest v" + version());
  const prompt = el("section", "role-prompt");
  const promptLabel = el("h3", "eyebrow", concept ? "Concept prompt" : "Playtest role prompt");
  prompt.append(promptLabel, speech(role, archive.roles[role][concept ? "concept" : "play"]));
  if (concept) {
    const summary = el("section", "response");
    summary.append(el("h3", "", "Approved for a prototype"), el("blockquote", "", "“" + campaign().pitch[role] + "”"));
    const note = el("p", "caption", "Each role read only the pitch. The reviewers had not played yet.");
    showModal(title, prompt, summary, note);
    return;
  }
  const player = build[role];
  const report = el("section", "response");
  report.append(el("h3", "", votePasses(build, role) ? "Approved" : "Requested changes"),
    el("blockquote", "", "“" + player.summary + "”"));
  if (player.changes.length) {
    const issues = el("ul");
    for (const change of player.changes) issues.append(el("li", "", change));
    report.append(issues);
  }
  const trials = el("section", "trials");
  const head = el("div", "trial-head");
  const tabs = el("div", "switch");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Recorded flight");
  head.append(el("h3", "", "Four flights"), tabs);
  const preview = el("figure");
  const text = el("figcaption");
  const frame = el("img");
  preview.append(frame, text);
  const intent = el("blockquote");
  const observation = el("blockquote");
  const inputs = el("p", "input-summary");
  const practice = el("a", "forward", "Practice this hop in v3 ↗");
  function pick(i) {
    const f = player.flights[i];
    if (run === 0) practice.href = practiceURL(f,build);
    choose(tabs.children, i);
    frame.src = "media/frames/" + f.shot;
    frame.alt = f.name + " · " + f.moment + ", " + name.toLowerCase() + " flight " + (i + 1);
    const action = f.steer === "coast" ? "Coasted" : "Steered " + (f.steer === "ArrowLeft" ? "left" : "right") + " for " + f.ms + " ms";
    text.textContent = "Course " + f.course + " · " + f.name + " · Hop " + f.hop + " · " + (f.outcome === "bloom" ? "Landed" : "Missed") + " in " + f.seconds + " s";
    intent.textContent = "“" + f.intent + "”";
    observation.textContent = "“" + f.inFlight + "”";
    inputs.textContent = "Launched at " + f.angle + "° with " + f.charge + "% power. " + action + ".";
  }
  player.flights.forEach((f, i) => {
    const tab = button(String(i + 1), "", () => pick(i));
    tab.setAttribute("aria-label", "Flight " + (i + 1) + " · " + f.name);
    tabs.append(tab);
  });
  trials.append(head, preview, el("p", "eyebrow", name + "’s plan"), intent,
    el("p", "eyebrow", "In-flight observation"), observation, inputs);
  if (run === 0) trials.append(practice);
  pick(build.focus[0] === role ? build.focus[1] - 1 : 0);
  const foot = el("p", "caption", "Codex chose the launch and a mid-flight action. The browser paused while it decided. Both roles played build " + build.sha + " in separate sessions.");
  showModal(title, prompt, report, trials, foot);
}

function openBoard(ticketIndex = Math.max(current().count - 1, 0)) {
  const list = el("div", "board-list");
  const info = el("section", "ticket");
  const note = el("p", "caption", "Pick a ticket and a time to see the saved board. Times are UTC on 15 December 2026. Later tickets appear in grey.");
  const tickets = campaign().tickets;
  const legend = {todo:"Queued", in_progress:"Working", review:"Review", done:"✓ Done"};
  const states = el("div", "times");
  states.setAttribute("role", "group");
  let selected = ticketIndex;
  let timeIndex = 2;
  const rows = tickets.map((ticket, i) => {
    const node = button("", "board-row", () => select(i));
    node.append(el("span", "", double(i + 1)), el("span", "", ticket.title), el("b"));
    return node;
  });
  list.append(...rows);
  function snapshot(phase) {
    timeIndex = phase;
    const ticket = tickets[selected];
    rows.forEach((row, i) => {
      const value = ticket.views[phase][i];
      row.dataset.state = value || "later";
      row.querySelector("b").textContent = legend[value] || "Later";
    });
    choose(states.children, phase);
  }
  ["In progress", "In review", "Done"].forEach((label, i) => {
    const item = button("", "", () => snapshot(i));
    item.append(el("span", "", label), el("time"));
    states.append(item);
  });
  function select(index) {
    selected = index;
    const ticket = tickets[index];
    states.setAttribute("aria-label", "View board at a stage of ticket " + (index + 1));
    ticket.moves.forEach(([,time], i) => {
      states.children[i].querySelector("time").textContent = time;
    });
    snapshot(timeIndex);
    const details = el("p", "caption", "Ticket ID " + ticket.id);
    info.replaceChildren(el("h3", "", "Ticket " + double(index + 1)), el("h4", "", "Checks before handoff"));
    const checks = el("ul");
    for (const ok of ticket.inspection.checks) checks.append(el("li", "", ok));
    info.append(checks);
    if (ticket.basedOn) {
      const build = campaign().builds.find(candidate => candidate.sha === ticket.basedOn);
      info.append(el("h4", "", "Changes requested after " + build.name));
      for (const r of roles) {
        for (const change of build[r].changes) info.append(speech(r, change));
      }
      if (build.number === 1) info.append(el("p", "", "The producer also requested a timed pollen bonus. The plan required at least one revision even if both roles approved the prototype."));
    }
    if (ticket.observedDuring) info.append(el("p", "", "The supervisor accepted this ticket manually after checking the seven tests. The next saved board shows that approval time with ticket 2 already under way."));
    if (index === 1 && run === 2) info.append(el("p", "", "The supervisor restarted an interrupted ticket. Times show the successful attempt."));
    info.append(details);
    choose(list.children, index);
  }
  select(ticketIndex);
  showModal("Ticket board · Run " + (run + 1), note, states, list, info);
}

function compare(rule) {
  const table = el("table");
  const names = el("tr");
  const versions = [...new Set(runs.flatMap(r => r.builds.map(b => b.name)))];
  for (const name of ["Run", ...versions]) {
    const th = el("th", "", name);
    th.scope = "col";
    names.append(th);
  }
  const head = el("thead");
  head.append(names);
  table.append(head);
  const body = el("tbody");
  let passes = 0, total = 0;
  runs.forEach((r, i) => {
    const row = el("tr");
    const name = el("th", "", runNames[i]);
    name.scope = "row";
    row.append(name);
    for (const name of versions) {
      const build = r.builds.find(b => b.name === name);
      const cell = el("td");
      row.append(cell);
      if (!build) continue;
      total++;
      const ok = votePasses(build, rule);
      if (ok) passes++;
      const changed = ok && !votePasses(build, "both");
      const open = button(changed ? "New pass" : ok ? "Pass" : "Fix", changed ? "changed" : ok ? "yes" : "no", () => {
        navigate(indexOf(r, build.name), i);
        $("#run").focus({preventScroll:true});
        replay.scrollIntoView({block:"start"});
      });
      open.setAttribute("aria-label", runNames[i] + ", " + name + ", " + open.textContent + ". Show recorded votes.");
      cell.append(open);
    }
    body.append(row);
  });
  table.append(body);
  $("#matrix").replaceChildren(table);
  $("#score").textContent = passes + " / " + total;
  $("#insight").textContent = {
    both:"builds had both approvals. Each run required two rounds of fixes.",
    designer:"builds had the designer’s approval. The gamer requested fixes on three of those builds, including labels on the dial.",
    gamer:"builds had the gamer’s approval. The designer requested fixes on two of those builds, including a correction to the arrow.",
  }[rule];
  for (const b of all("[data-rule]")) b.setAttribute("aria-pressed", String(rule === b.dataset.rule));
}

$("#run").addEventListener("change", e => {
  const target = Number(e.target.value);
  navigate(indexOf(runs[target], current().id), target);
});
$("#prev").addEventListener("click", () => navigate(step - 1));
$("#next").addEventListener("click", () => navigate(step + 1));
$("#start").addEventListener("click", () => {
  if (timer !== null) stop(true);
  else {
    autoplay(paused ? step : 0);
    const bottom = $(".desk").getBoundingClientRect().bottom;
    if (bottom > innerHeight || replay.getBoundingClientRect().top < 0) replay.scrollIntoView({block:"start"});
  }
});
$("#forward").addEventListener("click", () => {
  if (!stages()[step + 1]) {
    $('[data-rule="both"]').focus({preventScroll: true});
    $(".compare").scrollIntoView();
  } else {
    navigate(step + 1);
    if (replay.getBoundingClientRect().top < 0 || $(".desk").getBoundingClientRect().bottom > innerHeight) {
      replay.scrollIntoView({block:"start"});
    }
  }
});
$("#board").addEventListener("click", () => openBoard());
$("#film").addEventListener("click", openFilm);
$("#close").addEventListener("click", () => detail.close());
detail.addEventListener("close", () => {
  if (detail.open) return;
  const film = content.querySelector("video");
  if (film) {
    film.pause();
    film.removeAttribute("src");
    film.load();
  }
  content.replaceChildren();
});
detail.addEventListener("click", event => {
  if (event.target !== detail) return;
  const box = detail.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) detail.close();
});
for (const b of all("[data-role]")) b.addEventListener("click", () => openRole(b.dataset.role));
for (const b of all("[data-rule]")) b.addEventListener("click", () => compare(b.dataset.rule));
replay.addEventListener("keydown", e => {
  if (e.target.closest("select") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const selected = e.target.closest("#timeline button");
  if (selected && ["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) {
    e.preventDefault();
    const buttons = all("#timeline button");
    const index = buttons.indexOf(selected);
    navigate({ArrowLeft:index - 1, ArrowRight:index + 1, Home:0, End:buttons.length - 1}[e.key]);
    $("#timeline button[aria-current]").focus();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && timer !== null) stop(true);
});
window.addEventListener("hashchange", () => { stop(); readURL(); });
compare("both");
if (!readURL()) render();
