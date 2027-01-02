/* Replay tables: turns the rows of an Excel or CSV file into samples. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "scripts", "flash7-charts-replay.js"), "utf8");
const PHASES = ["PRE_FLIGHT", "POWERED_FLIGHT", "COASTING", "DESCENT", "LANDED"];
const context = vm.createContext({pressureVoltToMpa:(volt)=>volt * 10, FLIGHT_PHASE_CODE_NAMES:PHASES, FLIGHT_TRANSITION_REASON_NAMES:["NONE", "LAUNCH_ACCEL"]});
vm.runInContext(source.slice(
  source.indexOf("function replayNormalizeHeader"),
  source.indexOf("function replaySelectSheetPath")
), context);
const build = (rows)=>JSON.parse(JSON.stringify(context.replayBuildSamples(rows)));
const samplesOf = (rows)=>build(rows).map((entry)=>entry.sample);
const near = (actual, expected)=>assert.ok(Math.abs(actual - expected) < 1e-9, actual + " != " + expected);

// Notes above the table are skipped; the header is found within the first twelve rows.
const table = [["time_s", "thrust_kgf"], [0, 1], [.1, 2]];
assert.deepEqual(build([["ALTIS"], [], ["memo", 3], ...table]), build(table));
assert.deepEqual(build(table).map((entry)=>[entry.tsMs, entry.sample.t]), [[0, 1], [100, 2]]);

// Units named in the header.
const units = samplesOf([
  ["time_s", "thrustN", "Pressure (kPa)", "accelerationXms2", "ay"],
  [0, 98.0665, 2500, 19.6133, 1.5]
])[0];
[[units.t, 10], [units.p, 2.5], [units.ax, 2], [units.ay, 1.5]].forEach(([actual, expected])=>near(actual, expected));
// Volts of the pressure sensor become MPa; a column that already holds MPa stays as it is.
for(const name of ["pv", "pressure_v", "PRESSURE_V", "Pressure (V)", "압력_v", "압력 (V)"]) near(samplesOf([["time_s", name], [0, .3]])[0].p, 3);
for(const name of ["pressure_mpa", "Pressure (MPa)", "압력_mpa", "압력(MPa)", "pressure", "p"]) near(samplesOf([["time_s", name], [0, .3]])[0].p, .3);
near(samplesOf([["time_s", "pressureBar"], [0, 15]])[0].p, 1.5);
// With both units in one file the MPa column is used, and notes may stand above a table that names only the pressure.
near(samplesOf([["time_s", "Pressure (V)", "Pressure (MPa)"], [0, .3, 7]])[0].p, 7);
near(samplesOf([["ALTIS"], [], ["Pressure (V)"], [.3]])[0].p, 3);
assert.deepEqual(samplesOf([["시간_iso", "추력_kgf", "위도", "경도", "고도_m", "점화_정상"], ["2026-12-01T00:00:00Z", 3, 34.9, 127.8, 50, "ON"]])
  .map((sample)=>[sample.t, sample.gps_lat, sample.gps_lon, sample.alt_m, sample.ic])[0], [3, 34.9, 127.8, 50, 1]);

// A climb rate is never taken for the speed of the vehicle.
const climb = samplesOf([["time_s", "altitude_m", "vertical_speed_mps", "verticalvelocityms"], [0, 10, 42, 43]])[0];
assert.deepEqual([climb.speed_mps, climb.vertical_speed_mps, climb.actual_speed_recorded, climb.actual_speed_source], [null, 42, 0, ""]);
const moving = samplesOf([["time_s", "speed_mps"], [0, 42]])[0];
assert.deepEqual([moving.speed_mps, moving.actual_speed_recorded, moving.actual_speed_source], [42, 1, "IMPORTED"]);

// Time: calendar, elapsed ms, seconds, sample rate, then 100 ms steps. It never runs backwards.
const times = (header, ...rows)=>build([[...header, "thrust"], ...rows.map((row)=>[...row, 1])]).map((entry)=>entry.tsMs);
const day = Date.parse("2026-12-01T00:00:00Z");
assert.deepEqual(times(["time_iso", "elapsed_ms"], ["2026-12-01T00:00:00Z", 5], ["2026-12-01T00:00:01Z", 6]), [day, day + 1000]);
assert.deepEqual(times(["timestamp"], [day / 1000], [day + 2000]), [day, day + 2000]);
assert.deepEqual(times(["elapsed_ms", "rel_time_s"], [250, 9], ["", 9]), [250, 9000]);
assert.deepEqual(times(["hz"], [50], [50], [0]), [0, 20, 120]);
assert.deepEqual(times(["time_s"], [1], [1], [.5]), [1000, 1001, 1002]);

// Gaps keep the last thrust, pressure and motion; position and altitude stay empty. Rows without a value are left out.
const gaps = samplesOf([
  ["time_s", "thrust", "ax", "altitude_m", "gps_lat"],
  [0, 5, 1, 100, 34.9], [1, "", null, 110, ""], [2, "", "", "", ""], [], [3, "7,5", 2, "", ""]
]);
assert.deepEqual(gaps.map((sample)=>[sample.t, sample.ax, sample.alt_m, sample.gps_lat]), [[5, 1, 100, 34.9], [5, 1, 110, null], [7.5, 2, null, null]]);

// Channels the file does not have stay unknown instead of becoming zero.
const bare = samplesOf(table)[0];
assert.deepEqual([bare.sp, bare.al, bare.td, bare.flight_phase, bare.flight_phase_code], [null, null, null, null, null]);
const board = samplesOf([["elapsed_ms", "thrust", "arm_physical", "arm_lock", "td_ms", "flight_phase", "flight_phase_code"], [0, 1, "on", "off", 5, " coasting ", 2]])[0];
assert.deepEqual([board.sp, board.al, board.td, board.flight_phase, board.flight_phase_code], [1, 0, 5, "COASTING", 2]);

assert.ok(!("deployment_state" in board) && !("report_launch_row" in board), "other files hold no flight record");
// A name alone gives the phase number too, and an empty switch cell is not a switch that is off.
const named = samplesOf([["elapsed_ms", "altitude_m", "arm_physical", "ARM", "flight_phase"], [0, 1, "", 1, "LANDED"], [1, 1, 0, 0, "?"]]);
assert.deepEqual(named.map((sample)=>[sample.flight_phase_code, sample.sp, sample.s]), [[4, null, 1], [null, 0, 0]]);
// The RAW sheet of a flight report: ejection, origin and the last phase change come back.
const flown = samplesOf([
  ["경과_ms", "ORIGIN", "BARO_ALTITUDE_RAW_M", "BARO_PRESSURE_MPA", "ARM_EFFECTIVE", "FLIGHT_PHASE", "DEPLOYMENT_STATE", "DEPLOYMENT_FLAGS", "TRANSITION_REASON", "RECENT_APOGEE_M"],
  [40, "AVIONICS", 5, .1, 1, "POWERED_FLIGHT", 0, 0, "LAUNCH_ACCEL", ""], [90, "LOCAL", 9, "", 0, "DESCENT", 3, 64, "REASON_9", 9]
]);
assert.deepEqual(flown.map((sample)=>[sample.report_launch_row, sample.report_elapsed_ms, sample.data_origin, sample.p, sample.s, sample.flight_phase_code, sample.deployment_state, sample.deployment_flags, sample.flight_transition_reason, sample.apogee_m]),
  [[1, 40, "avionics", .1, 1, 1, 0, 0, 1, null], [null, 90, "local", .1, 0, 3, 3, 64, 9, 9]].map((row)=>row.map((value, index)=>index === 0 && value === null ? undefined : value)));

assert.throws(()=>build([]), /시트에 데이터가 없습니다/);
assert.throws(()=>build([["foo", "bar"], [1, 2]]), /리플레이 컬럼을 찾지 못했습니다/);
assert.throws(()=>build([["time_s", "thrust"], [1, ""]]), /리플레이 가능한 샘플이 없습니다/);

// What kind of record it is: a thrust test stays a thrust test, an old flight file without phases is still a flight.
const between = (start, end)=>source.slice(source.indexOf(start), source.indexOf(end));
const judge = vm.createContext({FLIGHT_PHASE_CODE_NAMES:PHASES, REPLAY_SEQUENCE_STATE_TPLUS:3, replayState:{samples:[]}});
vm.runInContext(between("const REPLAY_FLIGHT_ALTITUDE_M", "function parseReplayRecordingStartMs") + between("function findReplayLaunchTimeMs", "function findReplayLaunchIndex"), judge);
const kindOf = (rows)=>judge.inferReplayDataMode(build(rows));
assert.equal(kindOf([["time_s", "thrust"], [0, 1], [.1, 200], [.2, 300]]), "daq");
assert.equal(kindOf([["time_s", "thrust", "altitude_m"], [0, 1, .4], [.1, 200, -.3], [.2, 300, ""]]), "daq");
assert.equal(kindOf([["time_s", "ax", "altitude_m"], [0, 1, 0], [.1, 5, 40], [.2, 5, 900]]), "flight");
assert.equal(kindOf([["time_s", "thrust", "flight_phase_code"], [0, 1, 0], [.1, 2, 1]]), "flight");
assert.equal(judge.inferReplayDataMode([]), null);

// The launch time: the T+ state first, then powered flight, a positive mission time, and the last countdown value.
const launchOf = (...samples)=>{ judge.replayState.samples = samples.map(([tsMs, sample])=>({tsMs, sample})); return judge.findReplayLaunchTimeMs(); };
assert.equal(launchOf([1000, {st:2, td:-500}], [2000, {st:3, td:400}]), 1600);
assert.equal(launchOf([1000, {st:null, td:null, flight_phase_code:0}], [2000, {st:null, td:null, flight_phase_code:1}]), 2000);
assert.equal(launchOf([1000, {td:0}], [2000, {td:300}]), 1700);
assert.equal(launchOf([1000, {td:-5000}], [2000, {td:-4000}]), 6000);
assert.ok(Number.isNaN(launchOf([1000, {td:null, st:null, flight_phase_code:null}])));
assert.ok(Number.isNaN(launchOf()));

console.log("Replay table regression: PASS (header search, units, time, gaps, missing channels, saved flight reports, kind of record, launch time)");
