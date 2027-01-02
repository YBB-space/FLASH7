/* Report export: runs the whole flight and DAQ export with the file writers replaced, and reads the sheets. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file)=>fs.readFileSync(path.join(__dirname, "..", "scripts", file), "utf8");
const coreSource = read("flash7-core.js");
const reportSource = read("flash7-report.js");
const telemetrySource = read("flash7-telemetry.js");
const textSource = read("flash7-i18n.js");
const replaySource = read("flash7-charts-replay.js");
const functionOf = (source, name)=>source.match(new RegExp("^    function " + name + "\\([\\s\\S]*?^    \\}\\n", "m"))[0];
const coreConstants = [...coreSource.matchAll(/^    const ((?:GYRO_(?:FUSION|LOCAL|IMU|ABSOLUTE)|DEG_TO)\w*) = [\s\S]*?;$/gm)].map((match)=>match[0]);

const CLOCK = Date.parse("2026-12-01T03:04:05Z");
const saved = [];
const notices = [];
class FixedDate extends Date {
  constructor(...args){ super(...(args.length ? args : [CLOCK])); }
  static now(){ return CLOCK; }
}
class FakeBlob {
  constructor(parts, options){ this.content = parts[0]; this.type = options.type; }
}
const context = vm.createContext({
  Date:FixedDate, Blob:FakeBlob, Uint8Array, console,
  document:{createElement:()=>({getContext:()=>null})},
  el:{missionTestCount:{value:" 7 "}, missionMotorDia:{value:"38"}, missionMotorLen:{value:"240"}, missionGrainMass:{value:"320"}, missionVendor:{value:" ALTIS "}},
  currentLang:"ko", currentDataOrigin:"real", selectedMotorName:"TEST MOTOR/1", eventLog:[{time:"12:00", tag:"INFO", message:"ready"}],
  logData:[], isReplayScreenActive:false, replayState:{samples:[]}, firstSampleMs:null,
  ignitionAnalysis:{windowStartMs:null, windowEndMs:null, thresholdMs:null, lastAboveMs:null, delaySec:null, durationSec:null},
  FLIGHT_PHASES:Object.fromEntries(["PRE_FLIGHT", "POWERED_FLIGHT", "COASTING", "DESCENT", "LANDED"].map((name)=>[name, name])),
  FLIGHT_PHASE_CODE_NAMES:["PRE_FLIGHT", "POWERED_FLIGHT", "COASTING", "DESCENT", "LANDED"],
  DROGUE_EJECTION_LABEL:"Drogue 사출", MAIN_EJECTION_LABEL:"Main 사출", ARAEA_PYRO:{drogue:2, main:3}, IGN_PRESSURE_BURN_THRESHOLD_MPA:.5,
  t:(key)=>key,
  isFlightModeUi:()=>false,
  isSingleStageMission:()=>true,
  flightRecordSource:()=>"live",
  missionAlarmSignalsPrimaryDeployment:()=>false,
  missionAlarmSignalsSecondaryDeployment:()=>false,
  getStorageExportDigits:()=>3,
  dataOriginLabel:(origin)=>origin,
  calcAscentAccelG:(ax, ay, az)=>Math.abs(Math.hypot(ax, ay, az) - 1),
  addLogLine:()=>{},
  showToast:(text, kind)=>notices.push([kind, text])
});
vm.runInContext([
  ...coreConstants,
  read("ui/shared/flight-record.js").match(/^const FLIGHT_RECORD = [\s\S]*?^\}\);/m)[0],
  read("ui/shared/flight-record.js").match(/^function calculateFlightMach\([\s\S]*?^\}/m)[0],
  ...["clampLocal", "firstFiniteNumber", "optionalNumber", "vec3Cross", "getModelRocketLaunchHorizontalAcceptance"].map((name)=>functionOf(coreSource, name)),
  ...["normalizeDecimalDigits", "roundFixedNumber"].map((name)=>functionOf(read("flash7-shell.js"), name)),
  coreSource.slice(coreSource.indexOf("function getModelRocketHorizontalRangeLimitM"), coreSource.indexOf("const SIM_SAMPLE_HZ")),
  ...["normalizeMissionAlarmTitle", "normalizeMissionAlarmMessage"].map((name)=>functionOf(read("flash7-mission.js"), name)),
  ...["readBatteryVoltage", "readLinkRssiDbm"].map((name)=>functionOf(telemetrySource, name)),
  replaySource.slice(replaySource.indexOf("function replayNormalizeHeader"), replaySource.indexOf("function replaySelectSheetPath")),
  functionOf(replaySource, "replayRestoreReportEvents"),
  replaySource.slice(replaySource.indexOf("function buildReplayExportRows")),
  reportSource
].join("\n"), context);
Object.assign(context, {
  buildXlsxBytes:(sheets, chart)=>({sheets, chart}),
  buildDocxBytes:(report)=>({report}),
  buildZip:(files)=>({files}),
  markReportExported:()=>{},
  buildFlightTelemetryChartImages:(times, charts)=>charts.map(()=>({pngBytes:new Uint8Array(1)})),
  downloadBlobAsFile:(blob, filename)=>saved.push({filename, type:blob.type, content:blob.content})
});
const run = (format, rows, changes = {})=>{
  saved.length = 0;
  notices.length = 0;
  Object.assign(context, {logData:rows, isFlightModeUi:()=>false, isSingleStageMission:()=>true, ignitionAnalysis:{}, firstSampleMs:null}, changes);
  context.exportFlightReport(format);
  // Values made inside the other context keep their own prototypes; compare them as plain data.
  return saved.length ? JSON.parse(JSON.stringify(saved[0], (key, value)=>ArrayBuffer.isView(value) ? "bytes" : value)) : null;
};

/* One flight: 2 s on the pad, 2 s of thrust, coasting, descent and, if asked for, the landing. Launch at 12 s. */
function makeFlight({landing = true, tilt = 0, gps = false} = {}){
  const rows = [];
  let height = 0;
  let speed = 0;
  for(let index = 0; ; index++){
    const sec = index * .05 - 2;
    const flying = sec >= 0;
    const burning = flying && sec < 2;
    if(flying) speed = Math.max(-20, speed + (burning ? 50 : -10) * .05);
    height = Math.max(0, height + speed * .05);
    const down = flying && sec > 3 && height <= 0;
    const phase = !flying ? 0 : burning ? 1 : down ? 4 : speed > 0 ? 2 : 3;
    const force = phase === 0 || phase === 4 ? 1 : burning ? 6 : .4;
    rows.push({
      time:new Date(CLOCK - 60000 + index * 50).toISOString(), elapsed:10000 + index * 50, origin:"real",
      alt_m:height, p:.1013 - height * 1.1e-5, flight_phase_code:phase, st:flying ? 3 : 1, td:flying ? sec * 1000 : 0,
      ax:force * Math.sin(tilt), ay:0, az:force * Math.cos(tilt), gx:1, gy:2, gz:3,
      deployment_state:phase >= 3 ? 2 : 0, deployment_flags:0,
      ...(gps ? {gps_lat:34.9 + Math.floor(index / 20) * 1e-5, gps_lon:127.8, gps_alt:50, gps_age_ms:(index % 20) * 50} : {})
    });
    if(phase === 4 || (!landing && sec > 12)) break;
  }
  const last = rows[rows.length - 1];
  for(let index = 1; landing && index < 80; index++) rows.push({...last, elapsed:last.elapsed + index * 50, time:new Date(Date.parse(last.time) + index * 50).toISOString()});
  return rows;
}
const sheet = (file, name)=>file.content.sheets.find((entry)=>entry.name === name).rows;
const infoText = (file)=>sheet(file, "INFO").map((row)=>row.cells[0]).join("\n");

