import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function runVelocityCases(api) {
  const history = api.createHistory();
  const origin = 1800000000000;
  const published = origin - 3600000;
  const read = (minute, views, id = "1") => history.observe(id, views, published, origin + minute * 60000);
  const lines = [];
  function check(ok, label) {
    if (!ok) throw new Error(label);
  }
  const first = read(0, 1000);
  check(first.velocity === 1000 && first.five === null && !first.changed, "First observation");
  const same = read(0.5, 1000);
  check(same.at === origin && same.velocity === first.velocity && !same.stale, "Do not age unchanged views");
  check(read(0.5, null) === null && read(0.5, -1) === null, "Ignore invalid counts");
  let views = 1000;
  for (let minute = 1; minute <= 25; minute++) {
    views += minute <= 10 ? 10 : minute <= 15 ? 30 : 5;
    const sample = read(minute, views);
    check(sample.changed && !sample.stale && sample.at === origin + minute * 60000, "Update timestamp");
    if (minute < 5) check(sample.five === null, "No early five-minute rate");
    if (minute < 15) check(sample.fifteen === null, "No early fifteen-minute rate");
    if (minute < 10) check(!sample.trend, "No early trend");
    if (minute % 5 !== 0) continue;
    const [five, fifteen, direction] = {
      5: [600, null, ""], 10: [600, null, "flat"], 15: [1800, 1000, "up"],
      20: [300, 900, "down"], 25: [300, 800, "flat"]
    }[minute];
    check(sample.five === five && sample.fifteen === fifteen && sample.trend === direction, "Window at " + minute);
    lines.push("+" + minute + " min  " + views + "    " + api.describe(sample).line);
  }
  const stable = read(27, views);
  check(stable.five === 300 && stable.at === origin + 25 * 60000, "Retain latest valid values");
  const stale = read(28, views);
  check(stale.stale && stale.velocity === stable.velocity && api.describe(stale).five === "—" &&
    api.describe(stale, true).trend === "Stale", "Stale after three minutes");
  lines.push("+28 min  " + views + "    " + api.describe(stale).line);
  const recovered = read(29, views + 100);
  check(!recovered.stale && recovered.five === 1260 && !recovered.trend, "Recover without inferring trend across a gap");
  check(read(30, 0).velocity === 0 && read(31, 25).five === null, "Reset a corrected counter");
  check(read(31, 28, "2").five === null && history.size === 2, "Separate posts");
  check(read(41, 130, "2").five === null, "No old baseline");
  history.prune(origin + 72 * 60000);
  check(history.size === 0, "Discard inactive posts");
  for (let i = 0; i < 101; i++) read(75, 100, String(i));
  check(history.size === 100 && read(80, 150, "0").five === null, "Bounded cache");
  history.clear();
  check(history.size === 0, "Clear cache");
  return lines;
}

test("freeze rates, measure incremental views and expire old samples", () => {
  const source = readFileSync(new URL("../extension/studio/leaderboard.js", import.meta.url), "utf8");
  const api = runInNewContext(source + "\nXOpsLeaderboard");
  runVelocityCases(api);
});
