/* Radio link test of ARAEA-I (PDR2 p.87): three runs of ten minutes at 10 Hz. It judges the downlink and its gaps from
 * the packet counters of the ground board. The uplink requests, the receive limit of the radio and the comparison of
 * both boards' logs are not available here; the report lists them as not measured. */
const LINK_TEST = Object.freeze({
  runs:3, runMs:600000, sampleMs:1000, targetHz:10, minReceptionPct:99, maxGapMs:3000, minMarginDb:20
});

function createLinkTestRun(number, startedAtMs){
  return {number, startedAtMs, endedAtMs:0, complete:false, ground:false, counted:false, counters:null,
    received:0, missing:0, checksumErrors:0, rssi:[],
    lastPacketAtMs:startedAtMs, maxGapMs:0, lastFrameAtMs:startedAtMs, maxFrameGapMs:0};
}

// Packet totals of the board since its start; null when the frame has none, as in the simulation.
function readLinkTestCounters(src){
  if(src.fl_rx_frames == null || src.fl_rx_drop == null) return null;
  return {received:Number(src.fl_rx_frames) || 0, missing:Number(src.fl_rx_drop) || 0, checksumErrors:Number(src.fl_crc_errors) || 0};
}

// Takes every frame that the ground board sends to the app, not only the sampled ones.
function recordLinkTestFrame(run, {ground, counters, peerAgeMs, rssiDbm}, now){
  const sinceFrame = now - run.lastFrameAtMs;
  run.maxFrameGapMs = Math.max(run.maxFrameGapMs, sinceFrame);
  run.lastFrameAtMs = now;
  run.ground = ground;
  if(!counters) return;
  const before = run.counters;
  run.counters = counters;
  if(!before) return;
  run.counted = true;
  // A total that went back belongs to a board that started again.
  const grown = (key)=>counters[key] >= before[key] ? counters[key] - before[key] : counters[key];
  const received = grown("received"), missing = grown("missing");
  run.received += received;
  run.missing += missing;
  run.checksumErrors += grown("checksumErrors");
  let gapMs = now - run.lastPacketAtMs;
  if(received > 0){
    const packetAt = now - (peerAgeMs >= 0 && peerAgeMs <= sinceFrame ? peerAgeMs : 0);
    // Several packets since the last one seen here: at worst all missing ones were missing in a row.
    gapMs = (packetAt - run.lastPacketAtMs) * (missing + 1) / (missing + received);
    run.lastPacketAtMs = packetAt;
    if(rssiDbm != null) run.rssi.push(rssiDbm);
  }
  run.maxGapMs = Math.max(run.maxGapMs, gapMs);
}

function finishLinkTestRun(run, endedAtMs){
  run.endedAtMs = endedAtMs;
  run.complete = true;
  run.maxGapMs = Math.max(run.maxGapMs, endedAtMs - run.lastPacketAtMs);
  run.maxFrameGapMs = Math.max(run.maxFrameGapMs, endedAtMs - run.lastFrameAtMs);
}

function evaluateLinkTestRun(run){
  // Packets that a silent rocket never sent are missing too: at least 10 per second are expected.
  const expected = Math.max(run.received + run.missing,
    Math.floor(LINK_TEST.targetHz * (run.endedAtMs - run.startedAtMs) / 1000));
  const receptionOk = run.received * 100 >= expected * LINK_TEST.minReceptionPct;
  const gapOk = run.maxGapMs <= LINK_TEST.maxGapMs;
  return {
    number:run.number, expected, receptionOk, gapOk,
    receptionPct:expected ? Math.min(100, run.received * 100 / expected) : 0,
    rssiP05:calcNumberStats(run.rssi).p05,
    result:!run.ground || !run.counted ? "NOT MEASURED" : receptionOk && gapOk ? "PASS" : "FAIL"
  };
}

