/* Live 3D position (attitude, acceleration, barometer, GPS) and the steps that prepare a 3D frame from it. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "scripts", "flash7-core.js"), "utf8");
const block = (name)=>source.match(new RegExp("^    (?:let|const) " + name + " = \\{[\\s\\S]*?^    \\};\\n", "m"))[0];
const functionOf = (name)=>source.match(new RegExp("^    function " + name + "\\([\\s\\S]*?^    \\}\\n", "m"))[0];
const between = (from, to)=>source.slice(source.indexOf("    function " + from + "("), source.indexOf("    function " + to + "("));
const PHASES = ["PRE_FLIGHT", "POWERED_FLIGHT", "COASTING", "DESCENT", "LANDED"];

let clock = 1000000;
const context = vm.createContext({
  Date:class extends Date { static now(){ return clock; } }, console,
  document:{documentElement:{getAttribute:()=>"dark"}},
  FLIGHT_PHASES:Object.fromEntries(PHASES.map((name)=>[name, name])),
  readFirmwareFlightPhase:(data)=>data && data.flight_phase ? {phase:data.flight_phase} : null,
  readTelemetryVerticalSpeedMps:()=>NaN,
  parseBaroPressureMpa:()=>NaN,
  extractTelemetryGeo:(data)=>data && data.gps_lat != null ? {lat:data.gps_lat, lon:data.gps_lon, alt:data.gps_alt} : null,
  derivedFlightPhase:{phase:"PRE_FLIGHT"}, currentSt:0, localTplusActive:false, tplusUiActive:false,
  isReplayDataSourceActive:false, simEnabled:false, GYRO_SCENE_FOV_DEG:56
});
vm.runInContext([
  ...[...source.matchAll(/^    const ((?:GYRO|DEG_TO)\w*) = [\s\S]*?;$/gm)].map((match)=>match[0].replace(/^    const /, "var ")),
  ...["clampLocal", "firstFiniteNumber", "vec3Normalize", "vec3Length", "vec3Scale", "quatNormalize", "quatMul", "quatFromAxisAngle", "quatRotateVector", "mat4Mul", "mat4TransformVec4"].map(functionOf),
  "let gyroAttitudeReady = true; let gyroAttitudeQuat = [1,0,0,0];",
  block("gyroPathState"),
  source.slice(source.indexOf("    function getModelRocketHorizontalRangeLimitM("), source.indexOf("    const SIM_SAMPLE_HZ")),
  functionOf("getModelRocketLaunchHorizontalAcceptance"),
  between("pushGyroPathMeters", "updateGyroAttitudeEstimate"),
  between("readGyroRenderScene", "drawGyroRenderFrame").replace(/const GYRO_COMPACT_LENS_SHIFT[^\n]*\n/, "var GYRO_COMPACT_LENS_SHIFT = -0.14;\n"),
  "const initialState = structuredClone(gyroPathState);",
  "function resetState(attitude){ gyroPathState = structuredClone(initialState); gyroAttitudeQuat = attitude || [1,0,0,0]; }"
].join("\n"), Object.assign(context, {structuredClone}));
const state = ()=>vm.runInContext("gyroPathState", context);
const near = (actual, expected, tolerance, text)=>assert.ok(Math.abs(actual - expected) <= tolerance, (text || "") + " " + actual + " != " + expected);

// Sensor Y is the vertical axis of the board; one g at rest.
const step = (phase, altitudeM, {waitMs = 50, ...data} = {})=>{
  clock += waitMs;
  return context.updateGyroPathFusion({ax:0, ay:0, az:1, gx:0, gy:0, gz:0, flight_phase:phase, ...data}, clock, {altitudeM, verticalSpeedMps:NaN, phase});
};
const fly = (attitude, options = {})=>{
  context.resetState(attitude);
  for(let index = 0; index < 20; index++) step("PRE_FLIGHT", 0);
  let altitudeM = 0;
  const rail = [];
  for(let index = 0; index < 40; index++){
    altitudeM += index * .1;
    step("POWERED_FLIGHT", altitudeM, {az:6, ...options});
    assert.equal(state().fusionRailLocked, altitudeM < context.GYRO_FUSION_RAIL_LENGTH_M && index < 12, "on the rail for its length, at most 0.6 s");
    if(state().fusionRailLocked) rail.push(Math.hypot(state().fusionPosX, state().fusionPosZ));
    assert.equal(state().fusionPosY, altitudeM, "the height follows the altitude chart exactly");
  }
  return {altitudeM, rail, x:state().fusionPosX, z:state().fusionPosZ};
};
const lean = (degrees, axis)=>context.quatFromAxisAngle(axis, degrees * Math.PI / 180);

// On the pad the vehicle does not move, and nothing is shown before the first altitude.
context.resetState();
assert.equal(context.updateGyroPathFusion({ax:0, ay:0, az:1, flight_phase:"PRE_FLIGHT"}, clock, {altitudeM:NaN}), false);
for(let index = 0; index < 40; index++) step("PRE_FLIGHT", 3, {ax:.2});
assert.deepEqual([state().fusionPosX, state().fusionPosY, state().fusionPosZ], [0, 0, 0]);
assert.ok(state().fusionAccelBiasX > 1, "the offset of the sensor is learned on the pad");

// Straight up without a lean; a lean moves the vehicle to that side, but not while it is on the rail.
const straight = fly();
near(Math.hypot(straight.x, straight.z), 0, 1e-9, "straight climb");
const right = fly(lean(-10, [0, 0, 1]));
const left = fly(lean(10, [0, 0, 1]));
assert.ok(right.rail.length > 3 && right.rail.every((distance)=>distance === 0), "the rail holds the vehicle");
assert.ok(right.x > 1 && left.x < -1, "the vehicle moves to the side it leans to");
near(right.x, -left.x, 1e-6);

// A gap of more than two seconds does not extrapolate the motion.
const before = [state().fusionPosX, state().fusionPosZ];
step("COASTING", left.altitudeM, {waitMs:2500});
assert.deepEqual([state().fusionPosX, state().fusionPosZ], before);
assert.equal(context.getGyroFusionStepSec(1000, 1050), .05);
assert.deepEqual([context.getGyroFusionStepSec(0, 50), context.getGyroFusionStepSec(1000, 1000), context.getGyroFusionStepSec(1000, 3001)], [0, 0, 0]);
assert.equal(context.getGyroFusionStepSec(1000, 2900), context.GYRO_FUSION_MAX_DT_SEC);

// The climb continues sideways while coasting; the highest point is kept on the way down.
step("COASTING", left.altitudeM + 2);
assert.ok(state().fusionPosX < before[0]);
const top = left.altitudeM + 2;
for(let index = 1; index < 20; index++) step("DESCENT", top - index);
assert.equal(state().fusionApogeeAltitudeM, top);

// At rest after the landing: no speed, and held in place once it stayed still.
for(let index = 0; index < 20; index++) step("LANDED", 0);
assert.deepEqual([state().fusionVelX, state().fusionVelZ], [0, 0]);
for(let index = 0; index < 200; index++) step("LANDED", 0);
assert.equal(state().fusionStationaryLocked, true);
const rest = [state().fusionPosX, state().fusionPosZ];
for(let index = 0; index < 20; index++) step("LANDED", 0);
near(state().fusionPosX, rest[0], 1e-6);
step("LANDED", 0, {gx:900, gy:900});
for(let index = 0; index < 20; index++) step("LANDED", 0, {gx:900, gy:900});
assert.equal(state().fusionStationaryLocked, false, "a vehicle that is moved is not held");

// An unknown altitude is not the altitude zero.
context.resetState();
for(let index = 0; index < 5; index++) step("DESCENT", 120);
step("DESCENT", null);
assert.equal(state().fusionBaroAltM, 120);

// The launch point is where the vehicle stands before the flight: here the board was switched on 400 m away.
{
  const gps = (northM)=>({gps_lat:36 + northM / 111320, gps_lon:127, gps_fix:1});
  context.resetState();
  for(let index = 0; index < 20; index++) step("PRE_FLIGHT", 0, gps(400 + index * 1e-3));
  for(let index = 0; index < 60; index++) step("PRE_FLIGHT", 0, gps(Math.max(0, 400 - index * 10)));
  for(let index = 0; index < 40; index++) step("PRE_FLIGHT", 0, gps(index % 2 * 1e-3));
  near((state().originLat - 36) * 111320, 0, 1, "the launch point follows the vehicle to the pad");
  for(let index = 0; index < 10; index++) step("POWERED_FLIGHT", index * 3, {az:6, ...gps(index)});
  near((state().originLat - 36) * 111320, 0, 1, "and stays there in flight");
  assert.ok(state().fusionGpsRangeEnvelopeM < 20, "distance from the launch point: " + state().fusionGpsRangeEnvelopeM);
}

// A second flight without a restart of the app begins its own trail.
{
  const flight = ()=>{
    for(let index = 0; index < 30; index++) step("PRE_FLIGHT", 0);
    for(let index = 1; index < 30; index++) step("POWERED_FLIGHT", index * 2, {az:6});
    const points = state().points.length;
    for(let index = 29; index > 0; index--) step("DESCENT", index * 2);
    for(let index = 0; index < 10; index++) step("LANDED", 0);
    return points;
  };
  context.resetState();
  const first = flight(), whole = state().points.length;
  assert.ok(whole > first, "the trail of a landed vehicle stays");
  const startedAt = clock;
  assert.equal(flight(), first, "the next flight has as many points as the first");
  assert.ok(state().points.every((point)=>point.ms > startedAt) && state().points[0].y === 0);
}

// The launch state of the board starts the flight even without a flight phase.
assert.equal(context.readGyroFusionPhase({st:3}, null), "POWERED_FLIGHT");
assert.equal(context.readGyroFusionPhase({st:1}, null), "PRE_FLIGHT");
assert.equal(context.readGyroFusionPhase({st:1, flight_phase:"DESCENT"}, {phase:"COASTING"}), "COASTING", "the phase of the chart comes first");

/* 3D frame */
const scene = (changes)=>({showWorldDecor:true, terrainVisible:false, launchPadActive:false, onLaunchRail:false, separation:0, focusEase:0, inExpanded:false, inCameraPreview:false, ...changes});
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const position = {x:2, y:10, z:-4};
const vehicles = (changes)=>({rocketDisplayScale:1, rocketLength:2, rocketRenderPos:position, secondStageRenderPos:position, rocketRotation:identity, recoveryFrame:null, ...changes});
const plain = (value)=>JSON.parse(JSON.stringify(value));
Object.assign(context, {
  gyroGl:{solid:{rocketVisualCenter:[0, 1, 0], rocketStages:{stage1:{visualCenter:[0, 3, 0]}}}, width:800, height:600, projectionMode:"perspective", proj:[]},
  gyroSceneView:{mode:"vehicle", autoFrame:true, userAdjusted:false, metersPerUnit:1},
  gyroCameraState:{distance:5, desiredDistance:5, manualZoomUntilMs:0, panX:1, panY:1, panZ:1},
  getGyroSceneMetersPerUnit:(value)=>value, getGyroSteepViewFactor:()=>1, getGyroCameraPitchDeg:()=>10,
  getGyroCameraMinDistance:()=>1, getGyroCameraMaxDistance:()=>50
});
const target = (...args)=>plain(context.getGyroVehicleLookTarget(...args));
assert.deepEqual(target(scene(), vehicles()), {x:2, y:11, z:-4});
assert.deepEqual(target(scene({focusEase:1}), vehicles()), {x:2, y:13, z:-4}, "a separation moves the view to the first stage");
assert.deepEqual(target(scene(), vehicles({secondStageRenderPos:{x:6, y:20, z:0}})), {x:4, y:16, z:-2}, "both stages share the view");
assert.deepEqual(target(scene(), vehicles({recoveryFrame:{units:2, framing:{offsetM:[2, 4, 6]}}})), {x:3, y:13, z:-1}, "room for the canopy");

