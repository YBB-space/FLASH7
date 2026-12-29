import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const reportSource = fs.readFileSync(
  new URL("../scripts/flash7-report.js", import.meta.url),
  "utf8"
);
const i18nSource = fs.readFileSync(
  new URL("../scripts/flash7-i18n.js", import.meta.url),
  "utf8"
);

assert.match(
  reportSource,
  /t\("hdrElapsedMs"\),\s*t\("hdrFlightPhase"\),\s*t\("hdrAltitudeM"\)/,
  "FLIGHT_RECORD must place flight state immediately after elapsed time"
);
assert.match(
  reportSource,
  /xNum,\s*flightPhaseTextFromExportRow\(row,\s*currentLang\),/,
  "FLIGHT_RECORD rows must contain the localized flight state"
);
assert.match(reportSource, /xLabelCol:"H"/);
const chartStart = reportSource.indexOf("function buildAvionicsReportCharts");
const chartContext = vm.createContext({
  buildFlightTelemetryChartImages:(times, charts)=>charts.map((chart)=>chart.series.map((item)=>item.values[0]))
});
vm.runInContext(
  reportSource.slice(chartStart, reportSource.indexOf("\n    }\n", chartStart) + 7) +
    "this.build = buildAvionicsReportCharts;",
  chartContext
);
const chartAxis = {min:0, max:1, unit:1};
const chartResult = chartContext.build(
  [[], [..."ABCDEFGHIJK"]],
  {altitude:chartAxis, speed:chartAxis, acceleration:chartAxis, descent:chartAxis, gyro:chartAxis},
  ""
);
const chartColumns = ["C", "E", "D", "CED", "FG", "IJK"];
// Pictures and Excel charts must read the same FLIGHT_RECORD columns.
assert.deepEqual(Array.from(chartResult.images, (columns)=>columns.join("")), chartColumns);
assert.deepEqual(
  Object.values(chartResult.sheetCharts).map((chart)=>chart.series.map((item)=>item.col).join("")),
  chartColumns
);
for(const chart of Object.values(chartResult.sheetCharts)){
  for(const item of chart.series) assert.equal(item.nameCell, "FLIGHT_RECORD!$" + item.col + "$1");
}
assert.match(i18nSource, /hdrFlightPhase:"비행 상태"/);
assert.match(i18nSource, /hdrFlightPhase:"flight_phase"/);

const start = reportSource.indexOf("function flightPhaseCodeFromExportRow");
const end = reportSource.indexOf("function selectFlightRecordWindow", start);
assert.ok(start >= 0 && end > start, "flight phase export helpers not found");
const context = {
  FLIGHT_PHASE_CODE_NAMES:[
    "PRE_FLIGHT",
    "POWERED_FLIGHT",
    "COASTING",
    "DESCENT",
    "LANDED"
  ],
  currentLang:"ko"
};
vm.createContext(context);
vm.runInContext(
  reportSource.slice(start, end) +
  "\nglobalThis.phaseText = flightPhaseTextFromExportRow;",
  context
);
assert.equal(context.phaseText({flight_phase_code:0}, "ko"), "발사 전");
assert.equal(context.phaseText({flight_phase_code:1}, "ko"), "추력 비행");
assert.equal(context.phaseText({flight_phase:"COASTING"}, "ko"), "코스팅");
assert.equal(context.phaseText({flight_phase_code:3}, "en"), "DESCENT");

console.log("Flight-record export regression: PASS (phase column + shifted charts)");