// Flight workbook: six sheets, every row as wide as its header, time counted from the launch.
const flight = makeFlight();
const launch = flight.find((row)=>row.flight_phase_code === 1);
const workbook = run("xlsx", flight);
assert.match(workbook.filename, /^ALTIS_FLASH_FLIGHT_AVIONICS_T7_\d{8}_\d{6}_data\.xlsx$/);
assert.match(workbook.type, /spreadsheetml/);
assert.deepEqual(workbook.content.sheets.map((entry)=>entry.name), ["INFO", "FLIGHT_RECORD", "TRAJECTORY_3D", "EVENT", "RECOVERY", "RAW"]);
const [flightHeader, ...flightRows] = sheet(workbook, "FLIGHT_RECORD");
const [rawHeader, ...rawRows] = sheet(workbook, "RAW");
assert.deepEqual(flightHeader.slice(0, 8), ["hdrElapsedS", "hdrFlightPhase", "hdrAltitudeM", "FLIGHT_ACCEL_G", "SPEED_MPS", "DESCENT_SPEED_MPS", "TERMINAL_SPEED_MPS", "time_axis"]);
assert.ok(flightRows.every((row)=>row.length === flightHeader.length) && rawRows.every((row)=>row.length === rawHeader.length));
assert.equal(flightRows.length, rawRows.length);
rawRows.forEach((raw, index)=>{
  const elapsedMs = raw[rawHeader.indexOf("hdrElapsedMs")];
  assert.equal(flightRows[index][0], Number(((elapsedMs - launch.elapsed) / 1000).toFixed(3)), "the time column counts from the launch");
});
const atSec = (sec)=>flightRows.find((row)=>Math.abs(row[0] - sec) < .026);
assert.deepEqual([atSec(1)[1], atSec(4)[1], flightRows.at(-1)[1]], ["추력 비행", "코스팅", "착지"]);
assert.ok(atSec(1)[4] > 20, "the speed column holds the calculated vehicle speed");
assert.ok(atSec(1)[5] === "" && Math.max(...flightRows.map((row)=>Number(row[5]))) > 15, "the descent speed starts after apogee");
assert.deepEqual([rawHeader.indexOf("BARO_ALTITUDE_RAW_M"), rawHeader.indexOf("ALTITUDE_CORRECTED_M")], [6, 7]);
assert.ok(rawRows.every((row)=>typeof row[6] === "number" && typeof row[7] === "number"), "measured and corrected altitude stay separate");
assert.match(infoText(workbook), /기록 범위: T\+0 → LANDED/);
assert.match(infoText(workbook), /Drogue 사출 시점 \(CH2\): T\+\d/);
const {chart} = workbook.content;
assert.deepEqual([chart.sheetName, chart.startRow, chart.endRow, chart.xLabelCol], ["FLIGHT_RECORD", 2, flightRows.length + 1, "H"]);
assert.ok(flightRows.some((row)=>row[7] !== ""), "column H holds the axis labels");
assert.deepEqual(notices.map(([kind])=>kind), ["success"]);

