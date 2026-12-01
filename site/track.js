// The line drawn as a row: whoever is being served on the left, a dot for each person ahead of you,
// then you. Dots are keyed by ticket number, so when the line moves they slide along instead of being
// redrawn, and your tag visibly gets closer to the front. join.js calls track.render() while you wait.
const track = (() => {
  const box = document.getElementById("track");
  const desk = box.querySelector(".desk");
  const you = box.querySelector(".you");
  const dots = new Map();  // ticket number → its dot

  // px, matching style.css: the desk's radius, half the "You" tag's width, and the space between things
  const DESK = 10, YOU = 22, GAP = 10;

  // ahead: ticket numbers in front of you, front first. startAhead: how many were ahead when you joined.
  // serving: someone is at the front right now (the desk is filled in).
  function render({ ahead, nowServing, serving, startAhead }) {
    const width = box.clientWidth;
    const at = (x) => `${(x / width) * 100}%`;  // percent, so turning the phone keeps the layout
    desk.style.left = at(DESK);
    desk.classList.toggle("busy", serving);

    // You start at the far end (partway along if the line was short) and move toward the front
    const nearest = DESK * 2 + GAP + YOU;  // where "You" sits when you're next
    const farthest = width - YOU;
    const youAt = nearest + (farthest - nearest) * Math.min(1, ahead.length / Math.max(startAhead, 5));
    you.style.left = at(youAt);

    // The people ahead share the space between the desk and you evenly; a long line makes smaller dots
    const from = DESK * 2 + GAP, to = youAt - YOU - GAP;
    const spacing = (to - from) / Math.max(ahead.length, 1);
    box.style.setProperty("--dot", `${Math.max(4, Math.min(12, spacing * 0.7))}px`);
    ahead.forEach((ticket, i) => {
      let dot = dots.get(ticket);
      if (!dot) {  // first render, or someone you haven't seen yet: appears in place, no slide
        dot = box.appendChild(document.createElement("span"));
        dot.className = "dot";
        dots.set(ticket, dot);
      }
      dot.style.left = at(from + spacing * (i + 0.5));
    });

    // No longer ahead of you: someone called up slides into the desk, someone who left fades where they stood
    for (const [ticket, dot] of dots) {
      if (ahead.includes(ticket)) continue;
      dots.delete(ticket);
      if (ticket <= nowServing) dot.style.left = at(DESK);
      dot.classList.add("gone");
      setTimeout(() => dot.remove(), 700);  // after the 0.6 s transition in style.css
    }
  }

  return { render };
})();
