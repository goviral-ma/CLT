// Project a pair of particle strands into the plane, with depth controlling brightness.
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
ctx.translate(700, 700);
ctx.rotate(0.53);
let seed = 73;
function random() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
function scatter() {
  return (random() + random() + random() - 1.5) * 2;
}
ctx.globalCompositeOperation = "lighter";
function dot(x, y, size, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillRect(x, y, size, size);
}
ctx.fillStyle = "#71eaca";
for (let j = 0; j < 9000; j++) {
  const x = scatter() * 258,
    y = scatter() * 360;
  dot(
    x,
    y,
    random() * 3,
    random() * 0.55 * Math.max(0, 1 - Math.hypot(x, y) / 710),
  );
}
for (let y = -770; y <= 770; y++) {
  const angle = y / 129 + 0.28;
  const fade = Math.max(0, Math.min(1, (728 - Math.abs(y)) / 265));
  const radius = 194 + 13 * Math.cos(y / 160);
  const x = Math.cos(angle) * radius;
  if (y % 24 === 0) {
    ctx.fillStyle = "#71edcc";
    for (let j = 0; j < 230; j++) {
      dot(
        x * scatter() * 0.04 + x * (random() * 2 - 1),
        y + scatter() * 1.6,
        2.3,
        fade * 0.25,
      );
    }
  }
  for (const sign of [-1, 1]) {
    const depth = sign * Math.sin(angle);
    ctx.fillStyle = depth < -0.3 ? "#37beae" : "#81ffce";
    for (let k = 0; k < 57; k++) {
      const width = k < 32 ? 17 : k < 47 ? 42 : 96;
      const size = random() ** 3 * (3.7 + depth) + 0.7;
      dot(
        x * sign + scatter() * width,
        y + scatter() * width * 0.68,
        size,
        fade * (0.46 + depth * 0.25) * random(),
      );
    }
  }
}

const budget = document.querySelector("#budget");
function compareRules() {
  const available = budget.valueAsNumber;
  document.querySelector("#amount").textContent = available;
  const cells = [];
  let count = 0;
  for (let b = 10; b >= 0; b--) {
    for (let a = 0; a <= 10; a++) {
      const cell = document.createElement("span");
      if (a + b <= available) cell.className = "joint";
      else if (Math.max(a,b) <= available) {
        cell.className = "separate";
        count++;
      }
      if (a === 7 && b === 6) cell.classList.add("marked");
      cell.title = 'A = ' + a + ', B = ' + b;
      cells.push(cell);
    }
  }
  document.querySelector(".matrix").replaceChildren(...cells);
  const outcome = available < 7 ? "Both reject" : available < 13 ? "Only separate checks allow" : "Both allow";
  document.querySelector("#result").textContent =
    count + " of 121 pairs disagree. " + outcome + " (7, 6).";
}
budget.addEventListener("input", compareRules);
compareRules();

const copy = document.querySelector("#copy");
copy.onclick = async () => {
  const commands = document.querySelector("#commands");
  try {
    await navigator.clipboard.writeText(commands.textContent);
    copy.textContent = "Copied";
  } catch {
    window.getSelection().selectAllChildren(commands);
    copy.textContent = "Selected";
  }
  setTimeout(() => (copy.textContent = "Copy"), 2000);
};

// A source-only checkout can still serve the page without a binary.
const mac = document.querySelector("#mac");
fetch(mac.querySelector("a").href, { method: "HEAD" })
  .then((response) => {
    mac.hidden = !response.ok;
  })
  .catch(() => {
    mac.hidden = true;
  });

// Same elapsed time, either one step at r=3/5 or two at r=3/10.
// Integer tenths keep the illustrated temperatures exact for this input.
const edit = document.querySelector("#edit");
const bounds = document.querySelector("#bounds");
let smaller = false;
let checks;
function renderHeat() {
  const n = smaller ? 3 : 6;
  const steps = smaller ? 2 : 1;
  let cells = [0, 100, 0];
  for (let i = 0; i < steps; i++) {
    const [a,b,c] = cells;
    const ab = n * (a - b) / 10;
    const bc = n * (b - c) / 10;
    cells = [a - ab, b + ab - bc, c + bc];
  }
  document.querySelector("#steps").textContent = smaller ? "2 × Δt" : "1 × 2Δt";
  document.querySelector("#final").replaceChildren(...cells.map(t => {
    const cell = document.createElement("b");
    cell.textContent = t + " °C";
    cell.className = t < 0 ? "cold" : t >= 50 ? "warm" : "cool";
    return cell;
  }));
  const result = checks?.find(entry => entry.r === (smaller ? "3/10" : "3/5"));
  const label = check => ({proven_in_model:"Proven", counterexample:"Disproved"})[check?.result] ?? "Unavailable";
  document.querySelector("#energy").textContent = label(result?.energy);
  bounds.textContent = label(result?.range);
  bounds.classList.toggle("failed", result?.range.result === "counterexample");
  document.querySelector("#finding").textContent = smaller
    ? "The center cools from 100 to 40 to 34 °C. Each smaller step keeps every cell within the original bounds."
    : "Each neighbor warms by 60 °C. The center cools by 120 °C and ends at −20 °C. The energy balance still holds.";
  edit.textContent = smaller ? "Double the time step" : "Use two smaller steps";
}
edit.addEventListener("click", () => {
  smaller = !smaller;
  renderHeat();
});
renderHeat();
fetch("heat-results.json")
  .then(response => response.json())
  .then(results => {
    checks = results;
    renderHeat();
  })
  .catch(() => { /* The calculation stays usable without the report. */ });