const clock = (launchSec, row)=>context.createReportFlightClock({rows:[{elapsed:11000}], launchTimeMs:CLOCK}, launchSec)(row);
assert.deepEqual([clock(12, {elapsed:13000}), clock(null, {elapsed:13000}), clock(12, {elapsed:null, time:new Date(CLOCK + 500).toISOString()})], [1, 2, .5]);

// The trajectory gets the launch time and the quickly following barometric speed, not the smoothed one.
const buildTrajectory = context.buildFlightTrajectory3dArtifact;
let trajectoryInput = null;
context.buildFlightTrajectory3dArtifact = (...args)=>{ trajectoryInput = args; return buildTrajectory(...args); };
run("xlsx", flight);
context.buildFlightTrajectory3dArtifact = buildTrajectory;
const altitudeSeries = context.buildReportAltitudeSeries(trajectoryInput[0]);
assert.equal(trajectoryInput[3], launch.elapsed / 1000);
assert.deepEqual(Array.from(trajectoryInput[4]), Array.from(altitudeSeries.fastSpeedMps));
assert.notDeepEqual(Array.from(altitudeSeries.fastSpeedMps), Array.from(altitudeSeries.speedMps));

// A flight of the size of ARAEA-I (PDR: 3 km, 308 m/s) read back from a recording without a measured speed. The estimate
// must follow it with any sample interval, and must stay as it was for small rockets.
const highFlight = (gapMs)=>{
  const rows = [];
  let height = 0, speed = 0, peakMps = 0;
  for(let index = 0; ; index++){
    const sec = index * gapMs / 1000 - 2;
    let accel = 0;
    for(let ms = 0; sec >= 0 && ms < gapMs; ms++){
      const now = sec + ms / 1000;
      accel = now < 4.26 ? 108 * (1 - .287 * now / 4.26) : 0;
      accel -= 9.80665 + 2.93e-4 * Math.exp(-height / 8500) * speed * Math.abs(speed);
      speed = speed < 0 ? Math.max(-24.8, speed + accel / 1000) : speed + accel / 1000;
      height = Math.max(0, height + speed / 1000);
    }
    peakMps = Math.max(peakMps, speed);
    const phase = sec < 0 ? 0 : sec < 4.26 ? 1 : speed > 0 ? 2 : 3;
    rows.push({time:new Date(CLOCK + index * gapMs).toISOString(), elapsed:index * gapMs, origin:"real", alt_m:height, p:.1, flight_phase_code:phase,
      st:sec < 0 ? 1 : 3, td:sec * 1000, ax:0, ay:0, az:phase === 1 || phase === 2 ? accel / 9.80665 + 1 : 1, gx:0, gy:0, gz:0, deployment_state:0, truth:Math.abs(speed)});
    if(phase === 3 && height < 2500) return {rows, peakMps};
  }
};
for(const gapMs of [20, 50, 100, 200]){
  const {rows, peakMps} = highFlight(gapMs);
  const window = context.selectFlightRecordWindow(rows);
  const result = context.collectAvionicsReportFlight({rows:window.rows, sourceRows:rows, flightWindow:window, usingReplay:true, hasCalendarTime:true, launchTimeMs:window.launchTimeMs});
  const shownMps = Math.max(...result.actualSpeedMps.filter(Number.isFinite));
  assert.ok(peakMps > 300 && Math.abs(shownMps - peakMps) < 10, "peak speed with a sample every " + gapMs + " ms: " + shownMps.toFixed(1) + " of " + peakMps.toFixed(1));
  const coasting = window.rows.findIndex((row)=>row.td >= 10000);
  assert.ok(Math.abs(result.actualSpeedMps[coasting] - window.rows[coasting].truth) < 5, "and while coasting");
}
assert.equal(context.getReportSpeedLimits(140), context.getReportSpeedLimits(0), "small rockets keep their limits");

