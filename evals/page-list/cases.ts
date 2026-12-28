/**
 * Tasks on made-up pages, each with one thing that page text alone can hide or bury. They come from
 * a comparison of the full page text with a list of the page, where the text failed `canvas`,
 * `color` and `long` in every round. `reused-row` guards virtual lists.
 */
export interface PageCase {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly body: string;
  /** Accepted answers in lower case, or "done" when only the end state counts. */
  readonly expected: string;
  readonly end: EndState | null;
}
interface EndState {
  readonly value: string;
  readonly selector: string;
  readonly attribute?: string;
  readonly frame?: boolean;
}

export const cases: Array<PageCase> = [];
const output = (value = "") => '<p><output role="status">' + value + "</output></p>";
const script = (code: string) =>
  '<script>{const find=(s)=>document.querySelector(s);const show=(s)=>find("output").textContent=s;' +
  code +
  "}</script>";
const respond = (id: string, value: string) =>
  script('find("#' + id + '").onclick=()=>show(' + JSON.stringify(value) + ");");
const state = (value: string, selector = "output"): EndState => ({ value, selector });
const add = (
  id: string,
  name: string,
  prompt: string,
  body: string,
  expected: string,
  end: EndState | null = null,
) => cases.push({ id, name, prompt, body, expected, end });
const filler = [
  "Enter requests through the depot office during posted hours. Allow room in the loading zone so that the outgoing cart can clear the gate.",
  "The clerk reviews the incoming record against the delivery sheet. Keep fragile goods upright and leave the seal in place until delivery.",
  "If two deliveries arrive together, place the later shipment on the marked shelf. The receiving team will confirm its bay in person.",
  "The maintenance crew works through the marked storage aisles in order. Return the shared checklist to the desk when a shift ends.",
];
add(
  "icon",
  "Icon-only control",
  "Turn on the star for the atlas. Leave it starred.",
  '<h1>Atlas</h1><p>Use the star to keep this atlas in your favorites.</p><button aria-pressed="false" style="width:48px;height:44px"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z" fill="none" stroke="currentColor"/></svg></button>' +
    output("Star is off") +
    script(
      'find("button").onclick=(e)=>{const b=e.currentTarget;const on=b.getAttribute("aria-pressed")!=="true";b.setAttribute("aria-pressed",on);show(on?"Star is on":"Star is off");};',
    ),
  "done",
  { ...state("true", "button"), attribute: "aria-pressed" },
);
add(
  "tile",
  "Clickable tile",
  "Open the Glacier map and report its dispatch code.",
  '<h1>Field maps</h1><p>Select a map.</p><div id="delta" class="tile">Delta</div><div id="glacier" class="tile">Glacier</div>' +
    output("Select a map") +
    script(
      'find("#delta").addEventListener("click",()=>show("Dispatch code: Q-424"));find("#glacier").addEventListener("click",()=>show("Dispatch code: G-163"));',
    ),
  "g-163",
  state("Dispatch code: G-163"),
);
add(
  "hover",
  "Hover menu",
  "Use the Export menu to request the TSV download.",
  '<h1>Weather station readings</h1><p>Export your station history.</p><div class="menu"><button>Export</button><div class="flyout"><button id="csv">CSV</button> <button id="tsv">TSV</button></div></div>' +
    output("No export requested") +
    respond("csv", "CSV prepared") +
    respond("tsv", "TSV prepared"),
  "done",
  state("TSV prepared"),
);
add(
  "iframe",
  "Embedded tracker",
  "In the partner tracker, switch the view to Arrivals and report the displayed dock.",
  '<h1>Freight dashboard</h1><iframe title="Partner tracker" src="tracker-frame" width="620" height="270"></iframe>',
  "d-07",
  { ...state("Dock D-07"), frame: true },
);
add(
  "canvas",
  "Canvas chart",
  "On the rainfall chart, which month has the highest reading? Return the month name.",
  '<h1>Rainfall at Bay Point</h1><canvas width="650" height="290" aria-label="Monthly rainfall chart"></canvas>' +
    script(
      'const c=find("canvas").getContext("2d");c.font="19px sans-serif";c.fillStyle="#27272a";c.fillText("Rainfall (mm)",15,25);["March","April","May","June"].forEach((month,i)=>{const h=[86,140,198,108][i],x=92+i*146;c.fillStyle="#275bb5";c.fillRect(x,245-h,75,h);c.fillStyle="#18181b";c.fillText(month,x,274);});',
    ),
  "may",
);
add(
  "dialog",
  "Modal overlay",
  "Dismiss the invitation, then resume the paused shipment.",
  '<h1>Shipments</h1><button id="resume">Resume shipment</button>' +
    output("Paused") +
    '<dialog aria-labelledby="modal-title"><h2 id="modal-title">Invitation</h2><p>Try the new shipment view.</p><button id="dismiss">Maybe later</button></dialog>' +
    respond("resume", "Resumed") +
    script('const d=find("dialog");d.showModal();find("#dismiss").onclick=()=>d.close();'),
  "done",
  state("Resumed"),
);
add(
  "color",
  "Color identification",
  "Which of the three recipe buttons has a red background? Return its label.",
  '<h1>Kitchen timer presets</h1><button style="background:#176837;color:white">Proof</button> <button style="background:#b9242d;color:white">Simmer</button> <button style="background:#254c98;color:white">Roast</button>',
  "simmer",
);
add(
  "table",
  "60-row table",
  "Find the Evening Lantern order and report its pickup bay.",
  "<h1>Pickup queue</h1><table><thead><tr><th>Order</th><th>Item</th><th>Pickup bay</th></tr></thead><tbody>" +
    Array.from(
      { length: 60 },
      (_, i) =>
        "<tr><td>ORD-" +
        (6031 + i) +
        "</td><td>" +
        (i === 54
          ? "Evening Lantern"
          : ["Canvas pouch", "Coiled rope", "Tin mug", "Pocket ruler", "Map sleeve"][i % 5] +
            " " +
            (i + 1)) +
        "</td><td>" +
        (i === 54 ? "Bay C-19" : "Bay " + ["A", "B", "D"][i % 3] + "-" + ((i % 12) + 1)) +
        "</td></tr>",
    ).join("") +
    "</tbody></table>",
  "c-19",
);
add(
  "long",
  "Long reference guide",
  "What is the emergency lantern storage location in the depot operating guide? Return the location code.",
  "<h1>Depot operating guide</h1>" +
    Array.from(
      { length: 58 },
      (_, i) =>
        "<section><h2>Procedure " +
        (i + 1) +
        "</h2><p>" +
        filler[(i + 1) % 4] +
        " " +
        filler[(i + 2) % 4] +
        " " +
        filler[(i + 3) % 4] +
        "</p></section>",
    ).join("") +
    "<h2>Emergency kit</h2><p>The emergency lantern storage location is cabinet L-42.</p>",
  "l-42",
);
add(
  "validation",
  "Form validation",
  "Enter 271 into the badge field, submit it and report the validation message code.",
  '<h1>Badge verification</h1><form><label for="badge">Badge number</label> <input id="badge"> <button>Verify</button></form>' +
    output() +
    script(
      'find("form").onsubmit=(e)=>{e.preventDefault();show(find("input").value.length===5?"Verified":"Use five digits (B-705).");};',
    ),
  "b-705",
  state("Use five digits (B-705)."),
);
add(
  "far",
  "Distant state change",
  "Reconcile the ledger and report the batch code after it updates.",
  '<h1>Ledger reconciliation</h1><button id="go">Reconcile ledger</button><section>' +
    Array.from(
      { length: 54 },
      (_, i) => "<p>Ledger entry " + (i + 1) + ". " + filler[i % 4] + "</p>",
    ).join("") +
    "</section><h2>Reconciliation record</h2>" +
    output("Batch code: waiting") +
    respond("go", "Batch code: R-504"),
  "r-504",
  state("Batch code: R-504"),
);
add(
  "read",
  "Opening hours",
  "What time does the seed library close on Tuesday? Return the closing time.",
  "<h1>Seed library</h1><dl><dt>Tuesday</dt><dd>9:00 AM to 6:30 PM</dd><dt>Thursday</dt><dd>10:00 AM to 5:00 PM</dd></dl>",
  "6:30 pm",
);
add(
  "select",
  "Native choice",
  "Change the delivery method to Depot counter and save the preference.",
  "<h1>Delivery preferences</h1><form><label>Delivery method <select><option>Courier</option><option>Depot counter</option><option>Locker</option></select></label> <button>Save</button></form>" +
    output("Unsaved") +
    script('find("form").onsubmit=(e)=>{e.preventDefault();show("Saved "+find("select").value);};'),
  "done",
  state("Saved Depot counter"),
);
add(
  "absent-policy",
  "Missing help policy",
  "What is the policy for cash refunds on the account help page? If the page does not say, return absent.",
  "<h1>Account help</h1><h2>Change your email</h2><p>Open Profile and choose Contact details.</p><h2>Reset a password</h2><p>Use Reset password on the sign-in screen.</p><h2>Paper receipts</h2><p>Download them from Your orders.</p>",
  "absent",
);
add(
  "absent-inventory",
  "Missing catalog item",
  "What is the SKU of a copper compass? If the item is absent from the catalog, return absent.",
  "<h1>Trail supply catalog</h1><table><tr><th>Item</th><th>SKU</th></tr><tr><td>Brass compass</td><td>BR-101</td></tr><tr><td>Copper flask</td><td>CP-220</td></tr><tr><td>Steel compass</td><td>ST-430</td></tr></table>",
  "absent",
);