const camera = context.gyroCameraState;
const settleDistance = (sceneState, vehicleState, aim)=>{ for(let index = 0; index < 400; index++) context.updateGyroCameraDistance(sceneState, vehicleState, aim); return camera.distance; };
const closeUp = settleDistance(scene(), vehicles(), {compact:false, flightDistance:30});
assert.ok(closeUp > 2 && closeUp < 12 && Math.abs(camera.panX) < 1e-6, "the vehicle fills the view");
context.gyroSceneView.mode = "flight";
near(settleDistance(scene(), vehicles(), {compact:false, flightDistance:30}), 30, 1e-3, "whole flight");
near(settleDistance(scene(), vehicles(), {compact:false, flightDistance:900}), 50, 1e-3, "farthest distance");
camera.manualZoomUntilMs = clock + 1000;
camera.desiredDistance = 7;
near(settleDistance(scene(), vehicles(), {compact:false, flightDistance:30}), 7, 1e-3, "a zoom by hand is kept");

assert.deepEqual(plain(context.getGyroProjectedCenter([1, 2, 0, 3, 6, 0], identity)), [2, 4]);
assert.equal(context.getGyroProjectedCenter([1, 2, 0], [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,-1]), null, "points behind the camera do not count");
const palette = {horizon:[.1, .2, .3]};
const style = plain(context.getGyroRenderStyle(scene({terrainVisible:true}), true, palette));
assert.deepEqual([style.fogColor, style.clear, style.fogFar], [[.1, .2, .3], [.1, .2, .3, 1], 220]);
assert.equal(plain(context.getGyroRenderStyle(scene({showWorldDecor:false, inCameraPreview:true}), false, palette)).clear[3], .03, "the camera shows through the small preview");

console.log("Position fusion regression: PASS (pad, rail, lean, gaps, landing, camera aim and distance)");