// The Drogue opens long before the Main. When its moment was not recorded, no time is made up for it.
{
  const rows = flight.map((row)=>({...row, deployment_state:row.flight_phase_code >= 3 && row.alt_m < 40 ? 3 : 0}));
  const file = run("xlsx", rows);
  assert.match(infoText(file), /Drogue 사출 시점 \(CH2\): 기록 없음/);assert.match(infoText(file), /Main 사출 시점 \(CH3\): T\+\d/);
  const events = sheet(file, "EVENT").filter((row)=>/EJECTION/.test(row[2]));
  assert.deepEqual(events.map((row)=>row[3]), ["Drogue 사출 시각 기록 없음 (Main 사출 시점에 확인)", "Main 사출 실행 (CH3)"]);
  assert.match(infoText(run("xlsx", rows, {isSingleStageMission:()=>false})), /단분리 시점 \(서보 CH1\): T\+\d/, "two stages still count back one second");
}

// Recovery limits of the DTEG: an ascent to 3 km, the Drogue, both RRC3+ at 457.2 m, the output of the board at 304.8 m.
{
  const fly = ({gapMs = 100, drogueAfterSec = 1, drogueMps = 24.8, openM = 457.2, mainM = 304.8, mainMps = 6.1, peakM = 3000, lostFromM = 0, landing = true, flags = 0} = {})=>{
    const rows = [];
    let height = peakM, drogue = false, main = false;
    const add = (sec, alt, phase)=>rows.push({time:new Date(CLOCK + sec * 1000).toISOString(), elapsed:10000 + sec * 1000, origin:"real", alt_m:alt, p:.1, flight_phase_code:phase,
      st:3, td:sec * 1000, ax:0, ay:0, az:1, gx:0, gy:0, gz:0, deployment_state:main ? 3 : drogue ? 2 : 0, deployment_flags:flags});
    const step = gapMs / 1000, apogeeSec = 24;
    for(let sec = 0; sec < apogeeSec; sec += step) add(sec, peakM * (1 - (1 - sec / apogeeSec) ** 2), sec < 4 ? 1 : 2);
    for(let sec = apogeeSec; sec < 400; sec += step){
      drogue = drogue || (drogueAfterSec != null && sec - apogeeSec >= drogueAfterSec - 1e-6);
      if(height <= mainM) main = true;
      add(sec, height, height > 0 ? 3 : 4);
      if(height <= 0 || (!landing && height < 100)) break;
      height = Math.max(0, height - step * (height <= openM ? mainMps : drogueMps));
    }
    return rows.filter((row)=>!(row.alt_m < lostFromM && row.alt_m > lostFromM - 100 && row.flight_phase_code === 3));
  };
  const check = (options, changes)=>{
    const file = run("xlsx", fly(options), changes), [header, ...criteria] = sheet(file, "RECOVERY");
    assert.deepEqual(header, ["항목 (IREC DTEG)", "기준", "측정값", "판정", "참고"]);
    return {file, values:criteria.map((row)=>row[2]), verdicts:criteria.map((row)=>row[3]).join()};
  };
  const nominal = check();
  assert.equal(nominal.verdicts, "충족,충족,충족,충족,충족");
  assert.match(infoText(nominal.file), /회수 기준 \(RECOVERY 시트\): 충족 5/);
  const numbers = nominal.values.slice(1).map((text)=>Number(text.match(/-?[\d.]+/)[0]));
  [[1, .15], [24.8, .3], [304, 3], [6.1, .3]].forEach(([value, tolerance], index)=>assert.ok(Math.abs(numbers[index] - value) <= tolerance, nominal.values[index + 1] + " != " + value));
  assert.equal(check({gapMs:20}).verdicts, nominal.verdicts, "the same flight over USB");
  assert.equal(check({drogueAfterSec:5}).verdicts, "충족,미충족,충족,충족,충족");
  assert.equal(check({drogueMps:45}).verdicts, "충족,충족,미충족,충족,충족");
  assert.equal(check({openM:600, mainM:600, mainMps:13}).verdicts, "충족,충족,충족,미충족,미충족", "speed under the Drogue is taken where the Main came out");
  // Nothing is judged without data: a gap in the radio, no landing, an output that failed or was never seen.
  assert.equal(check({lostFromM:520}).verdicts, "충족,충족,확인 불가,충족,충족");
  assert.equal(check({landing:false}).verdicts, "충족,충족,충족,충족,확인 불가");
  assert.equal(check({flags:1 << 6}).verdicts, "확인 불가,충족,충족,확인 불가,충족");
  assert.match(check({flags:1 << 6}).values[0], /Main 출력 실패/);
  assert.equal(check({drogueAfterSec:null, mainM:-1}).verdicts, "확인 불가,확인 불가,충족,확인 불가,충족");
  assert.equal(check({peakM:300, openM:100, mainM:100}).verdicts.split(",")[0], "해당 없음", "a low flight needs one parachute");
  const {report} = run("docx", fly()).content;
  assert.equal(report.recoveryRows.length, 6);
  // Both ejection tables are filled in. The rocket falls for one second before the Drogue, then under an open Main.
  const cells = (rows)=>rows.slice(1).map((row)=>row[1]), numbersIn = (text)=>text.match(/[\d.,]+/g).map((part)=>Number(part.replace(",", "")));
  assert.deepEqual(report.stageRows.map((row)=>row[0]), ["항목", "시점", "고도", "하강 속도"]);
  for(const [rows, heightM, speedMps] of [[report.stageRows, 2975, 24.8], [report.ejectionRows, 304, 6.1]]){
    const [time, height, speed] = cells(rows), [meters, feet] = numbersIn(height);
    assert.match(time, /^T\+\d/);
    assert.ok(Math.abs(meters - heightM) < 5 && Math.abs(feet - meters / .3048) < 1, height);
    assert.ok(Math.abs(numbersIn(speed)[0] - speedMps) < .5, speed);
  }
  assert.deepEqual(cells(run("docx", fly({drogueAfterSec:null, mainM:-1})).content.report.stageRows), ["기록 없음", "기록 없음", "기록 없음"]);
  // Altitude in feet, Mach number, voltage and signal strength. What was not received stays empty instead of zero.
  const measured = fly().map((row, index)=>({...row, gps_alt:900, gps_fix:1, speed_mps:row.td === 4000 ? 300 : row.speed_mps,
    battery_v:index < 1000 ? 8 : 7.5, rssi_dbm:index % 2 ? null : index === 500 ? -96 : -80}));
  const book = run("xlsx", measured), [header, ...rows] = sheet(book, "FLIGHT_RECORD"), [raw, ...rawRows] = sheet(book, "RAW");
  assert.deepEqual(header.slice(11), ["ALTITUDE_FT", "MACH", "BATTERY_V", "RSSI_DBM"]);assert.deepEqual(raw.slice(-2), ["BATTERY_V", "RSSI_DBM"]);
  assert.ok(rows.every((row)=>row.length === 15 && Math.abs(row[11] * .3048 - row[2]) < .03) && rawRows.every((row)=>row.length === raw.length));
  assert.deepEqual(rows[1].slice(13), [8, ""]);assert.deepEqual(rows[2].slice(13), [8, -80]);assert.deepEqual(rawRows[2].slice(-2), [8, -80]);
  rows.forEach((row)=>assert.ok(Math.abs(row[12] - row[4] / (20.0468 * Math.sqrt(288.15 - .0065 * (900 + row[2])))) < .002, "speed of sound above the launch site"));
  assert.match(infoText(book), /최대 고도 \(ft\): 98\d\d/);assert.match(infoText(book), /배터리 전압: 평균 7\.\d\d V · 최저 7\.50 V/);assert.match(infoText(book), /수신 세기: 평균 -80\.\d dBm · 최저 -96\.0 dBm/);
  const overview = Object.fromEntries(run("docx", measured).content.report.overviewRows);
  assert.match(overview["최고고도"], / m \(9,8\d\d ft\)$/);assert.match(overview["최고속도"], / m\/s \(Mach \d\.\d\d\)$/);assert.match(overview["배터리 전압"], /최저 7\.50 V/);
  assert.match(infoText(nominal.file), /배터리 전압: 기록 없음\n수신 세기: 기록 없음/);
  const twoStage = {isSingleStageMission:()=>false}, twoStageWord = run("docx", measured, twoStage).content.report, twoStageBook = run("xlsx", measured, twoStage);
  assert.equal(twoStageWord.overviewRows.length, 7);assert.ok(!/ft|Mach/.test(JSON.stringify(twoStageWord.overviewRows)));assert.deepEqual(twoStageWord.stageRows.slice(2), [["고도", ""], ["상승속도", ""]]);
  assert.equal(sheet(twoStageBook, "FLIGHT_RECORD")[0].length, 11);assert.equal(sheet(twoStageBook, "RAW")[0].at(-1), "BACKUP_EXECUTED");
  // The event table keeps the landing, however many events there are.
  const busy = (every)=>run("docx", fly().map((row, index)=>({...row, r:row.flight_phase_code === 3 && index % every === 0 ? 1 : 0}))).content.report.eventRows;
  const some = busy(200), many = busy(10);
  assert.ok(some.length > 13 && some.length <= 41);assert.equal(some.at(-1)[2], "착지 진입");
  assert.equal(many.length, 42);assert.equal(many.at(-1)[2], "착지 진입");assert.match(many.at(-2)[2], /^이벤트 \d+개는 엑셀 보고서의 EVENT 시트에 있습니다$/);
  // A saved report that is opened again gives the same report, in both languages. Only the saved digits are fewer.
  const alarms = {missionAlarmSignalsPrimaryDeployment:()=>false, missionAlarmSignalsSecondaryDeployment:()=>false};
  const reopen = (file)=>{
    const samples = context.replayBuildSamples(sheet(file, "RAW"));
    Object.assign(context, {replaySelectSheetPath:(entries, name)=>name, replayZipText:(entries, name)=>name, replayReadSheetRows:(name)=>sheet(file, name.toUpperCase())});
    context.replayRestoreReportEvents(null, null, samples);
    return {isReplayScreenActive:true, replayState:{samples, dataMode:"flight"}, ...alarms, normalizeDataOrigin:(sample)=>sample.data_origin, replayRecordingStartMsFromStoredUtc:()=>NaN, parseReplayRecordingStartMs:()=>NaN};
  };
  const short = fly({peakM:600}).map((row, index)=>({...row, elapsed:Math.round(row.elapsed), td:Math.round(row.td), gps_alt:900, gps_fix:1, battery_v:8 - index / 1000, rssi_dbm:index % 2 ? null : -80}));
  const flights = {
    "boards with mission time":short,
    "ejection failed":short.map((row)=>({...row, deployment_flags:row.deployment_state === 3 ? 64 : 0})),
    "launch seen by the switch":short.map((row)=>({...row, sp:row.td > 0 ? 0 : 1, s:row.td > 0 ? 0 : 1, st:0, td:0, flight_phase_code:row.td < 500 ? 0 : row.flight_phase_code})),
    "samples that arrived late":short.map((row, index)=>({...row, time:new Date(Date.parse(row.time) + (index % 9) * 4).toISOString()})),
    "no calendar time":short.map((row)=>({...row, time:""})),
    "alarms":short.map((row, index)=>({...row, mission_alarm_events:index % 400 ? [] : [{seq:index, title:"알람", message:"값: " + index}]}))
  };
  const headerTexts = new Map();
  for(const [, key, text] of textSource.matchAll(/\b(hdr\w+):"([^"]*)"/g)) headerTexts.set(key, [...(headerTexts.get(key) || []), text]);
  const plain = context.t, sameTo = (a, b, allowed)=>typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= allowed : a === b;
  for(const language of [0, 1]) for(const [name, flight] of Object.entries(flights)){
    if(language && name !== "alarms") continue; // the language only changes the names of the columns
    const rows = flight.map((row)=>({lt:10, ct:120, s:0, ic:1, r:0, ...row, origin:"avionics"}));
    context.t = (key)=>headerTexts.get(key)[language];
    const before = run("xlsx", rows), beforeWord = run("docx", rows).content.report, again = reopen(before);
    const after = run("xlsx", [], again), afterWord = run("docx", [], again).content.report, where = name + " " + language;
    Object.assign(context, {isReplayScreenActive:false, replayState:{samples:[]}});
    const withoutTime = (list)=>list.map((row)=>name === "no calendar time" ? row.slice(1) : row);
    for(const part of ["EVENT", "RECOVERY"]) assert.deepEqual(withoutTime(sheet(after, part)), withoutTime(sheet(before, part)), where + " " + part);
    for(const part of ["stageRows", "ejectionRows", "eventRows", "recoveryRows"]) assert.deepEqual(afterWord[part], beforeWord[part], where + " " + part);
    for(const part of ["FLIGHT_RECORD", "RAW"]){
      const [names, ...lines] = sheet(before, part), others = sheet(after, part).slice(1);
      assert.equal(others.length, lines.length, where);
      names.forEach((column, at)=>{
        if(/^(시간_ISO|time_iso)$/i.test(column)) return;
        const allowed = /DESCENT|TERMINAL|_FT/.test(column) ? .11 : .0101, line = lines.findIndex((row, index)=>!sameTo(row[at], others[index][at], allowed));
        assert.ok(line < 0, line < 0 ? "" : [where, part, column, line, lines[line][at], others[line][at]].join(" | "));
      });
    }
    assert.match(infoText(after), /T\+0 → LANDED/, where);
  }
  context.t = plain;
  assert.ok(!run("xlsx", fly(), twoStage).content.sheets.some((entry)=>entry.name === "RECOVERY"));
  assert.equal(run("docx", fly(), twoStage).content.report.recoveryRows, null, "two-stage reports stay as they were");
}

