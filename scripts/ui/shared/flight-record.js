/* Flight record for the RECOVERY panel of the telemetry view: peaks, ejection outputs, descent speed and the distance
 * from the launch point. Read only. The main screen keeps it, so a display that joins late still gets the whole flight. */
const FLIGHT_RECORD = Object.freeze({
  gapMs:1500,          // after a longer pause the moment of an event is only approximate
  positionAgeMs:5000,  // older GPS fixes are shown as the last known position
  // Allowed descent speed of a one-stage mission: IREC DTEG 6.3.3 under the Drogue, 6.4.3 under the Main.
  // ui/desktop/recovery-summary.html shows the two upper limits.
  drogueMinMps:20, drogueMaxMps:40, mainMaxMps:11,
  // DTEG 6.4.1: 1,500 ft above the launch point. Both RRC3+ open the Main there, which this app cannot see.
  mainMaxAltitudeM:457.2,
  warningHoldMs:1000,  // a warning needs the speed to stay outside for this long (assumption)
  openingMs:5000,      // time a canopy gets to reach its speed (assumption)
  leftPadM:30          // a board that is moved or tested on the ground stays below this height (assumption)
});
function createFlightRecord(source = ""){
  return {source, seenMs:null, st:0, phase:null, primary:false, secondary:false, padCandidate:null, padAltitudeM:null,
    inFlight:false, launchMs:null, peakAltitudeM:null, peakSpeedMps:null, peakMach:null, drogue:null, main:null, firstChannel:0, firedOutputs:0,
    descentMps:null, warning:null, warningSinceMs:null, mainTooHigh:false, landed:false, pad:null, position:null, positionMs:null};
}
let flightRecord = createFlightRecord();

function flightRecordSource(){
  return isReplayDataSourceActive || isReplayScreenActive ? "replay" : simEnabled ? "sim" : "live";
}
// "fast", "slow" or null. The fall before the Drogue output has the upper limit only: it starts at zero. So has the one
// below the Main height, where an RRC3+ may have opened the Main already.
function checkFlightDescent(record, now, altitudeM){
  if(record.descentMps == null) return null;
  const opened = output=>!!output && now - output.receivedMs >= FLIGHT_RECORD.openingMs;
  if(record.main) return record.descentMps > FLIGHT_RECORD.mainMaxMps && opened(record.main) ? "fast" : null;
  if(record.descentMps > FLIGHT_RECORD.drogueMaxMps) return "fast";
  return altitudeM > FLIGHT_RECORD.mainMaxAltitudeM && record.descentMps < FLIGHT_RECORD.drogueMinMps && opened(record.drogue) ? "slow" : null;
}

// Clears the flight, not what is known about the board: its last state, its signals and where it stands.
function clearFlightRecord(){
  const {seenMs, st, phase, primary, secondary, padCandidate, padAltitudeM, firedOutputs} = flightRecord;
  flightRecord = Object.assign(createFlightRecord(flightRecord.source), {seenMs, st, phase, primary, secondary, padCandidate, padAltitudeM, firedOutputs});
}

// One received sample as plain values; unknown ones are null. "now" is the clock of the source (recorded time in a replay).
function updateFlightRecord({source, now, st, phase, altitudeM, speedMps, verticalSpeedMps, boardApogeeM, position, primary, secondary, channel, outputs = 0, singleStage}){
  if(flightRecord.source !== source) flightRecord = createFlightRecord(source);
  const previous = flightRecord, first = previous.seenMs == null, late = first || now - previous.seenMs > FLIGHT_RECORD.gapMs;
  const used = previous.inFlight || previous.launchMs != null || !!previous.drogue || !!previous.main;
  const ignition = st === 2 && previous.st !== 2, liftoff = phase === 1 && previous.phase === 0;
  const uncounted = ignition && previous.st !== 1, simulationEnded = source === "sim" && st === 0 && phase === 0 && previous.inFlight;
  // A new flight starts with a countdown, or with ignition or lift-off when the igniter is not fired by the app.
  if(used && (st === 1 || uncounted || (liftoff && (previous.landed || previous.drogue)) || simulationEnded)) clearFlightRecord();
  const record = flightRecord;

  // A pyro output that was on stays known until the next start, so that a test on the ground is not taken for an
  // ejection of the flight after it. Lift-off is a start only without a sequence of the app: what fired during the
  // countdown has to stay visible.
  const started = (st === 1 && previous.st !== 1) || uncounted || simulationEnded ||
    (phase >= 1 && previous.phase === 0 && previous.st === 0);
  record.firedOutputs = (started ? 0 : record.firedOutputs) | outputs;

  if(record.launchMs == null && !late && (ignition || liftoff)) record.launchMs = now;
  if(phase === 0 && position) record.padCandidate = position;
  if(phase === 0 && altitudeM != null) record.padAltitudeM = altitudeM;
  if(phase >= 1 && !record.inFlight){
    record.inFlight = true;
    record.pad = record.padCandidate;
  }
  if(record.inFlight && phase >= 1 && phase <= 3){
    if(altitudeM != null) record.peakAltitudeM = Math.max(altitudeM, record.peakAltitudeM ?? altitudeM);
    if(speedMps != null){
      record.peakSpeedMps = Math.max(speedMps, record.peakSpeedMps ?? speedMps);
      record.peakMach = Math.max(calculateFlightMach(record, speedMps, altitudeM), record.peakMach ?? 0);
    }
  }
  // The board keeps its own apogee, which survives a radio gap at the top.
  if(record.inFlight && phase >= 3 && boardApogeeM > 0) record.peakAltitudeM = Math.max(boardApogeeM, record.peakAltitudeM ?? boardApogeeM);

  // An output counts when it appears. One that was already there with the first sample has no known time.
  const output = ()=>({receivedMs:now, altitudeM:first ? null : altitudeM, approximate:!first && late,
    seconds:first || record.launchMs == null ? null : (now - record.launchMs) / 1000});
  if(primary && !record.primary && !record.drogue){ record.drogue = output(); record.firstChannel = channel; }
  if(secondary && !record.secondary && !record.main) record.main = output();
  record.mainTooHigh = singleStage && record.main?.altitudeM > FLIGHT_RECORD.mainMaxAltitudeM;

  record.landed = phase === 4;
  record.descentMps = phase === 3 && verticalSpeedMps != null ? Math.max(0, -verticalSpeedMps) : null;
  const warning = singleStage ? checkFlightDescent(record, now, altitudeM) : null;
  if(warning !== record.warning) Object.assign(record, {warning, warningSinceMs:warning ? now : null});

  if(position){ record.position = position; record.positionMs = now; }
  Object.assign(record, {seenMs:now, st, phase, primary, secondary});
}