function evaluateLinkTest(runs){
  const results = runs.map(evaluateLinkTestRun);
  const having = (result)=>results.filter((entry)=>entry.result === result).map((entry)=>entry.number).join(", ");
  const ko = currentLang === "ko";
  const [grade, verdict] = having("NOT MEASURED")
    ? ["NOT MEASURED", ko ? "지상국 보드가 보낸 패킷 수가 없어 판정할 수 없습니다" : "No packet counters of a ground board"]
    : having("FAIL")
    ? ["FAIL", ko ? "기준 미달 " + having("FAIL") + "회차" : "Run " + having("FAIL") + " below the limits"]
    : results.length < LINK_TEST.runs
    ? ["INCOMPLETE", ko ? LINK_TEST.runs + "회 중 " + results.length + "회만 측정" : results.length + " of " + LINK_TEST.runs + " runs measured"]
    : ["PASS", ko ? "세 번 모두 수신율과 끊김 기준 통과" : "Reception and gap limits met in every run"];
  return {grade, verdict, results};
}

// One line for the operator after each run.
function describeLinkTestRun(run){
  const {receptionPct, result} = evaluateLinkTestRun(run);
  const ko = currentLang === "ko";
  if(result === "NOT MEASURED") return ko ? "지상국 보드가 보낸 패킷 수가 없어 판정할 수 없습니다" : "No packet counters of a ground board";
  return (ko ? "수신율 " : "Reception ") + receptionPct.toFixed(2) + "% · " + (ko ? "최장 끊김 " : "longest gap ") +
    (run.maxGapMs / 1000).toFixed(1) + (ko ? "초 · " + (result === "PASS" ? "합격" : "기준 미달") : " s · " + result);
}

function buildLinkTestRows(runs){
  const {results} = evaluateLinkTest(runs);
  const weakest = calcNumberStats(results.map((entry)=>entry.rssiP05).filter((value)=>value != null)).min;
  const rejected = runs.reduce((sum, run)=>sum + run.checksumErrors, 0);
  const judged = (key)=>results.some((entry)=>entry.result === "NOT MEASURED") ? "NOT MEASURED"
    : results.some((entry)=>!entry[key]) ? "FAIL"
    : results.length < LINK_TEST.runs ? "INCOMPLETE" : "PASS";
  return [
    {cells:["PDR2 P.87 LINK TEST"], style:2},
    ["Run", "Start", "Duration (s)", "Expected packets", "Received", "Missing", "Rejected by checksum", "Reception (%)",
      "Longest gap (s)", "RSSI lower 5% (dBm)", "Longest time without board data (s)", "Result"],
    ...runs.map((run, index)=>{
      const {expected, receptionPct, rssiP05, result} = results[index];
      return [run.number, new Date(run.startedAtMs).toISOString(), reportRound((run.endedAtMs - run.startedAtMs) / 1000, 1),
        expected, run.received, run.missing, run.checksumErrors, reportRound(receptionPct, 2),
        reportRound(run.maxGapMs / 1000, 2), reportRound(rssiP05, 1), reportRound(run.maxFrameGapMs / 1000, 2), result];
    }),
    [],
    {cells:["CRITERIA"], style:2},
    ["Criterion", "Limit", "Result", "Note"],
    ["Downlink reception of every run", ">= " + LINK_TEST.minReceptionPct + " %", judged("receptionOk"),
      "At least " + LINK_TEST.targetHz + " packets per second are expected, so a silent rocket counts as lost packets."],
    ["Longest gap between valid packets", "<= " + (LINK_TEST.maxGapMs / 1000) + " s", judged("gapOk"),
      "When the app got no board data for longer than this, check the gap in the board log."],
    ["Link margin", ">= " + LINK_TEST.minMarginDb + " dB", "NOT MEASURED", weakest == null
      ? "Lower 5 % RSSI minus the measured receive limit of the radio. No RSSI was received."
      : "Lower 5 % RSSI minus the measured receive limit of the radio. Weakest run " + reportText(weakest, 1, " dBm") +
        ": passes when the measured limit is " + reportText(weakest - LINK_TEST.minMarginDb, 1, " dBm") + " or lower."],
    ["Uplink diagnostic requests", "100 per run", "NOT MEASURED", "The boards have no diagnostic request yet."],
    ["Content, number and checksum of accepted packets", "0 errors", "NOT MEASURED",
      "Compare the original logs of both boards. Rejected by checksum on reception: " + rejected + "."],
    ["Duplicate packets", "Counted separately", "NOT MEASURED", "Only the original logs of both boards show them."]
  ];
}