// Without a landing the last row ends the report, and the user is told.
const unfinished = run("xlsx", makeFlight({landing:false}));
assert.match(infoText(unfinished), /LAST SAMPLE/);
assert.deepEqual(notices.map(([kind])=>kind), ["notice", "success"]);

// The sensor trajectory rises straight, leans with the vehicle, and never takes its shape from the GPS.
const track = (rows)=>{
  const points = rows.map((row, index)=>({...row, pointIndex:index, sourceIndex:index, elapsedSec:row.elapsed / 1000, altitudeM:row.alt_m,
    lat:row.gps_lat ?? NaN, lon:row.gps_lon ?? NaN, gpsAgeMs:row.gps_age_ms ?? NaN, gpsMeasurementElapsedSec:row.elapsed / 1000, gpsAccuracyM:NaN,
    flightPhaseCode:row.flight_phase_code}));
  const result = context.reconstructReportTrajectory({sourceRows:rows, verticalSpeeds:rows.map(()=>NaN), rawPoints:points, baseLat:NaN, baseLon:NaN});
  return {result, points, rangeM:Math.max(...points.map((point)=>Math.hypot(point.eastM, point.northM)))};
};
const inFlight = flight.filter((row)=>row.flight_phase_code > 0);
const straight = track(inFlight.map((row)=>({...row, gx:0, gy:0, gz:0})));
const leaning = track(inFlight.map((row)=>({...row, gx:0, gy:row.elapsed < 13500 ? 8 : 0, gz:0})));
assert.equal(straight.result.positionMode, "IMU_LOCAL");
assert.ok(straight.rangeM < 1e-6, "no sideways motion without a lean");
assert.ok(leaning.rangeM > 2, "a leaning vehicle moves sideways");
const pushed = track(inFlight.map((row)=>({...row, ax:row.flight_phase_code === 1 && row.elapsed > 12400 ? 1 : 0, gx:0, gy:row.elapsed < 13500 ? 8 : 0, gz:0})));
assert.notEqual(pushed.rangeM, leaning.rangeM, "a sideways force during the burn changes the path");
const burnout = {burnout:false, lowThrustSec:0};
const weak = (sec, accelG, phase = "POWERED_FLIGHT")=>{ context.updateReportBurnout(burnout, phase, accelG, sec, .05); return burnout.burnout; };
assert.deepEqual([weak(1, .5), weak(1.05, .5), weak(1.1, 5), weak(1.15, .5), weak(1.2, .5), weak(1.25, .5)], [false, false, false, false, false, true], "burnout needs 0.12 s of low force in a row");
const withGps = track(makeFlight({gps:true}).filter((row)=>row.flight_phase_code > 0));
assert.equal(withGps.result.gpsAvailable, true);
assert.ok(withGps.points.every((point)=>point.positionSource === "IMU_LOCAL"));
assert.equal(withGps.points.at(-1).verticalSpeedMps, 0, "no vertical speed after the landing");

