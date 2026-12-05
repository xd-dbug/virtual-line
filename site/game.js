// "Punch the ticket": a tap-on-time game for the waiting screen. A circle appears with a ring closing in
// on it; tap the circle as the ring meets its edge. Endless and speeding up, until three misses.
// join.js calls game.show(true) while you're waiting and game.show(false) on your turn, so the game
// never sits on top of "It's your turn!".
const game = (() => {
  const panel = document.getElementById("game");
  const canvas = document.getElementById("game-canvas");
  const soundButton = document.getElementById("game-sound");
  const ctx = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();  // the page's palette, from style.css
  const FONT = color("--font");  // the page's font too, so the game matches the rest of the ticket
  const BEST_KEY = "virtual-line:game-best";
  const MUTE_KEY = "virtual-line:game-muted";

  const RADIUS = 28;               // 56 px across: bigger than a fingertip
  const PERFECT = 70, GOOD = 150;  // ms either side of the moment the ring closes
  const LIVES = 3;

  let state = "ready";  // ready | playing | over
  let circles = [];     // { x, y, hitAt }: hitAt is when its ring closes, in game time
  let effects = [];     // { x, y, text, at, hole }: labels and punch marks that fade out
  let clock = 0;        // game time in ms; only moves while frames are drawn, so a hidden tab pauses it
  let nextHit = 0, score = 0, combo = 0, misses = 0;
  let frame = null, lastFrame = 0;
  let overAt = 0;  // when the last game ended (performance.now), so a frantic last tap doesn't restart it
  let best = Number(localStorage.getItem(BEST_KEY)) || 0;
  let muted = localStorage.getItem(MUTE_KEY) === "1";

  // Faster as your score climbs: less warning before each ring closes, and less time between circles
  const approachMs = () => Math.max(600, 1300 - score * 10);
  const beatMs = () => Math.max(380, 800 - score * 6);

  const width = () => canvas.clientWidth;
  const height = () => canvas.clientHeight;

  function sound(frequency, volume, length = 0.15) {
    if (!muted) alerts.tone([[frequency, 0]], volume, length);
  }

  // Match the canvas to its on-screen size, at the screen's pixel density so circles stay sharp
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width() * dpr);
    canvas.height = Math.round(height() * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function start() {
    alerts.unlockSound();
    state = "playing";
    circles = [];
    effects = [];
    clock = 0;
    nextHit = 900;  // a short breath before the first circle closes
    score = combo = misses = 0;
    run();
  }

  function finish() {
    state = "over";
    overAt = performance.now();
    circles = [];
    if (score > best) {
      best = score;
      localStorage.setItem(BEST_KEY, String(best));
    }
  }

  // A random spot that isn't on top of a circle already showing
  function spawn() {
    const pad = RADIUS + 8, top = 36;  // keep clear of the score line
    let x, y;
    for (let tries = 0; tries < 12; tries++) {
      x = pad + Math.random() * (width() - 2 * pad);
      y = top + pad + Math.random() * (height() - top - 2 * pad);
      if (circles.every((c) => Math.hypot(c.x - x, c.y - y) > RADIUS * 3)) break;
    }
    circles.push({ x, y, hitAt: nextHit });
    nextHit += beatMs();
  }

  function judge(circle, label, points) {
    circles = circles.filter((c) => c !== circle);
    effects.push({ x: circle.x, y: circle.y, text: label, at: clock, hole: points > 0 });
    if (points > 0) {
      score += points;
      combo++;
      sound(points === 2 ? 880 : 660, 0.2);
      return;
    }
    combo = 0;
    misses++;
    sound(196, 0.25, 0.25);
    navigator.vibrate?.(40);
    if (misses >= LIVES) finish();
  }

  // One game-time step: show circles as their approach begins, tick on the beat, expire late ones
  function step() {
    while (clock >= nextHit - approachMs()) spawn();
    for (const c of [...circles]) {
      if (!c.ticked && clock >= c.hitAt) {
        c.ticked = true;
        sound(1320, 0.04, 0.05);  // a soft metronome tick as each ring closes
      }
      if (clock > c.hitAt + GOOD) judge(c, "Miss", 0);
      if (state !== "playing") return;
    }
  }

  function onTap(event) {
    event.preventDefault();
    if (state === "over" && performance.now() - overAt < 800) return;
    if (state !== "playing") return start();
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    // The earliest circle under the finger (a little bigger than drawn, to forgive fat fingers)
    const target = circles
      .filter((c) => Math.hypot(c.x - x, c.y - y) <= RADIUS * 1.3)
      .sort((a, b) => a.hitAt - b.hitAt)[0];
    if (!target) return;  // a tap on empty space doesn't count either way
    const off = Math.abs(clock - target.hitAt);
    if (off <= PERFECT) judge(target, "Perfect", 2);
    else if (off <= GOOD) judge(target, "Good", 1);
    else judge(target, "Early", 0);  // too soon: no mashing your way through
  }

  // ---------- Drawing ----------
  function text(str, x, y, size, fill, align = "center") {
    ctx.font = `bold ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.fillStyle = fill;
    ctx.fillText(str, x, y);
  }

  function drawCircle(c) {
    const approach = approachMs();
    const left = c.hitAt - clock;                                   // ms until the ring closes
    ctx.globalAlpha = Math.min(1, (approach - left) / 200);         // fade in over 0.2 s
    ctx.fillStyle = color("--yellow");
    ctx.beginPath(); ctx.arc(c.x, c.y, RADIUS, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = color("--ink"); ctx.lineWidth = 3;            // the "punch here" mark
    ctx.beginPath(); ctx.arc(c.x, c.y, RADIUS * 0.55, 0, Math.PI * 2); ctx.stroke();
    const ring = RADIUS * (1 + 1.6 * Math.max(0, left / approach)); // closes in to the edge
    ctx.strokeStyle = color("--panel"); ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(c.x, c.y, ring, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawEffect(e) {
    const age = (clock - e.at) / 600;  // 0 → 1 over 0.6 s
    ctx.globalAlpha = 1 - age;
    if (e.hole) {  // a punched hole that fades out
      ctx.fillStyle = color("--ink");      // the dark screen showing through the hole
      ctx.strokeStyle = color("--yellow");
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(e.x, e.y, RADIUS * 0.55, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    text(e.text, e.x, e.y - RADIUS - 6 - age * 16, 16, e.text === "Perfect" ? color("--yellow") : color("--panel"));
    ctx.globalAlpha = 1;
  }

  function drawHud() {
    text(`Score ${score}`, 10, 24, 16, color("--panel"), "left");
    const scoreWidth = ctx.measureText(`Score ${score}`).width;
    if (combo > 1) text(`×${combo}`, 22 + scoreWidth, 24, 16, color("--yellow"), "left");
    for (let i = 0; i < LIVES; i++) {  // lives: filled while you still have them
      ctx.beginPath(); ctx.arc(width() - 16 - i * 20, 18, 7, 0, Math.PI * 2);
      ctx.fillStyle = i < LIVES - misses ? color("--yellow") : color("--ink");
      ctx.strokeStyle = color("--yellow"); ctx.lineWidth = 2;
      ctx.fill(); ctx.stroke();
    }
  }

  function drawCard(lines) {  // the start and game-over screens: a yellow title, then white text
    const mid = height() / 2 - (lines.length - 1) * 14;
    lines.forEach(([str, size], i) => text(str, width() / 2, mid + i * 28, size, color(i ? "--panel" : "--yellow")));
  }

  function draw() {
    ctx.clearRect(0, 0, width(), height());
    ctx.fillStyle = color("--ink");  // a dark screen, so yellow tickets and white rings stand out
    ctx.fillRect(0, 0, width(), height());
    effects = effects.filter((e) => clock - e.at < 600);
    if (state === "ready") {
      drawCard([["Punch the ticket", 22], ["Tap each circle as its ring closes in.", 14],
        [best ? `Best: ${best} · Tap to start` : "Tap to start", 14]]);
      return;
    }
    circles.forEach(drawCircle);
    effects.forEach(drawEffect);
    drawHud();
    if (state === "over") {
      drawCard([["Out of punches!", 22], [`Score ${score} · Best ${best}`, 16], ["Tap to play again", 14]]);
    }
  }

  // Frames run only while there's something moving, so an idle start screen costs no battery
  function run() {
    if (frame) return;
    lastFrame = performance.now();
    const loop = (now) => {
      // Capped, so frames stopping (tab hidden, screen off) pauses the game instead of missing everything
      const dt = Math.min(now - lastFrame, 50);
      lastFrame = now;
      clock += dt;  // after a game ends this keeps going briefly, so the last labels can fade out
      if (state === "playing") step();
      draw();
      frame = state === "playing" || effects.length ? requestAnimationFrame(loop) : null;
    };
    frame = requestAnimationFrame(loop);
  }

  function renderSoundButton() {
    soundButton.textContent = muted ? "Game sound: off" : "Game sound: on";
    soundButton.setAttribute("aria-pressed", String(!muted));
  }

  canvas.addEventListener("pointerdown", onTap);
  soundButton.addEventListener("click", () => {
    muted = !muted;
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
    renderSoundButton();
  });
  window.addEventListener("resize", () => panel.hidden || resize());
  // A canvas doesn't redraw itself when a web font arrives, so load the bold face now and redraw once it's in
  document.fonts?.load(`bold 16px ${FONT}`).then(() => panel.hidden || draw());
  renderSoundButton();

  return {
    // Called on every render; only acts when visibility actually changes
    show(visible) {
      if (visible === !panel.hidden) return;
      panel.hidden = !visible;
      if (visible) return resize();
      if (state === "playing") finish();  // your turn came mid-game: keep the score, clear the board
      state = "ready";
    },
  };
})();
