const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../scripts/ui/shared/flight-charts.js"), "utf8"), context);
const prepare = vm.runInContext("prepareCameraChartSeries", context);
const readRates = vm.runInContext("readCameraGyroRates", context);
assert.deepEqual(Array.from(readRates({gx:0, gyro_y:-2, gz_dps:3.25})), [0,-2,3.25]);
assert.ok(Array.from(readRates(null)).every(Number.isNaN), "missing gyro is a gap, not a false zero-rate stability signal");
assert.ok(Number.isNaN(readRates({gx:"invalid"})[0]));

const sources = [[-1,null,1],[-80,80],[NaN,0],[1,1.1]];
const before = sources.map(values=>values.slice());
const prepared = prepare(sources.map((source,index)=>({
  source, scaleGroup:index < 3 ? "gyro" : "gforce",
  symmetric:index < 3, minSpan:index < 3 ? 10 : 0.5, unit:index < 3 ? "°/s" : "g"
})));
assert.equal(prepared.series[0].group, prepared.series[1].group, "gyro axes must share a scale for amplitude comparison");
assert.equal(prepared.series[0].group, prepared.series[2].group);
assert.notEqual(prepared.series[0].group, prepared.series[3].group, "g and degrees/second require separate scales");
const gyroRange = prepared.series[0].group.range;
assert.equal(gyroRange.min, -gyroRange.max, "gyro scale must be centered on zero");
assert.ok(gyroRange.max >= 80 && gyroRange.min <= -80);
assert.ok(Number.isNaN(prepared.series[0].raw[1]), "missing samples must break a trace");
assert.deepEqual(sources, before, "plot preparation must not mutate recorded samples");
const quiet = prepare([{source:[0,0.001,-0.001], scaleGroup:"gyro", symmetric:true, minSpan:10}]);
assert.ok(quiet.series[0].group.range.span >= 10, "tiny gyro noise must not expand to the full plot height");
const limited = prepare([{source:Array.from({length:1200},(_,index)=>index)}]);
assert.equal(limited.series[0].raw.length, 1000, "drawing cost must remain bounded");
const vibration = Array.from({length:300},(_,index)=>Math.sin(index / 5) * 2);
vibration[150] = 1400;
const vibrationBefore = vibration.slice();
const focusedDefs = [{source:vibration, scaleGroup:"gyro", minSpan:10, symmetric:true, focusRange:true}];
const detail = prepare(focusedDefs, {detail:true}).groups[0];
const full = prepare(focusedDefs, {detail:false}).groups[0];
assert.ok(detail.range.max < 20, "isolated peaks must not flatten normal vibration in DETAIL");
assert.equal(detail.max, 1400, "actual peak magnitude must remain available to the peak indicator");
assert.equal(detail.clipped, true, "focused ranges must explicitly mark overflow");
assert.ok(full.range.max > 1400 && !full.clipped, "FULL must include every original peak");
assert.deepEqual(vibration, vibrationBefore, "focus view must never alter flight samples");
assert.ok(prepare([{source:[0,0], zeroFloor:true, minSpan:1}]).groups[0].range.min >= 0, "speed/g scales must not imply negative magnitudes");

// Scale numbers: round, inside the range, never one alone, and never more than there is room for.
const ticks = vm.runInContext("cameraChartTicks", context), scaleText = vm.runInContext("formatCameraChartScale", context);
const list = (min, max, count)=>Array.from(ticks({min, max, span:max - min}, count), tick=>scaleText(tick, false)).join(" ");
assert.equal(list(0, 3600, 5), "0 1,000 2,000 3,000");
assert.equal(list(-44.8, 44.8, 3), "-40 0 40");
assert.equal(list(0, .62, 4), "0.0 0.2 0.4 0.6");
assert.equal(scaleText({value:2500, digits:0}, true), "2.5k");
for(let index = 0;index < 4000;index++){
  const span = Math.pow(10, -2 + index % 70 / 10), min = Math.sin(index * 12.9898) * span * 3, count = 3 + index % 4;
  const found = Array.from(ticks({min, max:min + span, span}, count), tick=>tick.value);
  assert.ok(found.length >= 2 && found.length <= count, JSON.stringify([min, span, count, found]));
  assert.ok(found.every(value=>value >= min - span * 1e-6 && value <= min + span * (1 + 1e-6)));
}
// Drawing: both scales keep clear of the lines, and a peak note wins over the time span when they do not fit.
const draw = vm.runInContext("drawCameraTelemetryChart", context);
function paint(width, height, definitions, options){
  const texts = [], xs = [];
  const ctx = new Proxy({measureText:text=>({width:text.length * 6}), fillText:(text, x, y)=>texts.push({text, x, y}), moveTo:x=>xs.push(x), lineTo:x=>xs.push(x)},
    {get:(target, key)=>target[key] || (()=>{}), set:()=>true});
  context.window = {devicePixelRatio:1};
  draw({clientWidth:width, clientHeight:height, width:0, height:0, getBoundingClientRect:()=>({width, height}), getContext:()=>ctx, closest:()=>null, setAttribute(){}}, definitions, options);
  assert.ok(texts.every(item=>item.y >= 0 && item.y <= height && item.x >= 0 && item.x <= width));
  return {words:texts.map(item=>item.text), left:Math.min(...xs), right:Math.max(...xs)};
}
const flight = [{source:[0,1500,3000], scaleGroup:"altitude", unit:"m"}, {source:[0,300,10], scaleGroup:"speed", unit:"m/s", zeroFloor:true}];
let painted = paint(420, 200, flight, {times:[1000,16000,31000]});
for(const word of ["m", "m/s", "3,000", "200", "-30s", "현재"]) assert.ok(painted.words.includes(word), word + " in " + painted.words);
assert.ok(painted.left >= 30 && painted.right <= 400, "numbers stand beside the plot");
painted = paint(140, 170, focusedDefs, {detail:true, times:[0,30000]});
assert.ok(painted.words.some(word=>word.startsWith("PEAK 1.4k")) && !painted.words.includes("현재"));
painted = paint(420, 200, [{source:[], scaleGroup:"altitude", unit:"m"}, {source:[], scaleGroup:"speed", unit:"m/s"}], {times:[]});
assert.deepEqual(painted.words, [], "no numbers without data");

console.log("FLASH7 flight charts: PASS (scale numbers, gyro scale, unit separation, gaps, DETAIL/FULL peak preservation, bounded history)");