// Rows without a position are not a position at 0/0, which would be thousands of kilometres from the launch point.
{
  const gpsRows = makeFlight({gps:true}).filter((row)=>row.flight_phase_code > 0);
  const envelope = (rows)=>{
    const {rawPoints} = context.prepareReportTrajectoryPoints(rows, rows.map((row)=>row.alt_m), rows.map(()=>NaN));
    const gps = context.readReportGps(rawPoints, NaN, NaN);
    context.setReportGpsOffsets(rawPoints, gps);
    return rawPoints.at(-1).gpsRangeEnvelopeM;
  };
  const farthest = envelope(gpsRows);
  assert.ok(farthest > 0 && farthest < 5000, "the recorded flight stays near its launch point");
  for(const missing of [{gps_lat:null, gps_lon:null, gps_fix:null}, {gps_lat:"", gps_lon:"", gps_fix:""}, {gps_lat:0, gps_lon:0, gps_fix:null}]){
    const shown = envelope(gpsRows.map((row, index)=>index < 5 ? {...row, ...missing} : row));
    assert.ok(Math.abs(shown - farthest) < 50, "five rows without a position: " + shown + " m instead of " + farthest + " m");
  }
  // The GPS path correction is switched off but kept: with both switches on it decides the path.
  const switched = vm.createContext({...context});
  vm.runInContext([...coreConstants, ...["clampLocal", "firstFiniteNumber", "optionalNumber", "vec3Cross", "getModelRocketLaunchHorizontalAcceptance"].map((name)=>functionOf(coreSource, name)),
    coreSource.slice(coreSource.indexOf("function getModelRocketHorizontalRangeLimitM"), coreSource.indexOf("const SIM_SAMPLE_HZ")), reportSource
  ].join("\n").replace(/(REPORT_GPS_TRAJECTORY_ENABLED|GYRO_ABSOLUTE_TRAJECTORY_ENABLED) = false/g, "$1 = true"), switched);
  const prepared = switched.prepareReportTrajectoryPoints(gpsRows, gpsRows.map((row)=>row.alt_m), gpsRows.map(()=>NaN));
  const fused = switched.reconstructReportTrajectory(prepared);
  assert.equal(fused.positionMode, "IMU_GPS_FUSION");
  const end = prepared.rawPoints.at(-1);
  assert.ok(Math.hypot(end.eastM - end.gpsEastM, end.northM - end.gpsNorthM) < 1, "the corrected path ends at the last GPS position");
}