// True from shortly after lift-off until the board is back in its state before a flight, so also after the landing.
function hasRocketLeftPad(){
  const record = flightRecord;
  return record.source === flightRecordSource() && isFlightModeUi() && record.inFlight && record.phase !== 0 &&
    record.peakAltitudeM != null && record.peakAltitudeM - (record.padAltitudeM || 0) >= FLIGHT_RECORD.leftPadM;
}

// Collects those values from a telemetry sample. Two-stage missions report their ejections through stage 1.
function recordFlightTelemetry(data, motionData, {now, st, phaseInfo, altitudeM, speedMps}){
  const finite = value=>value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
  const singleStage = isSingleStageMission(), signals = (stageTelemetryModeActive && stageTelemetryStore[1].data) || data;
  const report = readEjectionReport(signals), channel = parachuteDeployLatched ? parachuteDeployChannel : 0;
  const phase = phaseInfo ? FLIGHT_PHASE_CODE_NAMES.indexOf(phaseInfo.phase) : -1;
  const reportedRate = readTelemetryVerticalSpeedMps(motionData);
  const geo = Number(motionData.gps_fix ?? 1) !== 0 && !(Number(motionData.gps_age_ms) > FLIGHT_RECORD.positionAgeMs)
    ? extractTelemetryGeo(motionData, {koreaOnly:false}) : null;
  updateFlightRecord({
    source:flightRecordSource(), now, st, phase:phase < 0 ? null : phase, singleStage, channel,
    altitudeM:finite(altitudeM), speedMps:finite(speedMps), boardApogeeM:finite(motionData.apogee_m),
    outputs:Math.max(0, finite(signals.r ?? signals.rly) ?? 0),
    verticalSpeedMps:finite(Number.isFinite(reportedRate) ? reportedRate : phaseInfo?.verticalSpeedMps),
    position:geo ? {lat:geo.lat, lon:geo.lon, altM:finite(geo.alt)} : null,
    primary:report.primary || channel > 0 || (!singleStage && missionAlarmSignalsPrimaryDeployment(signals)),
    secondary:report.secondary || (channel > 0 && flightRecord.firstChannel > 0 && channel !== flightRecord.firstChannel) ||
      (!singleStage && missionAlarmSignalsSecondaryDeployment(signals))
  });
}

// Mach number in the standard atmosphere. The speed of sound follows the height above sea level: launch point plus altitude.
function calculateFlightMach(record, speedMps, altitudeM){
  const launchPoint = record.pad || record.padCandidate;
  const heightM = Math.max(0, Math.min(11000, (launchPoint?.altM || 0) + (altitudeM || 0)));
  return speedMps / (20.0468 * Math.sqrt(288.15 - .0065 * heightM));
}
function getFlightMach(speedMps, altitudeM){
  if(speedMps == null) return null;
  return calculateFlightMach(flightRecord.source === flightRecordSource() ? flightRecord : createFlightRecord(), speedMps, altitudeM);
}

// Bit mask of the pyro outputs that were on since the last start, also in a test on the ground.
function getFiredPyroOutputs(){
  return flightRecord.source === flightRecordSource() ? flightRecord.firedOutputs : 0;
}

// Part of the display snapshot. null before the flight and when the record belongs to another data source.
function buildFlightRecordSnapshot(){
  const record = flightRecord;
  if(record.source !== flightRecordSource() || !(record.inFlight || record.drogue || record.main)) return null;
  const output = item=>item && {seconds:item.seconds, altitudeM:item.altitudeM, approximate:item.approximate};
  const range = record.inFlight && record.pad && record.position
    ? window.Flash7.recovery.bearingDistance(record.pad, record.position) : null;
  return {
    inFlight:record.inFlight, landed:record.landed, peakAltitudeM:record.peakAltitudeM, peakSpeedMps:record.peakSpeedMps, peakMach:record.peakMach,
    drogue:output(record.drogue), main:output(record.main),
    descentMps:record.descentMps,
    descentWarning:record.warning && record.seenMs - record.warningSinceMs >= FLIGHT_RECORD.warningHoldMs ? record.warning : null,
    mainTooHigh:record.mainTooHigh,
    launchPointKnown:!!record.pad, distanceM:range ? range.distanceM : null, bearingDeg:range ? range.bearingDeg : null,
    positionOld:!!range && record.seenMs - record.positionMs > FLIGHT_RECORD.positionAgeMs
  };
}
