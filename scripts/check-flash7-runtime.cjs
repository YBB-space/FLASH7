#!/usr/bin/env node
/* Static structural checks for the split FLASH7 classic-script runtime. */
const fs = require("fs");
const path = require("path");
const {renderSource} = require("./flash7-sources.cjs");

const root = path.resolve(__dirname, "..");
const {runtimeModules} = require("../flash7-loader.js");

function fail(message){
  console.error("FLASH7 runtime check failed: " + message);
  process.exitCode = 1;
}

const loader = fs.readFileSync(path.join(root, "flash7-loader.js"), "utf8");
let previousIndex = -1;
for(const name of runtimeModules){
  const filePath = path.join(root, "scripts", name);
  if(!fs.existsSync(filePath)){
    fail("missing runtime module " + name);
    continue;
  }
  const loaderIndex = loader.indexOf('"' + name + '"');
  if(loaderIndex < 0){
    fail("loader manifest is missing " + name);
  }else if(loaderIndex <= previousIndex){
    fail("loader order is invalid at " + name);
  }
  previousIndex = loaderIndex;
}

try{
  const combined = runtimeModules
    .map((name)=>fs.readFileSync(path.join(root, "scripts", name), "utf8"))
    .join("\n");
  new Function(combined);
  const bundlePath = path.join(root, "flash7.runtime.js");
  if(!fs.existsSync(bundlePath)){
    fail("generated flash7.runtime.js is missing");
  }else{
    const expectedBundle =
      "/* Generated FLASH7 runtime bundle. Edit the sources listed in flash7-loader.js. */\n" +
      combined;
    const bundle = fs.readFileSync(bundlePath, "utf8");
    if(bundle !== expectedBundle){
      fail("flash7.runtime.js is stale; run node scripts/build-flash7-runtime.cjs");
    }
  }
}catch(error){
  fail("combined runtime does not parse: " + error.message);
}

const cssSourceRoot = path.join(root, "styles", "src");
const cssSources = fs.readdirSync(cssSourceRoot)
  .filter((name)=>/^\d{2}-.+\.css$/i.test(name))
  .sort();
const expectedCss = cssSources
  .map((name)=>renderSource("styles/src/" + name))
  .join("");
const generatedCss = fs.readFileSync(path.join(root, "styles", "flash7-app.css"), "utf8");
if(expectedCss !== generatedCss){
  fail("styles/flash7-app.css is stale; run node scripts/build-flash7-css.cjs");
}

const html = fs.readFileSync(path.join(root, "flash7.html"), "utf8");
if(fs.readFileSync(path.join(root, "split-display.html"), "utf8") !== renderSource("ui/desktop/split-display.html")){
  fail("split-display.html is stale; run node scripts/build-flash7-html.cjs");
}
if(fs.readFileSync(path.join(root,"mission.html"),"utf8") !== renderSource("ui/shared/mission-viewer.html")) fail("mission.html is stale; run npm run build.");
new Function(fs.readFileSync(path.join(root,"scripts/ui/mobile/mission-viewer.js"),"utf8"));
new Function(fs.readFileSync(path.join(root, "scripts/ui/desktop/split-display.js"), "utf8"));
new Function(fs.readFileSync(path.join(root, "scripts/ui/shared/attitude-view.js"), "utf8"));
if(html !== renderSource("ui/shared/document.html")){
  fail("flash7.html is stale; run node scripts/build-flash7-html.cjs");
}
if(/\son(?:click|change|input|submit)=/i.test(html)){
  fail("inline DOM event handlers remain in flash7.html");
}
if(!html.includes("flash7-loader.js")){
  fail("flash7.html does not reference the dedicated runtime loader");
}
if(!html.includes("styles/flash7-app.css")){
  fail("flash7.html does not reference the dedicated application stylesheet");
}
if(!html.includes("scripts/flash7-watchdog.js")){
  fail("external boot watchdog is not referenced by flash7.html");
}

const coreSource = fs.readFileSync(
  path.join(root, "scripts", "flash7-core.js"),
  "utf8"
);
if(!coreSource.includes("state.uiAttitudeQuat = quatFromVehicleUiEuler(")){
  fail("stage telemetry no longer records the canonical gyro UI transform");
}
if(!coreSource.includes("gyroStagePathStates[1].uiAttitudeQuat") ||
   !coreSource.includes("gyroStagePathStates[2].uiAttitudeQuat")){
  fail("dual-stage gyro rendering no longer uses the UI attitude transform");
}
if(/const\s+primaryPathQuat\s*=\s*gyroStagePathStates\[1\]\.attitudeQuat/.test(coreSource)){
  fail("trajectory attitude is being applied directly to the gyro UI model");
}

if(!process.exitCode){
  const bytes = runtimeModules.reduce(
    (sum, name)=>sum + fs.statSync(path.join(root, "scripts", name)).size,
    0
  );
  console.log(
    "FLASH7 runtime structure OK · " +
    runtimeModules.length + " modules · " +
    bytes.toLocaleString("en-US") + " bytes"
  );
}