// Word report.
const word = run("docx", flight);
assert.match(word.filename, /\.docx$/);
const {report} = word.content;
assert.equal(report.chartImages.length, 2);
assert.ok(report.eventRows.length >= 7 && report.overviewRows.length === 9);
assert.deepEqual(report.eventRows[0], ["Sequence (T+)", "이벤트", "비고"]);
assert.deepEqual(report.eventRows[1], sheet(workbook, "EVENT")[1].slice(1, 4), "the first event follows the heading");
assert.deepEqual(report.overviewRows[7], ["데이터 기록", "정상"]);
assert.deepEqual([report.separationName, report.ejectionName], ["Drogue 사출", "Main 사출"]);
assert.match(run("docx", flight, {isSingleStageMission:()=>false}).content.report.title, /FIRST STAGE REPORT$/);

// Nothing to save: a notice and no file.
assert.equal(run("xlsx", []), null);
assert.match(notices[0][1], /저장할 데이터가 없습니다/);
assert.equal(run("xlsx", flight.slice(0, 20), {isFlightModeUi:()=>true}), null);
assert.match(notices[0][1], /비행이 시작된 시점을 찾지 못했습니다/);

// DAQ: the burn from 1.0 s to 3.0 s after the first sample; thrust 10 kgf, 20 kgf at its middle.
const daqStartMs = CLOCK - 60000;
const daqRows = Array.from({length:41}, (_, index)=>{
  const sec = index / 10;
  const burning = sec >= 1 && sec <= 3;
  return {time:new Date(daqStartMs + sec * 1000).toISOString(), elapsed:sec * 1000, origin:"real", t:burning ? (sec === 2 ? 20 : 10) : 0, p:burning ? 2 : 0};
});
const burn = {windowStartMs:daqStartMs + 1000, windowEndMs:daqStartMs + 3000, thresholdMs:daqStartMs + 1000, lastAboveMs:daqStartMs + 3000, delaySec:.25, durationSec:2};
const archive = run("xlsx", daqRows, {ignitionAnalysis:burn, firstSampleMs:daqStartMs});
const baseName = archive.filename.replace(/\.zip$/, "");
assert.match(baseName, /^ALTIS_FLASH_DAQ_TEST_MOTOR1_T7_/);
assert.deepEqual(archive.content.files.map((file)=>file.name), [baseName + ".xlsx", baseName + ".eng"]);
const daqBook = {content:archive.content.files[0].dataBytes};
const summary = sheet(daqBook, "IGN_SUMMARY");
assert.deepEqual(summary[1].slice(2, 5), [1, .25, 2]);
assert.deepEqual(summary[1].slice(6, 8), [Number((220 / 21).toFixed(3)), 20], "average and maximum thrust of the burn");
assert.equal(summary[0].length, summary[1].length);
assert.deepEqual([summary.length, summary[4][0], summary.at(-1)[0]], [4 + 21, 0, 2], "one row per sample of the burn");
const daqRaw = sheet(daqBook, "RAW");
assert.ok(daqRaw.every((row)=>row.length === daqRaw[0].length));
assert.equal(daqRaw.slice(1).filter((row)=>row.at(-1) === 1).length, 21);
assert.deepEqual([daqBook.content.chart.startRow, daqBook.content.chart.endRow], [5, summary.length]);
let engRows = null;
const buildEngText = context.buildEngText;
context.buildEngText = (rows, ...rest)=>{ engRows = rows; return buildEngText(rows, ...rest); };
run("xlsx", daqRows, {ignitionAnalysis:burn, firstSampleMs:daqStartMs});
assert.deepEqual([engRows.length, engRows[0][0], engRows.at(-1)[0]], [21, 0, 2], "the thrust curve holds the burn only");
assert.ok(Math.abs(engRows[10][1] - 20 * 9.80665) < 1e-9, "the thrust curve is in newtons");
const noBurn = run("xlsx", daqRows);
assert.equal(engRows.length, daqRows.length, "without a detected burn the curve keeps every sample");
context.buildEngText = buildEngText;
assert.equal(noBurn.content.files[0].dataBytes.sheets[1].rows.length, 5, "an empty row stands in for a missing burn");
assert.equal(run("docx", daqRows), null);
assert.match(notices[0][1], /Word 보고서를 만들 수 없습니다/);