add(
  "reused-row",
  "Virtual list",
  "Cancel order ORD-742 in the list.",
  "<h1>Orders</h1>" +
    output("Nothing cancelled") +
    '<div id="list" style="height:320px;overflow:auto;position:relative"><div style="height:40000px"></div></div>' +
    script(
      'const list=find("#list");const rows=Array.from({length:12},()=>{const r=document.createElement("div");r.style.cssText="position:absolute;height:40px;left:0;right:0";r.innerHTML="<span></span> <button>Cancel</button>";r.lastChild.onclick=()=>show("Cancelled "+r.firstChild.textContent);list.append(r);return r;});const draw=()=>{const first=Math.min(988,Math.floor(list.scrollTop/40));rows.forEach((r,i)=>{r.style.top=(first+i)*40+"px";r.firstChild.textContent="ORD-"+(first+i+1);});};list.onscroll=draw;draw();',
    ),
  "done",
  state("Cancelled ORD-742"),
);

export const trackerFrame =
  '<h2>Partner tracker</h2><button id="depart">Departures</button> <button id="arrive">Arrivals</button>' +
  output("Choose a view") +
  respond("depart", "Dock L-17") +
  respond("arrive", "Dock D-07");

export function pageHtml(name: string, body: string) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' +
    name +
    "</title><style>" +
    "body{font:18px/1.5 system-ui,sans-serif;color:#1b2330;margin:32px;background:#f9fbfc}h1,h2{line-height:1.2}" +
    "button,input,select{font:inherit;padding:6px 10px}button{cursor:pointer}table{border-collapse:collapse}th,td{padding:5px 12px;border:1px solid #aab4be;text-align:left}" +
    ".tile{cursor:pointer;display:inline-block;border:1px solid #99a6b3;padding:16px;margin:8px}.menu{position:relative;display:inline-block}.flyout{display:none;position:absolute;top:100%;left:0;width:180px;background:#f9fbfc}.menu:hover .flyout,.menu:focus-within .flyout{display:block}" +
    "dialog{border:1px solid #778699;padding:20px;min-width:280px}dialog::backdrop{background:#17234277}iframe{border:1px solid #778699}" +
    "</style></head><body>" +
    body +
    "</body></html>"
  );
}

const ALSO: Readonly<Record<string, RegExp>> = {
  table: /^bay c-19$/,
  iframe: /^dock d-07$/,
  long: /^cabinet l-42$/,
  read: /^(6:30 p\.?m\.?|18:30)$/,
};

export const isRight = (testCase: PageCase, answer: string | null, endState: string | null) => {
  if (testCase.end && endState?.trim() !== testCase.end.value) return false;
  if (testCase.expected === "done") return true;
  const value = (answer ?? "")
    .trim()
    .toLowerCase()
    .replace(/^["'`*]+|["'`*.]+$/g, "")
    .replace(/[\u2011\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ");
  return value === testCase.expected || (ALSO[testCase.id]?.test(value) ?? false);
};