// The real workbook writer: a control character from a file name or a log line must not spoil the file,
// and Excel keeps the first two fills for itself, so the header colours come after them.
{
  const files = vm.createContext({TextEncoder, Uint8Array, DataView, ArrayBuffer, Date:FixedDate});
  vm.runInContext(read("flash7-export.js"), files);
  const text = Buffer.from(files.FLASH7_EXPORT.buildXlsxBytes([{name:"INFO\u0001", rows:[["a\u0000b\u000bc\td & <e>", 1]]}], null)).toString("utf8");
  const parts = text.slice(text.indexOf("<?xml"), text.lastIndexOf("</"));
  assert.ok(text.includes("abc\td &amp; &lt;e&gt;") && text.includes('name="INFO"'));
  assert.doesNotMatch((parts.match(/<[^>]*>[^<]*/g) || []).filter((part)=>part.includes("abc") || part.includes("INFO")).join(""), /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  const fills = text.match(/<fills[\s\S]*?<\/fills>/)[0].match(/<fill>/g).length;
  assert.match(text, /<fills count="\d+"><fill><patternFill patternType="none"\/><\/fill><fill><patternFill patternType="gray125"\/><\/fill>/);
  const used = [...text.matchAll(/fillId="(\d+)"/g)].map((match)=>Number(match[1]));
  assert.ok(used.some((id)=>id > 1) && used.every((id)=>id !== 1 && id < fills), "header fills are not the reserved ones");
}

console.log("Report export regression: PASS (flight workbook, recovery limits, Word report, sensor trajectory, DAQ archive)");
