/* FLASH7 runtime module: flash7-telemetry.js. Loaded in manifest order by flash7-loader.js. */
    let quickAltitudeRateHistory = [];
    let quickVelocityHistory = [];
    let quickSpeedHistory = [];
    let gyroSpeedHistory = [];
    const SAMPLE_HISTORY_MAX = 10000;
    const RAW_LOG_MAX   = 34000;
    const HISTORY_TRIM_CHUNK = 256;
    const IGN_PRESSURE_WINDOW_THRESHOLD_MPA = 0.3;
    const IGN_PRE_WINDOW_MS    = 2000;
    const IGN_POST_WINDOW_MS   = 1000;
    let prevStForIgn = 0;
    const missionAlarmEventKeys = new Set();
    // Alarms that came since the last row of the flight data; the next row takes them along.
    let missionAlarmsForNextRow = [];
    const CHART_HISTORY_MAX  = 2000;
    // Keep the main console and OBS HUD on the same visible sample cadence.
    // 50 Hz live telemetry becomes 25 Hz UI, while 60 fps replay rendering
    // settles near 30 Hz without running the full DOM path for every packet.
    const UI_SAMPLE_SKIP     = 2;
    // Up to this rate every packet is shown, like the ten per second that ARAEA-I sends over the radio.
    const UI_EVERY_SAMPLE_MAX_HZ = 30;
    // Below the ~33 ms between display updates; at 40 every other update was skipped and charts ran at 15 per second.
    const CHART_MIN_INTERVAL = 30;
    let lastChartRedraw = 0;
    let telemetryUiSampleCounter = 0;
    let rxWindowStartMs = 0;
    let rxWindowCount = 0;
    let sampleRateWindowStartMs = 0;
    let sampleRateWindowCount = 0;
    let lastSampleTimelineMs = NaN;
    function createBoardClock(){
      return {session:"", uptimeMs:NaN, timeMs:NaN, hostMs:0, offsetMs:0};
    }
    let boardClock = createBoardClock();
    let newestSample = {source:"", uptimeMs:NaN, hostMs:0, data:null, repeats:0};
    let prevSwState = null;
    let prevIcState = null;
    let prevGsState = null;
    let prevSmState = null;
    let localTplusStartMs = null;
    let igniterAbortSent = false;
    let lastLockoutToastMs = 0;
    let lastLoadcellErrorActive = null;
    // PERF load is an instant ratio (ct/lt) sampled at high rate.
    // Light smoothing avoids visually misleading 100%/40% flapping.
    const PERF_LOAD_EMA_ALPHA = 0.18;
    const THRUST_GAUGE_MAX_KGF = 10;
    const THRUST_GAUGE_MAX_LBF = 22;
    let lastLoadcellReadyFlag = null;
    let lastLoadcellHzDisplay = 0;
    let lastLoadcellHzDisplayMs = 0;
    const LOADCELL_HZ_FAULT_MIN = 1;
    const LOADCELL_HZ_FAULT_HOLD_MS = 4000;
    const LOADCELL_HZ_DISPLAY_HOLD_MS = 1500;
    const LOADCELL_ERROR_TOAST_HOLD_MS = 2500;
    const LOADCELL_ERROR_TOAST_DEBOUNCE_MS = 30000;
    const REBOOT_WAIT_MIN_VISIBLE_MS = 1200;
    let loadcellRateLowSinceMs = 0;
    let loadcellErrorSinceMs = 0;
    let lastLoadcellErrorToastMs = 0;

    let stage2EarlyApogeeCommandBusy = false;

    function setStage2EarlyApogeeOverlayVisible(visible){
      const overlay = el.stage2EarlyApogeeOverlay || document.getElementById("stage2EarlyApogeeOverlay");
      if(!overlay) return;
      overlay.setAttribute("aria-hidden", visible ? "false" : "true");
      setOverlayVisible(overlay, !!visible);
      if(visible){
        const button = el.stage2EarlyApogeeEject || document.getElementById("stage2EarlyApogeeEject");
        if(button && !stage2EarlyApogeeCommandBusy){
          requestAnimationFrame(()=>button.focus({preventScroll:true}));
        }
      }
    }

    function showStage2EarlyApogeeWarning(){
      if(isReplayDataSourceActive || simEnabled) return;
      stage2EarlyApogeeCommandBusy = false;
      const button = el.stage2EarlyApogeeEject || document.getElementById("stage2EarlyApogeeEject");
      if(button){
        button.disabled = false;
        button.textContent = "2단 강제 사출";
      }
      setStage2EarlyApogeeOverlayVisible(true);
    }

    function hideStage2EarlyApogeeWarning(){
      if(stage2EarlyApogeeCommandBusy) return;
      setStage2EarlyApogeeOverlayVisible(false);
    }

    async function confirmStage2EarlyApogeeEjection(){
      if(stage2EarlyApogeeCommandBusy) return;
      const button = el.stage2EarlyApogeeEject || document.getElementById("stage2EarlyApogeeEject");
      stage2EarlyApogeeCommandBusy = true;
      if(button){
        button.disabled = true;
        button.textContent = "2단부에 명령 전송 중…";
      }
      const path = typeof hardwareControlPathForNode === "function"
        ? hardwareControlPathForNode("/stage2_force_eject", 2)
        : "/stage2_force_eject?node=2";
      const result = await sendCommand({http:path, ser:path}, true);
      if(result && result.ok){
        if(button) button.textContent = "강제 사출 명령 전송됨";
        showToast("2단 강제 사출 명령을 보냈습니다\n서보가 움직였는지 확인하세요.", "warn", {
          key:"stage2-early-apogee-force-sent",
          duration:6000
        });
        addLogLine("[STAGE 2] 조기 어포지 운영자 강제 사출 명령 전송", "MISSION");
        setTimeout(()=>{
          stage2EarlyApogeeCommandBusy = false;
          setStage2EarlyApogeeOverlayVisible(false);
        }, 550);
        return;
      }
      stage2EarlyApogeeCommandBusy = false;
      if(button){
        button.disabled = false;
        button.textContent = "2단 강제 사출";
      }
      const reason = String(
        (result && result.reason) ||
        (result && result.httpResult && result.httpResult.reason) ||
        "보드 응답 없음"
      );
      showToast("2단 강제 사출 명령을 보내지 못했습니다\n" + noticeReason(reason), "error", {
        key:"stage2-early-apogee-force-failed",
        duration:7000
      });
    }

    // =====================
    // 공통: 샘플 수신 처리
    // =====================
    // One-stage wording for the board events that name a stage. The board keeps sending its two-stage names.
    const SINGLE_STAGE_ALARM_TITLES = Object.freeze({
      "Backup deployment":"예비 시간이 되어 Drogue 사출을 실행했습니다",
      "Coasting backup":"예비 시간이 되어 Drogue 사출을 실행했습니다",
      "Forced separation":"강제 Drogue 사출을 실행했습니다",
      "Stage separation fault":"Drogue 사출에 실패했습니다",
      "Servo 1 failed":"Drogue 사출에 실패했습니다",
      "Secondary deployment":"Main 사출을 실행했습니다",
      "Stage-1 ejection":"Main 사출을 실행했습니다",
      "Stage-1 ejection fault":"Main 사출에 실패했습니다",
      "Servo 2 failed":"Main 사출에 실패했습니다",
      "Interstage link lost":"예비 사출 순서로 진행합니다"
    });
    const SINGLE_STAGE_ALARM_MESSAGES = Object.freeze({
      "Stage-1 ejection fallback uses separation time.":"Drogue 사출 시각을 기준으로 Main 사출을 실행합니다.",
      "No coasting by T+2.0s. Backup deploy started.":"T+2.0초까지 코스팅 미감지 · 예비 Drogue 사출을 실행했습니다.",
      "Filtered coasting confirmed. Separation executed.":"필터링된 코스팅 확인 · Drogue 사출을 실행했습니다."
    });
    // The present firmware ejects with servos 1 and 2, while ARAEA-I is to fire pyros CH2 and CH3. Until a board
    // reports a fired pyro, the text names the output by its place in the order and claims neither.
    function ejectionChannelText(text){
      return text
        .replace(/서보 (?:CH)?([12])[을를] (?:(?:80°로 |설정한 각도로 )?움직였|85도로 작동했)습니다/, "$1번 사출 출력으로 신호를 보냈습니다")
        .replace(/서보 (?:CH)?([12])([이가은는을를]?)/g, (_all, output, particle)=>
          output + "번 사출 출력" + ({"가":"이", "는":"은", "를":"을"}[particle] || particle));
    }
    function singleStageMissionAlarm(title, message, localized){
      return {
        title:SINGLE_STAGE_ALARM_TITLES[title] || localized.title,
        message:SINGLE_STAGE_ALARM_MESSAGES[message] || ejectionChannelText(
          missionStageText(localized.message).replace("ARM이나 단 분리 장치", "ARM이나 사출 장치"))
      };
    }
    function localizeFirmwareMissionAlarm(rawTitle, rawMessage){
      const title = normalizeMissionAlarmTitle(rawTitle);
      const message = normalizeMissionAlarmMessage(rawMessage);
      const titles = {
        "Launch detected":"발사가 감지됐습니다",
        "Early coasting":"연소가 예상보다 일찍 끝났습니다",
        "Coasting confirmed":"연소가 끝난 것을 확인했습니다",
        "Coasting detect fail":"연소가 끝났는지 확인하지 못했습니다",
        "Backup deployment":"예비 시간이 되어 단 분리를 실행했습니다",
        "Servo 1 failed":"서보 1을 움직이지 못했습니다",
        "Secondary deployment":"2차 사출을 실행했습니다",
        "Servo 2 failed":"서보 2를 움직이지 못했습니다",
        "ARM contact fault":"ARM 신호가 불안정합니다",
        "ARM unsafe":"ARM이 풀려 있습니다",
        "Launch detection fault":"발사 감지에 문제가 있습니다",
        "Launch validation fault":"발사됐는지 확인하지 못했습니다",
        "ARM authority confirmed":"발사가 확인됐습니다",
        "T+ started":"비행 시간을 재기 시작했습니다",
        "Stage separation fault":"단 분리에 실패했습니다",
        "Forced separation":"강제 단 분리를 실행했습니다",
        "Coasting backup":"예비 시간이 되어 단 분리를 실행했습니다",
        "Stage-1 ejection":"1단 사출을 실행했습니다",
        "Stage-1 ejection fault":"1단 사출에 실패했습니다",
        "Stage-2 ignition":"2단 점화를 실행했습니다",
        "Stage-2 ejection":"2단 사출을 실행했습니다",
        "Stage-2 apogee ejection":"최고점에서 2단 사출을 실행했습니다",
        "Stage-2 ejection backup":"예비 시간이 되어 2단 사출을 실행했습니다",
        "Stage-2 ejection fault":"2단 사출에 실패했습니다",
        "Stage-2 early apogee ignored":"너무 이른 2단 최고점 신호를 무시했습니다",
        "Stage-2 forced ejection":"2단 강제 사출을 실행했습니다",
        "Stage-2 separation":"2단 분리가 감지됐습니다",
        "Forced timed mission":"강제 미션을 시작했습니다",
        "Mission standby":"발사를 기다리는 중입니다",
        "Interstage link lost":"1단과 2단의 통신이 끊겼습니다"
      };
      let localizedTitle = titles[title] || "";
      // Firmware alarm fields are fixed-size and a long title may arrive
      // truncated. Match that known prefix instead of exposing it in English.
      if(!localizedTitle && /^Stage-2 separation con/i.test(title)){
        localizedTitle = "2단 분리가 확인됐습니다";
      }
      let localizedMessage = message;
      const delayMatch = message.match(/^ARM released\. Ignition delay (\d+) ms\.$/i);
      if(delayMatch){
        localizedMessage = "ARM이 풀렸습니다. " + delayMatch[1] + "ms 뒤에 점화합니다.";
      }else if(/^ARM input is unstable during flight\./i.test(message)){
        localizedMessage = "비행 중이라 회수 동작은 그대로 계속됩니다.";
      }else if(/^ARM input is unstable\./i.test(message)){
        localizedMessage = "커넥터, 센서, 배선을 확인하세요.";
      }else if(/^Stage-1 physical ARM released/i.test(message)){
        localizedMessage = "1단 ARM이 풀린 시각을 이륙 시각(T+0)으로 정했습니다.";
      }else if(/^Thrust flight detected; waiting up to 1 s/i.test(message)){
        localizedMessage = "추력이 감지됐습니다. 1초 안에 ARM이 풀리는지 확인합니다.";
      }else if(/^Thrust flight preceded ARM release/i.test(message)){
        localizedMessage = "추력이 먼저 감지되어 그 시각을 이륙 시각(T+0)으로 정했습니다.";
      }else if(/^Physical ARM release confirmed the thrust-detected T\+\./i.test(message)){
        localizedMessage = "ARM이 풀린 것을 확인했습니다. 미션을 계속합니다.";
      }else if(/^No ARM release within 1 s of thrust/i.test(message)){
        localizedMessage = "추력이 감지됐지만 1초 안에 ARM이 풀리지 않아 다시 미션 대기로 돌아갔습니다.";
      }else if(/^Stage-1 T\+ event received\./i.test(message)){
        localizedMessage = "1단에서 이륙 신호를 받았습니다.";
      }else if(/^Stage-1 separation event recovered/i.test(message)){
        localizedMessage = "놓친 이륙 시각을 1단 분리 신호로 다시 계산했습니다.";
      }else if(/^Stage link lost; local powered-flight fallback/i.test(message)){
        localizedMessage = "1단과 통신이 끊겨 2단이 직접 감지한 추력으로 이륙 시각을 정했습니다.";
      }else if(/^Virtual T\+ started\. No pyro output/i.test(message)){
        localizedMessage = "점화는 하지 않고 서보만 실제로 움직입니다.";
      }else if(/^Mission standby rejected\. (?:Physical ARM|ARM\/separation mechanism) is released/i.test(message)){
        localizedMessage = "ARM이나 단 분리 장치가 풀려 있어 미션 대기를 시작하지 않고 안전 모드를 켰습니다.";
      }else if(/^Hall sensor confirmed magnet departure\./i.test(message)){
        localizedMessage = "분리 감지 센서가 2단이 떨어진 것을 확인했습니다.";
      }else if(/^Apogee before 8\.0 s was rejected/i.test(message)){
        localizedMessage = "단 분리 후 8초가 지나지 않았습니다. 예비 사출은 설정한 시간에 실행됩니다.";
      }else if(/^Operator confirmed early-apogee ejection/i.test(message)){
        localizedMessage = "서보 CH1이 움직였는지 확인하세요.";
      }else if(/^Ignition ended without stage-1 ARM release/i.test(message)){
        localizedMessage = "점화가 끝났는데 1단 ARM이 풀리지 않았습니다. 기체에 접근하지 마세요.";
      }else{
        const messages = {
          "Stage-1 ARM released.":"1단 ARM이 풀렸습니다.",
          "SERVO CH1 80 degree command failed.":"서보 CH1이 명령을 처리하지 못했습니다.",
          "Backup time reached. SERVO CH1 set to 80 degrees.":"서보 CH1을 80°로 움직였습니다.",
          "Backup time reached. SERVO CH1 moved to configured angle.":"서보 CH1을 설정한 각도로 움직였습니다.",
          "No coasting by configured backup time. Separation executed.":"설정한 시간까지 연소가 끝난 것을 감지하지 못했습니다.",
          "SERVO CH1 set to 80 degrees.":"서보 CH1을 80°로 움직였습니다.",
          "SERVO CH1 moved to configured angle.":"서보 CH1을 설정한 각도로 움직였습니다.",
          "SERVO CH2 set to 80 degrees.":"서보 CH2를 80°로 움직였습니다.",
          "SERVO CH2 moved to configured angle.":"서보 CH2를 설정한 각도로 움직였습니다.",
          "SERVO CH2 command failed.":"서보 CH2가 명령을 처리하지 못했습니다.",
          "PYRO CH1 ignition output started.":"파이로 CH1에 점화 전류를 보내기 시작했습니다.",
          "Apogee detected. SERVO CH1 moved to configured angle.":"서보 CH1을 설정한 각도로 움직였습니다.",
          "Apogee backup time reached. SERVO CH1 moved.":"최고점을 감지하지 못해 예비 시간에 서보 CH1을 움직였습니다.",
          "SERVO CH1 set to 0 degrees.":"서보 CH1을 0°로 움직였습니다.",
          "SERVO CH1 command failed.":"서보 CH1이 명령을 처리하지 못했습니다.",
          "Waiting for stable stage-1 physical ARM release.":"1단 ARM이 완전히 풀리기를 기다립니다. 접근하지 마세요.",
          "Waiting for physical ARM release or thrust-flight detection.":"ARM이 풀리거나 추력이 감지되면 이륙으로 판단합니다. 접근하지 마세요.",
          "Remote ARM release received.":"다른 단에서 ARM이 풀렸다는 신호를 받았습니다.",
          "Local ARM release confirmed.":"이 단의 ARM이 풀린 것을 확인했습니다.",
          "Remote telemetry confirms physical ARM release.":"원격 텔레메트리에서 물리 ARM 해제를 확인했습니다.",
          "Stage-1 ejection fallback uses separation time.":"단간 통신 단절 · 단분리 시각 기준으로 1단 사출 백업을 실행합니다.",
          "CH1 command failed. CH2 remains scheduled.":"서보 1 작동 실패 · 서보 2는 예정대로 실행합니다.",
          "No coasting by T+2.0s. Backup deploy started.":"T+2.0초까지 코스팅 미감지 · 백업 단분리를 실행했습니다.",
          "Early-coast hold complete. CH1 set to 85 deg.":"조기 코스팅 대기 완료 · 서보 1을 85도로 작동했습니다.",
          "Coasting confirmed. CH1 set to 85 deg.":"코스팅 확인 · 서보 1을 85도로 작동했습니다.",
          "Filtered coasting confirmed. Separation executed.":"필터링된 코스팅 확인 · 1단 단분리를 실행했습니다.",
          "Coasting before T+1.5s. Deployment held.":"T+1.5초 전 코스팅 감지 · 전개를 대기합니다.",
          "CH2 set to 85 deg. Mission sequence complete.":"서보 2를 85도로 작동했습니다 · 미션 시퀀스 완료.",
          "CH2 command failed. Check deployment system.":"서보 2 작동 실패 · 사출 장치를 점검하세요."
        };
        localizedMessage = messages[message] || message;
      }
      const localized = {
        title:localizedTitle || title || "미션 알람",
        message:localizedMessage || "미션 알람"
      };
      return isSingleStageMission() ? singleStageMissionAlarm(title, message, localized) : localized;
    }

    // A board that starts again numbers its alarms from one, so they are told apart by how often it started while this
    // page was open. A ground board relays the alarms of the vehicle under a boot number of its own, which says nothing.
    const missionAlarmBoardRuns = {};
    function countMissionAlarmBoardRun(data, stageId){
      const relayed = Array.isArray(data.stage_telemetry)
        ? data.stage_telemetry.find((sample)=>sample && resolveTelemetryStageId(sample) === stageId) : null;
      const isGround = normalizeFlashLinkRole(data.flash_link_role ?? data.fl_role) === "ground";
      const session = Number(relayed ? relayed.boot_session : isGround ? 0 : data.boot_session) || 0;
      const run = missionAlarmBoardRuns[stageId] || (missionAlarmBoardRuns[stageId] = {session:0, count:0});
      if(session > 0 && session !== run.session){
        if(run.session > 0) run.count += 1;
        run.session = session;
      }
      return run.count;
    }

    function handleMissionAlarmTelemetry(data, isReplaySample, stageIdOverride){
      if(!data || typeof data !== "object") return;
      const resolvedStageId = Number(stageIdOverride) || resolveTelemetryStageId(data);
      const events = Array.isArray(data.mission_alarm_events)
        ? data.mission_alarm_events
        : [{
            seq:data.mission_alarm_seq,
            block:data.mission_alarm_block,
            title:data.mission_alarm_title,
            message:data.mission_alarm_message,
            timestampMs:data.mission_alarm_ts
          }];
      const boardRun = isReplaySample ? 0 : countMissionAlarmBoardRun(data, resolvedStageId);
      events.forEach((event)=>{
        const seq = Number(event && event.seq);
        if(!isFinite(seq) || seq <= 0) return;
        const block = Math.max(0, Math.round(Number(event.block) || 0));
        const timestampMs = Math.max(0, Math.round(Number(event.timestampMs) || 0));
        const eventStageId = Number(event && (event.stageId ?? event.stage_id)) || resolvedStageId || 0;
        const eventKey = (isReplaySample ? "replay" : "live") +
          ":s" + eventStageId + ":" + seq + ":" + (isReplaySample ? timestampMs : boardRun);
        if(missionAlarmEventKeys.has(eventKey)) return;
        missionAlarmEventKeys.add(eventKey);
        if(missionAlarmEventKeys.size > 256){
          const oldestKey = missionAlarmEventKeys.values().next().value;
          if(oldestKey) missionAlarmEventKeys.delete(oldestKey);
        }
        if(!isReplaySample) missionAlarmsForNextRow.push(Object.assign({}, event));
        const localized = localizeFirmwareMissionAlarm(event.title, event.message);
        const stagePrefix = isSingleStageMission() ? "" : eventStageId === 1 ? "1단 · " : (eventStageId === 2 ? "2단 · " : "");
        const title = (/[12]단/.test(localized.title) ? "" : stagePrefix) + localized.title;
        const message = localized.message;
        const rawTitle = normalizeMissionAlarmTitle(event.title);
        if(!isReplaySample && rawTitle === "ARM contact fault"){
          const contactMode = /mission remains active/i.test(String(event.message || ""))
            ? "contact-flight"
            : "contact";
          showMissionArmRiskWarning(eventStageId ? [eventStageId] : [], contactMode);
        }else if(!isReplaySample && rawTitle === "Launch detection fault"){
          showMissionArmRiskWarning(eventStageId ? [eventStageId] : [1], "launch");
        }else if(!isReplaySample && rawTitle === "Launch validation fault"){
          showMissionArmRiskWarning(eventStageId ? [eventStageId] : [1], "thrust-validation");
        }else if(!isReplaySample && rawTitle === "Stage-2 early apogee ignored"){
          showStage2EarlyApogeeWarning();
        }
        // Replay alarms are reviewed from the explicit alarm toggle in the
        // playback dock. Live alarms remain immediate and intrusive.
        if(!isReplaySample){
          showToast(message, "notice", {
            key:"hardware-mission-alarm-" + eventKey,
            title,
            duration:9000,
            forceToast:false
          });
        }
        addLogLine(
          (isReplaySample ? "[REPLAY][MISSION_ALARM]" : "[MISSION_ALARM]") +
          (eventStageId ? "[STAGE " + eventStageId + "]" : "") +
          (block ? "[BLOCK " + block + "] " : " ") + title + ": " + message,
          isReplaySample ? "RPL-MSN" : "MSN"
        );
      });
    }

    function publishTelemetrySnapshot(sample, source, receivedAt, derived){
      window.Flash7.telemetryStore.set({connected:true, source, receivedAt, sample, derived});
    }

    function appendTelemetryHistorySample(sample){
      sampleHistory.push(sample);
      trimArrayToMax(sampleHistory, SAMPLE_HISTORY_MAX, HISTORY_TRIM_CHUNK);
    }

    function appendTelemetryExportRow(row, refreshExportControls){
      logData.push(row);
      trimArrayToMax(logData, RAW_LOG_MAX, HISTORY_TRIM_CHUNK);
      if(refreshExportControls) updateExportGuardUi();
    }

    // Follows the mode and role that the board reports. Returns true while a ground
    // board has no data from the vehicle yet.
    function syncIncomingLinkMode(data){
      const incomingMode = normalizeOperationModeValue(data.op_mode ?? data.operation_mode ?? "");
      const incomingLinkMode = normalizeOperationModeValue(
        data.link_mode ?? data.transport_mode ?? data.communication_mode ?? data.op_mode ?? data.operation_mode ?? ""
      );
      const incomingRoleRaw = data.flash_link_role ?? data.fl_role ?? null;
      const incomingRole = normalizeFlashLinkRole(incomingRoleRaw);
      if(incomingRoleRaw != null && uiSettings && !flashLinkRoleConfigBusy && !isFlashLinkRoleConfigOpen()){
        uiSettings.flashLinkRole = incomingRole;
      }
      syncGpsClockFromTelemetry(data);
      const remoteValid = Number(data.fl_remote_valid ?? data.flash_link_remote_valid ?? 0) !== 0;
      const linkActive = incomingLinkMode === "flash_link" ||
        Number(data.fl_link ?? data.flash_link_connected ?? 0) !== 0;
      const incomingDataMode = normalizeDataModeValue(
        data.data_mode ?? data.remote_op_mode ?? data.flash_link_data_mode ??
          (incomingMode === "flash_link" ? null : incomingMode),
        null
      );
      const canDisplayDataMode = linkActive && (incomingRole !== "ground" || remoteValid);
      if(canDisplayDataMode && incomingDataMode){
        setFlashLinkDisplayDataMode(incomingDataMode);
      }else{
        setFlashLinkDisplayDataMode(null);
      }
      const pendingModeChange = isOperationModeConfirmPending();
      if(incomingLinkMode === "flash_link" && uiSettings && document.activeElement !== null && !pendingModeChange){
        if(uiSettings.opMode !== "flash_link"){
          uiSettings.opMode = "flash_link";
          saveSettings();
          applySettingsToUI();
        }
      }
      if(incomingLinkMode === "flash_link" && incomingRole === "ground" && !remoteValid){
        if(uiSettings && uiSettings.opMode !== "flash_link" && !pendingModeChange){
          uiSettings.opMode = "flash_link";
          saveSettings();
          applySettingsToUI();
        }
        return true;
      }
      return false;
    }

    function countReceivedSample(nowMs, isNew){
      if(rxWindowStartMs === 0) rxWindowStartMs = nowMs;
      if(isNew) rxWindowCount++;
      const winMs = nowMs - rxWindowStartMs;
      if(winMs >= 1000){
        rxHzWindow = Math.round((rxWindowCount * 1000) / winMs);
        rxWindowStartMs = nowMs;
        rxWindowCount = 0;
      }
    }

    function finishRebootConfirmOnSample(data, isReplaySample, nowMs){
      const rebootRemoteValid = Number(
        data && (data.fl_remote_valid ?? data.flash_link_remote_valid ?? 0)
      ) !== 0;
      if(rebootConfirmWaiting && rebootWaitForRemoteLink && !rebootRemoteValid){
        rebootRemoteLinkDropped = true;
      }
      if(
        rebootConfirmWaiting &&
        !isReplaySample &&
        rebootConfirmStartedMs > 0 &&
        (!rebootWaitForRemoteLink || (rebootRemoteLinkDropped && rebootRemoteValid)) &&
        (nowMs - rebootConfirmStartedMs) >= REBOOT_WAIT_MIN_VISIBLE_MS
      ){
        hideRebootConfirm();
      }
    }

    function showFlashLinkWaitingForRemote(data, nowMs, shouldRefreshUi){
      updateFlashLinkStatusUi(data, shouldRefreshUi);
      if(shouldRefreshUi){
        const offlineText = getFlashLinkGroundStatusText() || "ALTIS INTELLIGENT LINK1";
        if(el.connStatusText) el.connStatusText.textContent = offlineText;
        if(el.statusBar){
          el.statusBar.classList.remove("is-online");
          el.statusBar.classList.add("is-offline");
        }
        applyFlashLinkGroundWaitingUi(false);
        syncMobileBoardHeader();
      }
      if(stageTelemetryModeActive){
        applyActiveStageGyroAttitude(nowMs);
        if(shouldRefreshUi) syncCameraHud(buildCameraHudStageValues({}));
      }
    }

    function applyTelemetryStorageInfo(origin, usedRaw, capacityRaw, recordsRaw, stageNodeRaw){
      const telemetryCapacity = Number(capacityRaw);
      if(!isFinite(telemetryCapacity) || telemetryCapacity <= 0) return false;
      const telemetryUsed = Math.max(0, Number(usedRaw) || 0);
      const telemetryRecordCount = Math.max(0, Number(recordsRaw) || 0);
      const stageNode = normalizeStorageStageNode(stageNodeRaw);
      const telemetryStorageInfo = {
        ready:true,
        used_bytes:telemetryUsed,
        capacity_bytes:telemetryCapacity,
        chip_capacity_bytes:telemetryCapacity,
        record_count:telemetryRecordCount,
        used_percent:Math.max(0, Math.min(100, (telemetryUsed / telemetryCapacity) * 100)),
        record_hz:200,
        selected_spi_hz:4000000,
        updated_at:Date.now()
      };
      if(origin === "avionics"){
        if(stageNode){
          telemetryStorageInfo.stage_node = stageNode;
          latestAvionicsStorageByStage[stageNode] = Object.assign(
            {},
            latestAvionicsStorageByStage[stageNode] || {},
            telemetryStorageInfo
          );
        }
        const primaryStorageUpdate = stageNode === 1 || !stageNode;
        if(primaryStorageUpdate){
          latestAvionicsStorageInfo = stageNode
            ? latestAvionicsStorageByStage[stageNode]
            : telemetryStorageInfo;
        }
      }else{
        latestSpiFlashStorageInfo = telemetryStorageInfo;
        spiFlashReadyState = true;
      }
      return true;
    }

    function applyTelemetryStorageFields(data, dataOrigin, isReplaySample, shouldRefreshUi){
      let storageChanged = false;
      if(
        data.storage_capacity_bytes != null ||
        data.storage_used_bytes != null ||
        data.storage_records != null
      ){
        storageChanged = applyTelemetryStorageInfo(
          "local",
          data.storage_used_bytes,
          data.storage_capacity_bytes,
          data.storage_records
        ) || storageChanged;
      }
      if(
        data.remote_storage_capacity_bytes != null ||
        data.remote_storage_used_bytes != null ||
        data.remote_storage_records != null
      ){
        storageChanged = applyTelemetryStorageInfo(
          dataOrigin === "avionics" ? "avionics" : "local",
          data.remote_storage_used_bytes,
          data.remote_storage_capacity_bytes,
          data.remote_storage_records,
          data.fl_target ?? data.flash_link_target_node_id
        ) || storageChanged;
      }
      if(storageChanged){
        if(shouldRefreshUi) syncStoragePreview();
        processSequenceStorageGuardUpdate({notifyCritical:!isReplaySample});
      }
    }

    function updateSampleRateWindow(timelineMs){
      if(isFinite(timelineMs)){
        if(sampleRateWindowStartMs === 0){
          sampleRateWindowStartMs = timelineMs;
          sampleRateWindowCount = 1;
        }else if(isFinite(lastSampleTimelineMs) && timelineMs > lastSampleTimelineMs){
          sampleRateWindowCount += 1;
          const spanMs = timelineMs - sampleRateWindowStartMs;
          if(spanMs >= 1000){
            sampleRateHzWindow = Math.round((sampleRateWindowCount * 1000) / spanMs);
            sampleRateWindowStartMs = timelineMs;
            sampleRateWindowCount = 1;
          }
        }
        lastSampleTimelineMs = timelineMs;
      }
    }

    function updateLoadcellFromTelemetry(data, {hostTimeMs, elapsedMs, isReplaySample, isFastReplaySeek, shouldRefreshUi}){
      const thrustVal = Number(data.t  != null ? data.t  : (data.thrust   ?? 0));
      const thrustHasData = (data.t != null || data.thrust != null);
      const hxHz = Number(data.hz != null ? data.hz : (data.hx_hz ?? 0));
      loadcellTelemetryHasRaw = (data.lc_raw != null || data.lc_raw_ok != null || data.lc_ready != null || data.lc_sat != null || data.lc_offset_ok != null);
      const lcRawOkRaw = (data.lc_raw_ok != null) ? Number(data.lc_raw_ok) : null;
      const lcRawOk = (lcRawOkRaw != null && isFinite(lcRawOkRaw)) ? (lcRawOkRaw !== 0) : false;
      const lcRawNum = (data.lc_raw != null) ? Number(data.lc_raw) : NaN;
      const lcReadyRaw = (data.lc_ready != null) ? Number(data.lc_ready) : null;
      const lcSatRaw = (data.lc_sat != null) ? Number(data.lc_sat) : null;
      const lcOffsetOkRaw = (data.lc_offset_ok != null) ? Number(data.lc_offset_ok) : null;
      const lcNoiseRaw = (data.lc_noise != null) ? Number(data.lc_noise) : null;
      lastLoadcellRawValid = lcRawOk && isFinite(lcRawNum);
      lastLoadcellRaw = lastLoadcellRawValid ? lcRawNum : null;
      lastLoadcellReadyFlag = (lcReadyRaw != null && isFinite(lcReadyRaw)) ? (lcReadyRaw !== 0 ? 1 : 0) : null;
      lastLoadcellSaturated = !!(lcSatRaw != null && isFinite(lcSatRaw) && lcSatRaw !== 0);
      lastLoadcellOffsetValid = (lcOffsetOkRaw != null && isFinite(lcOffsetOkRaw)) ? (lcOffsetOkRaw !== 0 ? 1 : 0) : null;
      lastLoadcellNoiseDeadband = (lcNoiseRaw != null && isFinite(lcNoiseRaw)) ? lcNoiseRaw : lastLoadcellNoiseDeadband;
      lastLoadcellHz = isFinite(hxHz) ? hxHz : 0;
      if(isFinite(hxHz) && hxHz > 0){
        lastLoadcellHzDisplay = hxHz;
        lastLoadcellHzDisplayMs = hostTimeMs;
      }
      const hzDisplayHoldAlive =
        (!isReplaySample) &&
        ((hostTimeMs - lastLoadcellHzDisplayMs) <= LOADCELL_HZ_DISPLAY_HOLD_MS) &&
        (lcRawOk || lastLoadcellRawValid) &&
        isFinite(lastLoadcellHzDisplay) &&
        lastLoadcellHzDisplay > 0;
      const hxHzDisplay = (isFinite(hxHz) && hxHz > 0) ? hxHz : (hzDisplayHoldAlive ? lastLoadcellHzDisplay : 0);
      const hasHxHz = (data.hz != null || data.hx_hz != null);
      const loadcellCheckRequired = !isFlightModeUi();
      const loadcellRateLowNow = loadcellCheckRequired && !isReplaySample && hasHxHz && elapsedMs >= LOADCELL_HZ_FAULT_GRACE_MS && isFinite(hxHz) && hxHz <= LOADCELL_HZ_FAULT_MIN;
      if(loadcellRateLowNow){
        if(loadcellRateLowSinceMs === 0) loadcellRateLowSinceMs = hostTimeMs;
      }else{
        loadcellRateLowSinceMs = 0;
      }
      const loadcellRateFault = loadcellRateLowSinceMs !== 0 && (hostTimeMs - loadcellRateLowSinceMs) >= LOADCELL_HZ_FAULT_HOLD_MS;
      const loadcellOffsetFault = loadcellCheckRequired && !isReplaySample && elapsedMs >= LOADCELL_HZ_FAULT_GRACE_MS && lastLoadcellOffsetValid === 0;
      const loadcellHardFault = loadcellCheckRequired && (!thrustHasData || !isFinite(thrustVal) || lastLoadcellSaturated || loadcellOffsetFault);
      const loadcellStreamFault = loadcellCheckRequired && loadcellRateFault && !lastLoadcellRawValid;
      loadcellErrorActive = loadcellCheckRequired && ((simEnabled && devLoadcellError) || loadcellHardFault || loadcellStreamFault);
      if(!loadcellCheckRequired){
        dismissToastByKey("loadcell-error");
      }
      if(loadcellErrorActive){
        if(loadcellErrorSinceMs === 0) loadcellErrorSinceMs = hostTimeMs;
      }else{
        loadcellErrorSinceMs = 0;
      }
      if(lastLoadcellErrorActive === null){
        lastLoadcellErrorActive = loadcellErrorActive;
      }else if(loadcellErrorActive && !lastLoadcellErrorActive){
        lastLoadcellErrorActive = true;
      }else if(!loadcellErrorActive){
        lastLoadcellErrorActive = false;
      }
      if(
        !isFastReplaySeek &&
        loadcellErrorActive &&
        loadcellErrorSinceMs !== 0 &&
        (hostTimeMs - loadcellErrorSinceMs) >= LOADCELL_ERROR_TOAST_HOLD_MS &&
        (hostTimeMs - lastLoadcellErrorToastMs) >= LOADCELL_ERROR_TOAST_DEBOUNCE_MS
      ){
        showToast(t("loadcellErrorToast"), "error", {key:"loadcell-error", duration:6000});
        lastLoadcellErrorToastMs = hostTimeMs;
      }
      const thrustMissing = loadcellErrorActive;
      if(!isFastReplaySeek){
        updateLoadcellLiveValue(loadcellErrorActive ? null : thrustVal, shouldRefreshUi);
      }
      return {thrustVal, hxHz, hxHzDisplay, thrustMissing};
    }

    function updatePerfLoad(perfLoadPct, nowMs){
      if(isFinite(perfLoadPct)){
        lastPerfLoadRawPct = Number(perfLoadPct);
        if(lastPerfLoadPct == null || !isFinite(Number(lastPerfLoadPct))){
          lastPerfLoadPct = Number(perfLoadPct);
        }else{
          const prev = Number(lastPerfLoadPct);
          const smoothed = prev + ((Number(perfLoadPct) - prev) * PERF_LOAD_EMA_ALPHA);
          lastPerfLoadPct = Math.max(0, Math.min(100, smoothed));
        }
        lastPerfSampleMs = nowMs;
      }
    }

    function readBatteryVoltage(data){
      return optionalNumber(data.vbatt ?? data.vbat ?? data.batt ?? data.battery ?? data.iv);
    }
    // Signal strength of the radio in dBm; null without a radio, without a measurement, or when it is old.
    function readLinkRssiDbm(data){
      const rssi = firstFiniteNumber([data.stage_rssi_dbm, data.fl_rssi_dbm, data.flash_link_rssi_dbm]);
      const ageMs = firstFiniteNumber([data.stage_rssi_age_ms, data.fl_rssi_age_ms, data.flash_link_rssi_age_ms]);
      return rssi > -126 && rssi < 0 && !(ageMs > 6000) ? rssi : null;
    }
    // 1: the barometer of the vehicle works, 0: it failed, null: unknown. A ground board has none of its own, and one that
    // does not pass on this value would show a failure all the time: over the radio a failure counts only after a 1.
    let wasRadioBarometerSeen = false;
    function readVehicleBarometer(data){
      const works = telemetryBool(data.bo ?? data.baro_valid);
      if(works == null || !(isFlashLinkGroundUi() || isFlashLinkGroundModeSelected())) return works == null ? null : (works ? 1 : 0);
      if(data.data_origin !== "avionics") return null;
      if(works) wasRadioBarometerSeen = true;
      return works ? 1 : (wasRadioBarometerSeen ? 0 : null);
    }
    function updateBatteryAndChipTemp(data){
      const batteryV = readBatteryVoltage(data);
      if(batteryV != null) lastBatteryV = batteryV;
      const battPctRaw = data.bp ?? data.batt_pct ?? data.battery_pct ?? null;
      if(battPctRaw != null && isFinite(Number(battPctRaw))){
        const pct = Math.max(0, Math.min(100, Number(battPctRaw)));
        lastBatteryPct = pct;
      }
      const chipTempOkRaw = data.chip_temp_ok ?? data.ctemp_ok ?? data.chipTempOk ?? null;
      const chipTempRaw = data.chip_temp_c ?? data.ctemp ?? data.chip_temp ?? data.chipTemp ?? null;
      const chipTempOk = (chipTempOkRaw == null) ? true : (Number(chipTempOkRaw) !== 0);
      if(chipTempRaw != null && chipTempOk && isFinite(Number(chipTempRaw))){
        const parsedChipTemp = Number(chipTempRaw);
        if(lastChipTempSampleMs === 0 && chipTempHistory.length){
          for(let i=0;i<chipTempHistory.length;i++) chipTempHistory[i] = parsedChipTemp;
        }
        lastChipTempC = parsedChipTemp;
        lastChipTempSampleMs = Date.now();
      }
    }

    // Copies settings that the board reports into the app. A field that the user is editing
    // right now keeps the value on screen.
    function applyBoardSettingsTelemetry(data){
      const activeEl = document.activeElement;
      const settingRoles = !flashLinkRoleConfigBusy && !isFlashLinkRoleConfigOpen();
      let changed = false;
      const apply = (key, value)=>{
        if(value === uiSettings[key]) return;
        uiSettings[key] = value;
        changed = true;
      };
      const applyNumber = (key, raw, range, scale)=>{
        if(raw == null || !isFinite(Number(raw))) return;
        apply(key, clampToRange(range, Number(raw) / (scale || 1)));
      };
      const opMode = data.link_mode ?? data.transport_mode ?? data.op_mode ?? data.operation_mode ?? null;
      if(opMode != null){
        confirmOperationModeFromBoard(normalizeOperationModeValue(opMode));
        if(activeEl !== null && !isOperationModeConfirmPending()) apply("opMode", normalizeOperationModeValue(opMode));
      }
      const role = data.flash_link_role ?? data.fl_role ?? null;
      if(role != null && settingRoles) apply("flashLinkRole", normalizeFlashLinkRole(role));
      const dataMode = data.flash_link_data_mode ?? data.fl_data_mode ?? null;
      if(dataMode != null && activeEl !== el.flashLinkDataModeSelect){
        apply("flashLinkDataMode", normalizeDataModeValue(dataMode, uiSettings.flashLinkDataMode || "flight"));
      }
      const nodeId = data.flash_link_node_id ?? data.fl_node ?? null;
      if(nodeId != null && settingRoles) apply("flashLinkNodeId", normalizeFlashLinkNodeId(nodeId));
      const targetNodeId = data.flash_link_target_node_id ?? data.fl_target ?? null;
      if(targetNodeId != null) apply("flashLinkTargetNodeId", normalizeFlashLinkNodeId(targetNodeId));
      const stage2Mode = data.flash_link_stage2_mode ?? data.fl_stage2_mode ?? null;
      if(stage2Mode != null && settingRoles) apply("flashLinkStage2Mode", Number(stage2Mode) !== 0);
      if(activeEl !== el.ignTimeInput){
        applyNumber("ignDurationMs", data.ign_ms ?? data.ignition_ms ?? data.ignDurationMs, IGNITION_MS_RANGE);
      }
      if(activeEl !== el.countdownSecInput){
        applyNumber("countdownSec", data.cd_ms ?? data.countdown_ms ?? data.countdownDurationMs, COUNTDOWN_SEC_RANGE, 1000);
      }
      const pyroChannel = data.daq_seq_pyro ?? data.daq_pyro ?? data.pyro_ch ?? null;
      if(pyroChannel != null && activeEl !== el.daqSequencePyroSelect && !isSingleStageMission()){
        apply("daqSequencePyroChannel", normalizePyroChannel(pyroChannel, uiSettings.daqSequencePyroChannel || 1));
      }
      MISSION_BOARD_SETTINGS.forEach((setting)=>applyNumber(setting.key, data[setting.wire], setting));
      if(changed){
        saveSettings();
        applySettingsToUI();
      }
    }

    function resetSequenceState(){
      currentSt = 0;
      sequenceActive = false;
      localTplusActive = false;
      localTplusStartMs = null;
    }
    function clearPerformanceReadings(){
      chipPerfUiLastUpdateMs = 0; // show the change at once
      lastChipTempC = null;
      lastPerfLoadPct = null;
    }
    // Values shown for the connected board. The recorded history stays.
    function clearBoardReadings(){
      clearPerformanceReadings();
      lastThrustKgf = null;
      lastBatteryV = null;
      lastBatteryPct = null;
      lastLoadcellRaw = null;
      lastLoadcellRawValid = false;
      lastLoadcellReadyFlag = null;
      lastLoadcellSaturated = false;
      loadcellErrorActive = false;
      latestTelemetry = {sw:null, ic:null, rly:null, mode:null, uw:null, al:null, gs:0};
      latestTelemetryGeo = null;
    }
    function resetReceivedSamples(){
      thrustBaseHistory = [];
      pressureBaseHistory = [];
      quickAltitudeHistory = [];
      quickAltitudeRateHistory = [];
      quickVelocityHistory = [];
      quickSpeedHistory = [];
      gyroSpeedHistory = [];
      chipTempHistory = [];
      perfLoadHistory = [];
      batteryPctHistory = [];
      accelMagHistory = [];
      ascentAccelHistory = [];
      accelXHistory = [];
      accelYHistory = [];
      accelZHistory = [];
      gyroXHistory = [];
      gyroYHistory = [];
      gyroZHistory = [];
      chartTimeHistory = [];
      sampleHistory = [];
      logData = [];
      missionAlarmsForNextRow = [];
      resetReportExported();
      firstSampleMs = null;
      sampleCounter = 0;
      rxWindowStartMs = 0;
      rxWindowCount = 0;
      rxHzWindow = 0;
      sampleRateWindowStartMs = 0;
      sampleRateWindowCount = 0;
      sampleRateHzWindow = 0;
      lastSampleTimelineMs = NaN;
      boardClock = createBoardClock();
      prevSwState = null;
      prevIcState = null;
      prevGsState = null;
      prevSmState = null;
      prevStForIgn = 0;
      clearPerformanceReadings();
      lastChipTempSampleMs = 0;
      lastPerfLoadRawPct = null;
      lastPerfSampleMs = 0;
      ignitionAnalysis = createIgnitionAnalysis(null);
      lastBurnSeconds = null;
      lastStatusCode = -1;
      resetQuickFlightMetricsState();
    }

    function updateSequenceStateFromTelemetry({sequenceStateCode, sequenceTimeMs, uw, ab, ar, allowClientTplusFallback}){
      currentSt=sequenceStateCode;
      if(isFirmwareSequenceRunningState(sequenceStateCode)){
        clearSequenceWaiting();
      }else if(sequenceStateCode === 0 && uw && sequenceTimeMs != null && Number(sequenceTimeMs) === 0){
        missionStandbyUiActive = true;
      }else if(sequenceStateCode === 0 && !uw){
        missionStandbyUiActive = false;
      }
      sequenceActive = (
        sequenceStateCode === 0 &&
        (
          !!uw ||
          (sequenceTimeMs != null && isFinite(sequenceTimeMs) && Number(sequenceTimeMs) !== 0)
        )
      );
      if(ar != null){
        const mapped = mapAbortReasonCode(ar);
        if(mapped){
          lastAbortReason = mapped;
        }else if(!ab){
          lastAbortReason = null;
        }
      }
      if(sequenceStateCode===3){
        localTplusActive = false;
        localTplusStartMs = null;
      }else if(allowClientTplusFallback && sequenceStateCode===2){
        if(localTplusStartMs===null) localTplusStartMs=Date.now();
        localTplusActive = true;
      }else if(sequenceStateCode===1 || !allowClientTplusFallback){
        localTplusActive = false;
        localTplusStartMs = null;
      }else if(sequenceStateCode===0 && localTplusStartMs!=null){
        localTplusActive = true;
      }
    }

    function updateFirmwareIdentityFromTelemetry(data, shouldRefreshUi){
      const firmwareMissionLocked =
        data.mission_locked ?? data.missionLocked ?? null;
      if(firmwareMissionLocked != null){
        setMissionFirmwareCapability(
          Number(firmwareMissionLocked) !== 0,
          data.mission_source ?? data.missionSource ?? "",
          Number(firmwareMissionLocked) !== 0 ? "BUILTIN_MISSION" : ""
        );
      }
      const protocol = data.fw_protocol ?? data.fwProtocol ?? null;
      const revision = String(protocol ?? "").match(/-b(\d+)/i);
      let changed = false;
      [
        [el.hwBoardName, data.fw_board ?? data.fwBoard],
        [el.hwFirmwareName, data.fw_program ?? data.fwProgram],
        [el.hwProtocolName, revision ? ("ALTIS Intelligent b" + revision[1]) : protocol]
      ].forEach(([node, value])=>{
        if(!value || !node || node.textContent === String(value)) return;
        node.textContent = String(value);
        changed = true;
      });
      if(changed && shouldRefreshUi){
        syncMobileSequenceStatus();
        syncMobileBoardHeader();
      }
    }

    function applyLockoutTelemetry(relayMask, isFastReplaySeek){
      if(!lockoutLatched){
        lockoutLatched = true;
        lockoutRelayMask = relayMask || 0;
        controlAuthority = false;
        inspectionState = "failed";
        const name = relayMaskName(lockoutRelayMask);
        if(!isFastReplaySeek){
          setLockoutVisual(true);
          addLogLine(t("lockoutDetectedLog", {name}), "SAFE");
          notifyAlarm("RELAY_LOCKOUT", {name}, {force:true});
          showLockoutModal();
        }
      }else{
        if(relayMask){
          const nextMask = (lockoutRelayMask || 0) | relayMask;
          if(nextMask !== lockoutRelayMask){
            lockoutRelayMask = nextMask;
            if(!isFastReplaySeek) setLockoutVisual(true);
          }
        }
      }
      if(!isFastReplaySeek) updateControlAccessUI(currentSt);
    }

    function updateIgnitionAnalysisFromTelemetry(data, {timeMs, sequenceStateCode, p, thrustVal, isFastReplaySeek}){
      if(sequenceStateCode===2 && prevStForIgn!==2){
        ignitionAnalysis=createIgnitionAnalysis(timeMs);
        lastBurnSeconds = null;
        if(!isFastReplaySeek){
          addLogLine(t("ignitionSignal", {
            window:IGN_PRESSURE_WINDOW_THRESHOLD_MPA.toFixed(1),
            burn:IGN_PRESSURE_BURN_THRESHOLD_MPA.toFixed(1)
          }),"IGN");
        }
      }

      const pressureForIgn = Number(p);
      const thrustForIgn = Number(thrustVal);
      const firmwareIgnitionDelayMs = Number(data.ignition_delay_ms);
      const firmwareIgnitionDelayValid = Number(data.ignition_delay_valid) !== 0 &&
        isFinite(firmwareIgnitionDelayMs) && firmwareIgnitionDelayMs >= 0;
      const pressureWindowReached = isFinite(pressureForIgn) && pressureForIgn >= IGN_PRESSURE_WINDOW_THRESHOLD_MPA;
      const pressureWindowAbove = isFinite(pressureForIgn) && pressureForIgn > IGN_PRESSURE_WINDOW_THRESHOLD_MPA;
      const thrustBurnActive = isFinite(thrustForIgn) && thrustForIgn >= IGN_THRUST_THRESHOLD;
      if(firmwareIgnitionDelayValid || pressureWindowReached || thrustBurnActive){
        // The results of a simulation stay for its export until the board has an ignition of its own.
        const source = flightRecordSource();
        if(ignitionAnalysis.source && ignitionAnalysis.source !== source){
          ignitionAnalysis=createIgnitionAnalysis(sequenceStateCode===2 ? timeMs : null);
          lastBurnSeconds = null;
        }
        ignitionAnalysis.source = source;
      }
      if(
        pressureWindowReached &&
        ignitionAnalysis.windowCloseMs!=null &&
        ignitionAnalysis.windowEndMs!=null &&
        timeMs > ignitionAnalysis.windowEndMs
      ){
        ignitionAnalysis=createIgnitionAnalysis(sequenceStateCode===2 ? timeMs : null);
        ignitionAnalysis.source = flightRecordSource();
        lastBurnSeconds = null;
      }
      if(ignitionAnalysis.ignStartMs==null && thrustBurnActive){
        ignitionAnalysis.ignStartMs=timeMs;
      }
      let startedPressureWindow = false;
      if(pressureWindowReached){
        if(ignitionAnalysis.windowTriggerMs==null){
          ignitionAnalysis.windowTriggerMs=timeMs;
          ignitionAnalysis.windowStartMs=Math.max(0, timeMs-IGN_PRE_WINDOW_MS);
          if(!isFastReplaySeek){
            addLogLine(t("ignitionWindowLog", {thr:IGN_PRESSURE_WINDOW_THRESHOLD_MPA.toFixed(1)}),"IGN");
          }
          startedPressureWindow = true;
        }else if(ignitionAnalysis.windowCloseMs!=null){
          ignitionAnalysis.windowCloseMs=null;
        }
      }
      if(ignitionAnalysis.windowTriggerMs!=null && ignitionAnalysis.windowCloseMs==null){
        if(pressureWindowAbove || startedPressureWindow){
          ignitionAnalysis.windowEndMs=timeMs+IGN_POST_WINDOW_MS;
          if(!isFastReplaySeek) applyIgnitionChartWindow();
        }else if(isFinite(pressureForIgn) && pressureForIgn <= IGN_PRESSURE_WINDOW_THRESHOLD_MPA){
          ignitionAnalysis.windowCloseMs=timeMs;
          ignitionAnalysis.windowEndMs=timeMs+IGN_POST_WINDOW_MS;
          if(!isFastReplaySeek){
            addLogLine(t("ignitionWindowClosedLog", {thr:IGN_PRESSURE_WINDOW_THRESHOLD_MPA.toFixed(1)}),"IGN");
            applyIgnitionChartWindow();
          }
        }
      }

      if(firmwareIgnitionDelayValid){
        ignitionAnalysis.delaySec = firmwareIgnitionDelayMs / 1000;
      }

      if(thrustBurnActive){
        if(ignitionAnalysis.thresholdMs==null){
          ignitionAnalysis.thresholdMs=timeMs;
          if(!firmwareIgnitionDelayValid){
            ignitionAnalysis.delaySec=(ignitionAnalysis.thresholdMs-ignitionAnalysis.ignStartMs)/1000.0;
          }
          if(!isFastReplaySeek){
            addLogLine(t("ignitionThresholdLog", {thr:IGN_THRUST_THRESHOLD.toFixed(1), delay:ignitionAnalysis.delaySec.toFixed(3)}),"IGN");
            showToast(t("ignitionThresholdToast", {thr:IGN_THRUST_THRESHOLD.toFixed(1), delay:ignitionAnalysis.delaySec.toFixed(3), safety:safetyLineSuffix()}),"ignite",{key:PAD_NOTICE_KEYS.thrust});
          }
        }
        ignitionAnalysis.lastAboveMs=timeMs;
        ignitionAnalysis.durationSec=Math.max(0,(ignitionAnalysis.lastAboveMs-ignitionAnalysis.thresholdMs)/1000.0);
        ignitionAnalysis.hasData=true;
      }else if(ignitionAnalysis.thresholdMs!=null && ignitionAnalysis.lastAboveMs!=null){
        ignitionAnalysis.durationSec=Math.max(0,(ignitionAnalysis.lastAboveMs-ignitionAnalysis.thresholdMs)/1000.0);
      }

      if(prevStForIgn===2 && sequenceStateCode!==2 && ignitionAnalysis.ignStartMs!=null && !ignitionAnalysis.endNotified){
        ignitionAnalysis.endNotified=true;
        if(ignitionAnalysis.durationSec!=null){
          if(!isFastReplaySeek){
            addLogLine(t("ignitionEndLog", {dur:ignitionAnalysis.durationSec.toFixed(3)}),"IGN");
            if(!hasRocketLeftPad()) showToast(t("ignitionEndToast"),"info");
          }
        }else{
          if(!isFastReplaySeek){
            addLogLine(t("ignitionNoThrustLog"),"IGN");
            // A board without a load cell reports no thrust either; a rocket in the air needs no misfire warning.
            if(!hasRocketLeftPad()) showToast(t("ignitionNoThrustToast", {safety:safetyLineSuffix()}),"warn",{key:PAD_NOTICE_KEYS.misfire});
          }
        }
      }
      prevStForIgn=sequenceStateCode;
    }
    // Ignition and burn of a recording by the same rules, from its rows. What the screen shows stays as it is: that can
    // be the last test of the board, and the recording need not have been played.
    function analyzeRecordedIgnition(rows){
      const shown = [ignitionAnalysis, prevStForIgn, lastBurnSeconds];
      ignitionAnalysis = createIgnitionAnalysis(null);
      prevStForIgn = 0;
      try{
        for(const row of rows){
          updateIgnitionAnalysisFromTelemetry(row, {
            timeMs:Number(row.elapsed), sequenceStateCode:Number(row.st) || 0, p:row.p ?? NaN, thrustVal:row.t ?? NaN, isFastReplaySeek:true
          });
        }
        return ignitionAnalysis;
      }finally{
        [ignitionAnalysis, prevStForIgn, lastBurnSeconds] = shown;
      }
    }

    function buildOverlaySample(data, {isReplaySample, sequenceStateCode, sequenceTimeMs, flightPhaseInfo, quickAltitudeM, quickAltitudeRateMps, quickSpeedMps, quickTotalAccelG, swOn, icOn, thrustVal, p, ab}){
      const fallbackStateText = String(
        (flightPhaseInfo && flightPhaseInfo.label) ||
        lastOverlayStateText ||
        "--"
      ).replace(/\s+/g, " ").trim() || "--";
      const fallbackStateStatus =
        (flightPhaseInfo && flightPhaseInfo.status) ||
        lastOverlayStateStatus;
      const liveHudValues = buildCameraHudStageValues({
        stateText:fallbackStateText,
        stateStatus:fallbackStateStatus,
        st:sequenceStateCode,
        td:sequenceTimeMs,
        countdownTotalMs:getCountdownTotalMs(data),
        altitudeM:quickAltitudeM,
        altitudeRateMps:quickAltitudeRateMps,
        speedMps:quickSpeedMps,
        gforceG:quickTotalAccelG,
        swOn,
        icOn,
        ...readMissionEventFields(data)
      });
      let storagePercent = NaN;
      try{
        storagePercent = getSpiFlashUsedPercent(getActiveStoragePreviewInfo());
      }catch(_error){}
      return Object.assign({}, liveHudValues, {
        t:thrustVal,
        p,
        ab,
        ts:Date.now(),
        mission:String(
          (el.missionName && el.missionName.value) ||
          selectedMotorName ||
          DEFAULT_MISSION_NAME ||
          "FLASH7 MISSION"
        ).trim(),
        connected:liveHudValues.connected == null
          ? !!(connOk || wsConnected || serialConnected || simEnabled || isReplaySample)
          : !!liveHudValues.connected,
        pyroChannel:getSequenceIgnitionChannel(),
        storagePercent:isFinite(storagePercent) ? storagePercent : null
      });
    }

    function optionalFlag(value){
      return value != null ? (Number(value) ? 1 : 0) : null;
    }

    function publishIncomingSample(data, src, isReplaySample, shouldRefreshUi){
      handleMissionAlarmTelemetry(data, isReplaySample, resolveTelemetryStageId(data));
      ingestStageTelemetryBundle(data, src, isReplaySample, shouldRefreshUi);
      if(!isReplaySample && data && Array.isArray(data.stage_telemetry)){
        data.stage_telemetry.forEach((stageSample)=>maybeShowBrownoutWarning(stageSample));
      }
      if(typeof window !== "undefined"){
        window.__flashLastSample = data;
        window.__flashLastSampleSrc = src;
        window.__flashLastSampleAt = Date.now();
      }
      handleFlashLinkRoleHardwareUnlock(data, isReplaySample);
    }

    function announceBoardLink(srcTag){
      updateConnectionUI(true);
      addLogLine(t("linkEstablished", {src:srcTag}), "NET");
      // A simulation announces itself; it must not claim that a board is connected.
      if(!simEnabled) showToast(t("linkEstablishedToast", {src:srcTag}), "success", {duration:2600});
    }

    // HTTP fallback로만 살아난 상황에서는 WS를 다시 붙여준다.
    function reopenWsAfterHttpSample(src){
      if(src !== "WIFI" || wsConnected || wsRetryTimer) return;
      const socketState = wsSocket ? wsSocket.readyState : WebSocket.CLOSED;
      if(socketState !== WebSocket.CONNECTING && socketState !== WebSocket.OPEN){
        scheduleWsReconnect("http alive");
      }
    }

    // Time of a live sample: the uptime of the board, or the PC clock when it sends none. After a restart, or when another
    // board or a simulation takes over, the uptime jumps. The time then goes on after the pause that the PC
    // measured, so it never stands still or runs backwards. A late copy of an older sample is only a little behind.
    const BOARD_CLOCK_JUMP_MS = 5000;
    function followBoardClock(data, hostTimeMs){
      const clock = boardClock, started = isFinite(clock.timeMs);
      const uptimeMs = Number(data.ut ?? data.uptime_ms) || NaN, hasUptime = isFinite(uptimeMs); // 0: not sent
      const session = simEnabled ? "sim" : String(Number(data.boot_session) || clock.session.replace("sim", ""));
      const pauseMs = Math.max(1, hostTimeMs - clock.hostMs), advanceMs = uptimeMs - clock.uptimeMs;
      const jumped = !isFinite(advanceMs) || advanceMs < -BOARD_CLOCK_JUMP_MS || advanceMs > pauseMs + BOARD_CLOCK_JUMP_MS;
      const restarted = clock.session !== "" && session !== clock.session;
      if(started && hasUptime && (jumped || restarted)){
        clock.offsetMs = clock.timeMs + pauseMs - uptimeMs;
        if(!simEnabled && clock.session !== "sim" && isFinite(clock.uptimeMs)) addLogLine("Board clock started again :: the recorded time goes on", "NET");
      }
      clock.timeMs = hasUptime ? uptimeMs + clock.offsetMs : started ? clock.timeMs + pauseMs : hostTimeMs;
      clock.session = session;
      clock.hostMs = hostTimeMs;
      if(hasUptime) clock.uptimeMs = uptimeMs;
      return clock.timeMs;
    }
    // Two ground boards can pass on the same packet, each with its own link values.
    const LINK_FIELD_PATTERN = /^(fl|flash_link|stage)_|_age_ms$/;
    function isSamePacket(a, b){
      return Object.keys(a).every((key)=>LINK_FIELD_PATTERN.test(key) ||
        a[key] === b[key] || JSON.stringify(a[key]) === JSON.stringify(b[key]));
    }
    // "new", "repeat" (the newest packet once more) or "late" (an older packet that was overtaken). ARAEA-1 only: the two
    // stages of PIONEER take turns. Older data that keeps coming means that the clock of the board started again.
    const LATE_PACKET_MAX_WAIT_MS = 1000;
    function classifyIncomingSample(data, hostTimeMs){
      const uptimeMs = Number(data && (data.ut ?? data.uptime_ms));
      if(simEnabled || !(uptimeMs > 0) || !isSingleStageMission()) return "new";
      const source = [Number(data.boot_session) || 0, normalizeDataOrigin(data), data.fl_node].join(":");
      const newest = newestSample, behindMs = newest.uptimeMs - uptimeMs;
      if(source === newest.source && behindMs === 0 && isSamePacket(data, newest.data)){
        newest.repeats++;
        return "repeat";
      }
      if(source === newest.source && behindMs > 0 && behindMs <= BOARD_CLOCK_JUMP_MS &&
         hostTimeMs - newest.hostMs <= LATE_PACKET_MAX_WAIT_MS) return "late";
      newestSample = {source, uptimeMs, hostMs:hostTimeMs, data:Object.assign({}, data), repeats:0};
      return "new";
    }
    // A recording runs on its own clock.
    function resolveSampleTimeMs(data, isReplaySample, hostTimeMs){
      if(!isReplaySample) return followBoardClock(data, hostTimeMs);
      const recordedMs = Number(data._replayTsMs);
      return isFinite(recordedMs) ? recordedMs : hostTimeMs;
    }

    function readSensorFields(data){
      return {
        p:parsePressureMpa(data),
        ax:Number(data.ax ?? data.accel_x ?? data.ax_g ?? 0),
        ay:Number(data.ay ?? data.accel_y ?? data.ay_g ?? 0),
        az:Number(data.az ?? data.accel_z ?? data.az_g ?? 0),
        gx:Number(data.gx ?? data.gyro_x ?? data.gx_dps ?? 0),
        gy:Number(data.gy ?? data.gyro_y ?? data.gy_dps ?? 0),
        gz:Number(data.gz ?? data.gyro_z ?? data.gz_dps ?? 0),
        // Firmware `lt` is sampler loop period in milliseconds.
        lt:Number(data.lt ?? data.loop ?? data.loopTime ?? 0),
        ctUs:Number(data.ct ?? data.cpu_us ?? data.cpu ?? 0)
      };
    }
    function updatePerfFromTelemetry(ctUs, lt, hostTimeMs){
      const ltUs = (isFinite(lt) && lt > 0) ? (lt * 1000) : NaN;
      const perfLoadPct = (isFinite(ctUs) && ctUs > 0 && isFinite(ltUs))
        ? Math.max(0, Math.min(100, (ctUs / ltUs) * 100))
        : NaN;
      updatePerfLoad(perfLoadPct, hostTimeMs);
    }

    function readSequenceFields(data){
      return {
        sequenceStateCode:Number(data.st ?? data.state ?? 0),
        sequenceTimeMs:data.td != null ? Number(data.td) : null,
        uw:Number(data.uw ?? 0),
        ab:Number(data.ab ?? 0),
        ar:data.ar != null ? Number(data.ar) : null,
        gs:Number(data.gs ?? data.igs ?? 0),
        mode:Number(data.m ?? data.mode ?? -1)
      };
    }

    // Reads the switches, igniter and relays. Values that the board left out fall back to the previous sample; an
    // igniter that was never reported does not count as connected.
    function readBoardSwitches(data){
      const previous = latestTelemetry;
      const read = (raw)=>raw != null ? Number(raw) : NaN;
      const sw = read(data.s ?? data.sw);
      const ic = read(data.ic ?? data.ign);
      const rly = read(data.r ?? data.rly);
      const smRaw = data.sm ?? data.safe ?? null;
      const sm = reconcileBoardControlTelemetry("safety", smRaw != null ? Number(smRaw) : null, true);
      const alRaw = data.al ?? data.arm_lock ?? null;
      const al = reconcileBoardControlTelemetry("armLock", alRaw != null ? Number(alRaw) : null, true);
      const spRaw = data.sp ?? data.arm_physical ?? null;
      const sp = spRaw != null ? Number(spRaw) : null;
      const swKnown = Number.isFinite(sw);
      const icKnown = Number.isFinite(ic);
      const armLockOn = (al != null && Number.isFinite(al))
        ? al !== 0
        : !!(previous && previous.al === 1);
      const physicalArmKnown = Number.isFinite(sp) || (!armLockOn && swKnown);
      const previousRelayMask = previous && Number.isFinite(Number(previous.rly)) ? Number(previous.rly) : 0;
      return {
        sm, al, rly, icKnown, armLockOn, physicalArmKnown,
        physicalArmOn:Number.isFinite(sp) ? sp !== 0 : (physicalArmKnown && sw !== 0),
        swOn:armLockOn || (swKnown ? sw !== 0 : !!(previous && previous.sw === 1)),
        icOn:icKnown ? ic !== 0 : !!(previous && previous.ic === 1),
        relayMask:Math.max(0, Math.trunc(Number.isFinite(rly) ? rly : previousRelayMask))
      };
    }

    function applyBoardReadiness(data, {isReplaySample, isFastReplaySeek}){
      const storageReady = Number(data.sr ?? data.storage_ready ?? NaN);
      if(Number.isFinite(storageReady)) spiFlashReadyState = storageReady !== 0;
      const inspection = Number(data.ip ?? data.inspection ?? data.insp ?? NaN);
      if(!isFastReplaySeek && Number.isFinite(inspection)) applyInspectionAuthorityFromTelemetry(inspection);
      const queueDrops = Number(data.wq ?? data.ws_queue_drop ?? 0);
      if(!isReplaySample && isFinite(queueDrops)) handleWsBackpressureSignal(queueDrops);
    }

    function buildLatestTelemetry(data, switches, sequence){
      const {sm, al, swOn, icOn, relayMask, physicalArmKnown, physicalArmOn} = switches;
      const {sequenceStateCode, sequenceTimeMs, mode, gs, uw} = sequence;
      return {
        sw:swOn ? 1 : 0,
        swPhysical:physicalArmKnown ? (physicalArmOn ? 1 : 0) : null,
        ic:icOn ? 1 : 0,
        rly:relayMask,
        st:sequenceStateCode,
        mode,
        gs,
        uw:uw ? 1 : 0,
        td:optionalNumber(sequenceTimeMs),
        sm:sm != null ? (sm ? 1 : 0) : (safetyModeEnabled ? 1 : 0),
        al:al != null ? (al ? 1 : 0) : null,
        lc_raw:lastLoadcellRaw,
        lc_raw_ok:lastLoadcellRawValid ? 1 : 0,
        lc_ready:lastLoadcellReadyFlag,
        lc_sat:lastLoadcellSaturated ? 1 : 0,
        lc_offset_ok:lastLoadcellOffsetValid,
        deployment_state:optionalNumber(data.deployment_state) ?? 0,
        deployment_flags:optionalNumber(data.deployment_flags) ?? 0,
        flight_phase_code:optionalNumber(data.flight_phase_code) ?? 0,
        gps_fix:optionalFlag(data.gps_fix),
        gps_seen:optionalFlag(data.gps_seen),
        gps_age_ms:optionalNumber(data.gps_age_ms),
        battery_v:readBatteryVoltage(data),
        baro:readVehicleBarometer(data),
        sequence_pyro:optionalNumber(data.daq_seq_pyro)
      };
    }

    // Keeps the last known position and moves both maps. Returns this sample's position, if it has one.
    function updatePositionFromTelemetry(data, {isFastReplaySeek, shouldRefreshUi}){
      const geo = extractTelemetryGeo(data, {koreaOnly:false}) ||
        ((simEnabled && !isReplayDataSourceActive && simState && simState.lastGeo) ? simState.lastGeo : null);
      if(geo && isFinite(Number(geo.lat)) && isFinite(Number(geo.lon))){
        const lat = Number(geo.lat);
        const lon = Number(geo.lon);
        const alt = Number(geo.alt);
        latestTelemetryGeo = {
          lat,
          lon,
          alt:isFinite(alt) ? alt : NaN,
          fix:optionalFlag(data.gps_fix) ?? 1,
          seen:optionalFlag(data.gps_seen) ?? 1,
          ts:Date.now()
        };
        latestTelemetry.gps_lat = lat;
        latestTelemetry.gps_lon = lon;
        latestTelemetry.gps_alt = isFinite(alt) ? alt : null;
        if(shouldRefreshUi) drawMapSafely(updateIntelligentCalibrationMap);
      }
      if(!isFastReplaySeek) drawMapSafely(()=>updateStatusMapFromTelemetry(data));
      return geo;
    }

    // The board's own attitude wins. Without one it is estimated from the raw sensors.
    function updateAttitudeFromTelemetry(data, {ax, ay, az, gx, gy, gz}, timeMs){
      if(stageTelemetryModeActive){
        applyActiveStageGyroAttitude(timeMs);
        return;
      }
      const boardHasAttitude = Number(data.ga ?? data.gyro_att_ok ?? 0) !== 0;
      const roll = Number(data.gr ?? data.gyro_roll_deg ?? data.roll_deg ?? NaN);
      const pitch = Number(data.gp ?? data.gyro_pitch_deg ?? data.pitch_deg ?? NaN);
      const yaw = Number(data.gyw ?? data.gyro_yaw_deg ?? data.yaw_deg ?? NaN);
      const quaternion = data.attitude_q ?? data.attitudeQuat ?? null;
      if(boardHasAttitude && applyFirmwareGyroAttitudeEstimate(roll, pitch, yaw, timeMs, gx, gy, gz, quaternion)) return;
      updateGyroAttitudeEstimate(ax, ay, az, gx, gy, gz, timeMs);
    }

    function measureAltitudeAndSpeed(data, motionData, timeMs, isReplaySample){
      const {altitudeM, speedMps} = getQuickFlightMetrics(motionData, timeMs);
      const quickAltitudeM = isFinite(altitudeM) ? (Math.abs(altitudeM) < 0.05 ? 0 : altitudeM) : NaN;
      const quickSpeedMps = isFinite(speedMps) ? Math.max(0, speedMps) : NaN;
      if(isFinite(quickSpeedMps)){
        // Replay-derived speed is display state, not a field that existed in
        // the source recording. Do not mutate legacy replay samples into
        // looking like they contain a trustworthy recorded scalar speed.
        if(!isReplaySample) data.actual_speed_mps = quickSpeedMps;
        if(motionData && motionData !== data){
          const activeStageState = stageTelemetryStore[cameraHudActiveStageId];
          if(activeStageState) activeStageState.speedMps = quickSpeedMps;
        }
      }
      return {quickAltitudeM, quickSpeedMps};
    }

    function measureFlightPhase(motionData, {quickAltitudeM, quickSpeedMps}, timeMs){
      const ax = Number(motionData && motionData.ax);
      const ay = Number(motionData && motionData.ay);
      const az = Number(motionData && motionData.az);
      const ascentAccelG = calcAscentAccelG(ax, ay, az);
      const quickTotalAccelG = calcTotalAccelG(ax, ay, az);
      const firmwareFlightPhaseInfo = readFirmwareFlightPhase(motionData);
      const flightPhaseInfo = isFlightModeUi()
        ? (firmwareFlightPhaseInfo ||
          updateDerivedFlightPhase(quickAltitudeM, quickSpeedMps, quickTotalAccelG, timeMs))
        : null;
      const reportedRateMps = readTelemetryVerticalSpeedMps(motionData);
      const rateMps = isFinite(reportedRateMps)
        ? reportedRateMps
        : Number(flightPhaseInfo && flightPhaseInfo.verticalSpeedMps);
      return {
        ascentAccelG, quickTotalAccelG, firmwareFlightPhaseInfo, flightPhaseInfo,
        quickAltitudeRateMps:isFinite(rateMps) && Math.abs(rateMps) >= 0.05 ? rateMps : 0
      };
    }

    // A countdown must not go on once the igniter circuit opens. One abort is sent for each countdown.
    function abortCountdownOnIgniterLoss({sequenceStateCode, ab}, {icKnown, icOn}){
      if(sequenceStateCode===0){
        igniterAbortSent = false;
        if(!ab) lastAbortReason = null;
      }else if(sequenceStateCode===1 && isIgniterCheckEnabled() && icKnown && !icOn && !igniterAbortSent){
        igniterAbortSent = true;
        lastAbortReason = "igniter";
        sendAbortCommand().then((sent)=>{
          if(!sent) return;
          addLogLine(t("igniterLostAbortLog"), "ABORT");
          showToast(t("igniterLostAbortToast", {safety:safetyLineSuffix()}), "error");
        });
      }
    }

    // One line of the exported file. Column names are part of the file format.
    function buildTelemetryExportRow(data, motionData, {sensors, switches, sequence, flight, telemetryGeo, timeIso, elapsedMs, dataOrigin, thrustVal, hxHz}){
      const {p, ax, ay, az, gx, gy, gz, lt, ctUs} = sensors;
      const {swOn, icOn, relayMask, armLockOn, physicalArmKnown, physicalArmOn} = switches;
      const geo = telemetryGeo || {}, ejection = getEjectionTelemetry(data);
      return {
        time:timeIso,source:flightRecordSource(),origin:dataOrigin,t:thrustVal,p,alt_m:flight.quickAltitudeM,speed_mps:flight.quickSpeedMps,
        vertical_speed_mps:flight.quickAltitudeRateMps,
        flight_phase:flight.flightPhaseInfo ? flight.flightPhaseInfo.phase : null,
        flight_phase_code:optionalNumber(motionData.flight_phase_code ?? data.flight_phase_code),
        gps_lat:optionalNumber(geo.lat),
        gps_lon:optionalNumber(geo.lon),
        gps_alt:optionalNumber(geo.alt),
        gps_age_ms:optionalNumber(data.gps_age_ms),
        gps_fix:optionalFlag(data.gps_fix),
        gps_seen:optionalFlag(data.gps_seen),
        gps_time_valid:optionalFlag(data.gps_time_valid),
        gps_utc_ms:optionalNumber(data.gps_utc_ms),
        ax,ay,az,gx,gy,gz,lt,elapsed:elapsedMs,hz:hxHz,ct:ctUs,
        battery_v:readBatteryVoltage(data),rssi_dbm:readLinkRssiDbm(data),
        s:swOn?1:0,sp:physicalArmKnown?(physicalArmOn?1:0):null,al:armLockOn?1:0,
        ic:icOn?1:0,r:relayMask,gs:sequence.gs,st:sequence.sequenceStateCode,td:sequence.sequenceTimeMs,
        deployment_state:optionalNumber(ejection.deployment_state),
        deployment_flags:optionalNumber(ejection.deployment_flags),
        mission_alarm_events:missionAlarmsForNextRow.splice(0)
      };
    }

    // A forced refresh comes from a replay jump or a page change, so it reads every size again.
    function onIncomingSample(data, srcTag, opts){
      sampleRenderPass = !(opts && opts.forceUi);
      try{
        processIncomingSample(data, srcTag, opts);
      }finally{
        sampleRenderPass = false;
      }
    }

    function processIncomingSample(data, srcTag, opts){
      const src = String(srcTag || "").toUpperCase();
      const isReplaySample = (src === "REPLAY");
      const sampleOptions = opts || {};
      const isFastReplaySeek = isReplaySample && !!sampleOptions.fastSeek;
      const forceReplayUi = isReplaySample && !!sampleOptions.forceUi;
      if(isReplayDataSourceActive){
        if(!isReplaySample) return;
      }else if(isReplaySample || (simEnabled && !src.startsWith("SIM"))){
        // A connected board goes on sending while the simulation runs.
        return;
      }
      const arrival = sampleOptions.arrival || (isReplaySample ? "new" : classifyIncomingSample(data, Date.now()));
      if(arrival === "late") return;
      const isRepeat = arrival === "repeat";
      const isPaintSkipped = isFastReplaySeek || !!sampleOptions.skipPaint;
      recordWelcomeBoardLink(data,src);
      if(!isPaintSkipped && !isRepeat) telemetryUiSampleCounter++;
      const shouldRefreshUi = !isPaintSkipped && (isRepeat ? newestSample.repeats % UI_SAMPLE_SKIP === 0 :
        sampleOptions.forceUi ||
        telemetryUiSampleCounter === 1 ||
        (simEnabled
          ? (telemetryUiSampleCounter % 2 === 0)
          : ((rxHzWindow > 0 && rxHzWindow <= UI_EVERY_SAMPLE_MAX_HZ) || telemetryUiSampleCounter % UI_SAMPLE_SKIP === 0))
      );
      const nowDate=new Date();
      const hostTimeMs=nowDate.getTime();
      const timeMs = resolveSampleTimeMs(data || {}, isReplaySample, hostTimeMs);
      if(!isFastReplaySeek) publishIncomingSample(data, src, isReplaySample, shouldRefreshUi);
      const flashLinkWaitingForRemote = !isReplaySample && !!data && syncIncomingLinkMode(data);
      const nowOk = Date.now();
      if(src === "SER") lastSerialSampleAt = nowOk;
      countReceivedSample(nowOk, !isRepeat);
      const linkEstablished = markBoardLinkUp(nowOk);
      finishRebootConfirmOnSample(data, isReplaySample, nowOk);

      if(linkEstablished && !isFastReplaySeek) announceBoardLink(srcTag);
      if(!isReplaySample) maybeShowBrownoutWarning(data);
      if(flashLinkWaitingForRemote){
        showFlashLinkWaitingForRemote(data, nowOk, shouldRefreshUi);
        return;
      }
      clearFlashLinkGroundWaitingUi();
      const dataOrigin = normalizeDataOrigin(data);
      data.data_origin = dataOrigin;
      currentDataOrigin = dataOrigin;
      if(isRepeat){
        // Nothing new from the vehicle, but the ground board still tells how the link is doing.
        updateFlashLinkStatusUi(data, shouldRefreshUi);
        return;
      }
      if(!isReplaySample) applyFlightDataLoggingTelemetry(data);
      applyTelemetryStorageFields(data, dataOrigin, isReplaySample, shouldRefreshUi);
      reopenWsAfterHttpSample(src);

      sampleCounter++;

      const timeIso=nowDate.toISOString();
      if(firstSampleMs === null || !isFinite(firstSampleMs)) firstSampleMs = timeMs;
      const elapsedMs = Math.max(0, timeMs - firstSampleMs);
      updateSampleRateWindow(timeMs);

      const {thrustVal, hxHz, hxHzDisplay, thrustMissing} = updateLoadcellFromTelemetry(data, {
        hostTimeMs, elapsedMs, isReplaySample, isFastReplaySeek, shouldRefreshUi
      });
      const sensors = readSensorFields(data);
      const {p, ax, ay, az, gx, gy, gz, lt, ctUs} = sensors;
      updatePerfFromTelemetry(ctUs, lt, hostTimeMs);
      const switches = readBoardSwitches(data);
      const {sm, al, rly, icKnown, armLockOn, physicalArmKnown, physicalArmOn, swOn, icOn, relayMask} = switches;
      const sequence = readSequenceFields(data);
      const {sequenceStateCode, sequenceTimeMs, uw, ab, ar, gs} = sequence;
      applyBoardReadiness(data, {isReplaySample, isFastReplaySeek});
      updateBatteryAndChipTemp(data);

      if(uiSettings && !isReplaySample && !simEnabled) applyBoardSettingsTelemetry(data);
      if(!isReplaySample) updateFlashLinkStatusUi(data, shouldRefreshUi);

      if(!isFastReplaySeek && isFirmwareSequenceRunningState(sequenceStateCode) &&
         confirmOverlayEl &&
         !confirmOverlayEl.classList.contains("hidden")){
        closeSequenceStartOverlay(false);
      }
      if(shouldRefreshUi) syncSequenceInteractionState(sequenceStateCode);
      const allowClientTplusFallback = isReplaySample || simEnabled;
      updateSequenceStateFromTelemetry({sequenceStateCode, sequenceTimeMs, uw, ab, ar, allowClientTplusFallback});
      updateParachuteDeployState(sequenceStateCode, relayMask, !!ab, timeMs);
      updateGyroRecoverySignals(isSingleStageMission() ? getEjectionTelemetry(data) : data);
      latestTelemetry = buildLatestTelemetry(data, switches, sequence);
      if(isFirmwareUpdateOpen() && !firmwareUpdateUiBusy) updateFirmwareUpdateUi();
      if(!isFastReplaySeek) updateGpsFixAlarm(data, isReplaySample);
      const telemetryGeo = updatePositionFromTelemetry(data, {isFastReplaySeek, shouldRefreshUi});

      updateAttitudeFromTelemetry(data, sensors, timeMs);
      const motionTelemetryData = stageTelemetryModeActive
        ? (getActiveGyroTelemetryData(data) || data)
        : data;
      const {quickAltitudeM, quickSpeedMps} = measureAltitudeAndSpeed(data, motionTelemetryData, timeMs, isReplaySample);
      if(!isFastReplaySeek) recordIncomingSampleToApp(data, src, isReplaySample);
      const {ascentAccelG, quickTotalAccelG, firmwareFlightPhaseInfo, flightPhaseInfo, quickAltitudeRateMps} =
        measureFlightPhase(motionTelemetryData, {quickAltitudeM, quickSpeedMps}, timeMs);
      const wasOnPad = !hasRocketLeftPad();
      recordFlightTelemetry(data, motionTelemetryData, {
        now:isReplaySample ? timeMs : nowOk, st:sequenceStateCode, phaseInfo:flightPhaseInfo,
        altitudeM:quickAltitudeM, speedMps:quickSpeedMps
      });
      if(wasOnPad === hasRocketLeftPad()){
        updateDesktopNavAbortButton();
        if(wasOnPad) Object.values(PAD_NOTICE_KEYS).forEach(key=>dismissToastByKey(key, true));
      }
      if(!stageTelemetryModeActive){
        updateGyroPathFromTelemetry(motionTelemetryData, timeMs, {
          altitudeM:quickAltitudeM,
          verticalSpeedMps:quickAltitudeRateMps,
          phase:flightPhaseInfo && flightPhaseInfo.phase
            ? flightPhaseInfo.phase
            : null
        });
      }
      if(!isFastReplaySeek && !stageTelemetryModeActive){
        scheduleLiveGyroRender(gy);
        updateLauncherAutoTilt();
      }
      // Only the 3D gyro rocket is pinned to the pad before launch. Charts and
      // telemetry HUDs must continue to show the actual barometric altitude.
      const gyroPreviewAltitudeM = isGyroAltitudeLaunchActive(
        sequenceStateCode,
        firmwareFlightPhaseInfo ? firmwareFlightPhaseInfo.phase : "")
        ? quickAltitudeM
        : 0;
      // Live mission execution is handled onboard (ESP32 internal flash runtime).
      // Keep JS mission runtime only for replay/simulator validation.
      if(isReplaySample || (simEnabled && !isAraeaFlightSimulation())){
        processReplayMissionRuntime(data, {
          sampleTimeMs: isReplaySample ? Number(data && data._replayTsMs) : timeMs,
          altitudeM: quickAltitudeM,
          sw: swOn ? 1 : 0,
          st:sequenceStateCode,
          tdMs: sequenceTimeMs,
          thrustKgf: thrustVal,
          gyroXDeg: gyroRollDeg,
          gyroYDeg: gyroPitchDeg,
          gyroZDeg: gyroYawDeg
        }, isReplaySample);
      }
      updateFirmwareIdentityFromTelemetry(data, shouldRefreshUi);

      // A replay shows an old countdown; its igniter must not stop the board that is connected now.
      if(!isReplaySample) abortCountdownOnIgniterLoss(sequence, switches);

      appendTelemetryChartHistory({
        timeMs, thrustVal, p, ax, ay,
        az, gx, gy, gz, quickAltitudeM,
        quickSpeedMps, ascentAccelG, quickTotalAccelG, quickAltitudeRateMps
      });

      appendTelemetryHistorySample({
        timeMs, timeIso, t:thrustVal, p, lt, elapsed:elapsedMs, hz:hxHz, ct:ctUs,
        sw:swOn?1:0, ic:icOn?1:0, r:relayMask, st:sequenceStateCode, td:sequenceTimeMs
      });

      appendTelemetryExportRow(buildTelemetryExportRow(data, motionTelemetryData, {
        sensors, switches, sequence, telemetryGeo, timeIso, elapsedMs, dataOrigin, thrustVal, hxHz,
        flight:{quickAltitudeM, quickSpeedMps, quickAltitudeRateMps, flightPhaseInfo}
      }), shouldRefreshUi);

      // ✅ LOCKOUT 반영(보드가 내보내면)
      if(Number(data.lko ?? data.lockout ?? data.rf ?? 0) === 1){
        applyLockoutTelemetry(Number(data.rm ?? data.rmask ?? 0), isFastReplaySeek);
      }

      // 점화 분석
      updateIgnitionAnalysisFromTelemetry(data, {timeMs, sequenceStateCode, p, thrustVal, isFastReplaySeek});
      if(shouldRefreshUi){
        updateMotorInfoPanel();
        renderChipTempModal();
        renderPerfModal();
      }

      // UI 업데이트는 데이터 수집과 분리한다. 라이브 데이터는 모두 보존하고
      // DOM/Canvas 렌더링만 제한해 입력 및 3D 자세 반응 시간을 안정화한다.
      if(shouldRefreshUi){
        applyTelemetryConnectionAndSwitchStatus({
          sm, icKnown, swOn, icOn, gs
        });
        // A board that never reported ARM is unknown, not OFF.
        const shownSwOn = physicalArmKnown || armLockOn ? swOn : null;
        const arm = readArmDisplay({s:shownSwOn, sp:physicalArmKnown ? physicalArmOn : null, al:armLockOn});
        renderTelemetryMetrics({
          thrustVal, hxHzDisplay, thrustMissing, p, rly,
          arm, relayMask, quickAltitudeM,
          quickSpeedMps, gyroPreviewAltitudeM
        });
        renderTelemetrySequenceAndCharts({
          data, forceReplayUi, nowOk, sm, al,
          arm, swOn:shownSwOn, icOn,
          sequenceStateCode, sequenceTimeMs, ab, gs, allowClientTplusFallback,
          quickAltitudeM, quickSpeedMps, quickTotalAccelG, flightPhaseInfo, quickAltitudeRateMps
        });
      }

      // OBS HUD is a telemetry consumer, not part of the dashboard render loop.
      // Publish it from the sample pipeline so ordinary sensor frames keep
      // moving even when no event/state transition causes a DOM refresh.
      if(!isFastReplaySeek && shouldRefreshUi){
        publishOverlaySample(()=>buildOverlaySample(data, {
          isReplaySample, sequenceStateCode, sequenceTimeMs, flightPhaseInfo,
          quickAltitudeM, quickAltitudeRateMps, quickSpeedMps, quickTotalAccelG,
          swOn, icOn, thrustVal, p, ab
        }));
      }

      if(!isFastReplaySeek && typeof window !== "undefined" && window.Flash7?.telemetryStore){
        publishTelemetrySnapshot(data, src, nowOk, {
          stageId:resolveTelemetryStageId(data),
          state:sequenceStateCode,
          altitudeM:quickAltitudeM,
          altitudeRateMps:quickAltitudeRateMps,
          speedMps:quickSpeedMps,
          totalAccelG:quickTotalAccelG,
          rollDeg:gyroRollDeg,
          pitchDeg:gyroPitchDeg,
          yawDeg:gyroYawDeg,
          dataOrigin
        });
      }

      if(!isFastReplaySeek){
        evaluateRuntimeAlarms(nowOk);
      }
    }
    function appendTelemetryChartHistory({
      timeMs, thrustVal, p, ax, ay,
      az, gx, gy, gz, quickAltitudeM,
      quickSpeedMps, ascentAccelG, quickTotalAccelG, quickAltitudeRateMps
    }){
      thrustBaseHistory.push(thrustVal);
      pressureBaseHistory.push(p);
      // Keep altitude continuity: missing/invalid sample should not inject a hard zero spike.
      const prevAltitude = quickAltitudeHistory.length ? quickAltitudeHistory[quickAltitudeHistory.length - 1] : 0;
      quickAltitudeHistory.push(isFinite(quickAltitudeM) ? quickAltitudeM : (isFinite(prevAltitude) ? prevAltitude : 0));
      const prevAltitudeRate = quickAltitudeRateHistory.length
        ? quickAltitudeRateHistory[quickAltitudeRateHistory.length - 1]
        : 0;
      quickAltitudeRateHistory.push(isFinite(quickAltitudeRateMps)
        ? quickAltitudeRateMps
        : (isFinite(prevAltitudeRate) ? prevAltitudeRate : 0));
      const prevVelocity = quickVelocityHistory.length ? quickVelocityHistory[quickVelocityHistory.length - 1] : 0;
      quickVelocityHistory.push(isFinite(quickSpeedMps) ? quickSpeedMps : (isFinite(prevVelocity) ? prevVelocity : 0));
      const prevSpeed = quickSpeedHistory.length ? quickSpeedHistory[quickSpeedHistory.length - 1] : 1;
      quickSpeedHistory.push(isFinite(quickTotalAccelG) ? quickTotalAccelG : (isFinite(prevSpeed) ? prevSpeed : 1));
      const gyroSpeedDps = Math.sqrt((gx * gx) + (gy * gy) + (gz * gz));
      gyroSpeedHistory.push(isFinite(gyroSpeedDps) ? gyroSpeedDps : 0);
      const accelMagVal = quickTotalAccelG;
      accelMagHistory.push(accelMagVal);
      ascentAccelHistory.push(isFinite(ascentAccelG) ? ascentAccelG : 0);
      accelXHistory.push(ax);
      accelYHistory.push(ay);
      accelZHistory.push(az);
      gyroXHistory.push(gx);
      gyroYHistory.push(gy);
      gyroZHistory.push(gz);
      const prevChipTemp = chipTempHistory.length ? Number(chipTempHistory[chipTempHistory.length - 1]) : 0;
      chipTempHistory.push((lastChipTempC != null && isFinite(Number(lastChipTempC)))
        ? Number(lastChipTempC)
        : (isFinite(prevChipTemp) ? prevChipTemp : 0));
      const prevPerfLoad = perfLoadHistory.length ? Number(perfLoadHistory[perfLoadHistory.length - 1]) : 0;
      perfLoadHistory.push((lastPerfLoadPct != null && isFinite(Number(lastPerfLoadPct)))
        ? Number(lastPerfLoadPct)
        : (isFinite(prevPerfLoad) ? prevPerfLoad : 0));
      const prevBatteryPct = batteryPctHistory.length ? Number(batteryPctHistory[batteryPctHistory.length - 1]) : 0;
      batteryPctHistory.push((lastBatteryPct != null && isFinite(Number(lastBatteryPct)))
        ? Number(lastBatteryPct)
        : (isFinite(prevBatteryPct) ? prevBatteryPct : 0));
      chartTimeHistory.push(timeMs);

      if(thrustBaseHistory.length > CHART_HISTORY_MAX + HISTORY_TRIM_CHUNK){
        const remove = thrustBaseHistory.length - CHART_HISTORY_MAX;
        thrustBaseHistory.splice(0, remove);
        pressureBaseHistory.splice(0, remove);
        quickAltitudeHistory.splice(0, remove);
        quickAltitudeRateHistory.splice(0, remove);
        quickVelocityHistory.splice(0, remove);
        quickSpeedHistory.splice(0, remove);
        gyroSpeedHistory.splice(0, remove);
        accelMagHistory.splice(0, remove);
        ascentAccelHistory.splice(0, remove);
        accelXHistory.splice(0, remove);
        accelYHistory.splice(0, remove);
        accelZHistory.splice(0, remove);
        gyroXHistory.splice(0, remove);
        gyroYHistory.splice(0, remove);
        gyroZHistory.splice(0, remove);
        chipTempHistory.splice(0, remove);
        perfLoadHistory.splice(0, remove);
        batteryPctHistory.splice(0, remove);
        chartTimeHistory.splice(0, remove);
      }
    }

    function applyTelemetryConnectionAndSwitchStatus({
      sm, icKnown, swOn, icOn, gs
    }){
      updateConnectionUI(true);

      if(prevSwState===null) prevSwState=swOn;
      else if(prevSwState!==swOn){
        prevSwState=swOn;
        if(prevSwState){
          addLogLine(t("switchHighLog"), "SW");
          if(isIgniterCheckEnabled() && icKnown && !icOn){
            showToast(t("countdownIgniterRequired", {safety:safetyLineSuffix()}), "notice");
          }else{
            showToast(t("switchHighToast", {safety:safetyLineSuffix()}),"warn");
          }
        }else{
          addLogLine(t("switchLowLog"), "SW");
          showToast(t("switchLowToast", {safety:safetyLineSuffix()}),"info");
        }
      }

      if(icKnown){
        if(prevIcState===null) prevIcState=icOn;
        else if(prevIcState!==icOn){
          prevIcState=icOn;
          if(prevIcState){
            addLogLine(t("igniterOkLog"), "IGN");
            showToast(t("igniterOkToast", {safety:safetyLineSuffix()}),"success");
          }else{
            addLogLine(t("igniterNoLog"), "IGN");
            showToast(t("igniterNoToast", {safety:safetyLineSuffix()}),"warn");
            if(isIgniterCheckEnabled()){
              controlAuthority = false;
              inspectionState = "failed";
              updateInspectionPill();
              updateControlAccessUI(currentSt);
              showToast(t("inspectionRequiredToast"), "notice");
            }
          }
        }
      }

      if(prevGsState===null) prevGsState=!!gs;
      else if(prevGsState!==!!gs){
        prevGsState=!!gs;
        if(prevGsState){
          addLogLine(t("igsOnLog"), "SAFE");
          showToast(t("igsOnToast", {safety:safetyLineSuffix()}),"warn",{key:"igs-toggle"});
        }else{
          addLogLine(t("igsOffLog"), "SAFE");
          showToast(t("igsOffToast", {safety:safetyLineSuffix()}),"info",{key:"igs-toggle"});
        }
      }

      if(sm != null){
        if(prevSmState===null) prevSmState=!!sm;
        else if(prevSmState!==!!sm){
          prevSmState=!!sm;
        }
        safetyModeEnabled = !!sm;
        if(uiSettings && uiSettings.safetyMode !== safetyModeEnabled){
          uiSettings.safetyMode = safetyModeEnabled;
          saveSettings();
        }
      }

    }

    function renderTelemetryMetrics({
      thrustVal, hxHzDisplay, thrustMissing, p, rly,
      arm, relayMask, quickAltitudeM,
      quickSpeedMps, gyroPreviewAltitudeM
    }){
      const thrustDisp=convertThrustForDisplay(thrustVal);
      const thrustUnit = (uiSettings && uiSettings.thrustUnit) ? uiSettings.thrustUnit : "kgf";
      const inFlightMode = isFlightModeUi();
      updateQuickMetricLabels();
      updateQuickAuxLabels();
      if(inFlightMode){
        const altVal = quickAltitudeM;
        if(el.thrust){
          const metric = el.thrust.closest(".status-metric");
          if(metric){
            metric.classList.remove("is-alert");
            metric.classList.remove("loadcell-blink");
          }
          el.thrust.innerHTML = isFinite(altVal)
            ? `<span class="num">${altVal.toFixed(1)}</span><span class="unit">m</span>`
            : `<span class="num">--</span><span class="unit">m</span>`;
        }
        if(el.pressure){
          el.pressure.innerHTML = isFinite(quickSpeedMps)
            ? `<span class="num">${quickSpeedMps.toFixed(1)}</span><span class="unit">m/s</span>`
            : `<span class="num">--</span><span class="unit">m/s</span>`;
        }
      }else{
        resetQuickFlightMetricsState();
        if(el.thrust){
          const metric = el.thrust.closest(".status-metric");
          if(thrustMissing){
            el.thrust.innerHTML = "로드셀 시스템을<br>점검하세요";
            if(metric) metric.classList.add("is-alert");
            if(metric) metric.classList.toggle("loadcell-blink", loadcellErrorActive);
          }else{
            if(metric) metric.classList.remove("is-alert");
            if(metric) metric.classList.remove("loadcell-blink");
            el.thrust.innerHTML = `<span class="num">${formatThrustDisplay(thrustDisp)}</span><span class="unit">${thrustUnit}</span>`;
          }
        }
        if(el.pressure) el.pressure.innerHTML = `<span class="num">${formatQuickPressureDisplay(p)}</span><span class="unit">MPa</span>`;
      }
            syncExpandedQuickMetrics();
            if(inFlightMode && el.gyro3dHudMetricPrimaryValue){
      el.gyro3dHudMetricPrimaryValue.innerHTML = isFinite(gyroPreviewAltitudeM)
        ? `<span class="num">${gyroPreviewAltitudeM.toFixed(1)}</span><span class="unit">m</span>`
        : `<span class="num">--</span><span class="unit">m</span>`;
            }

      if(el.thrustGauge){
        const maxThrust = (String(thrustUnit).toLowerCase() === "lbf") ? THRUST_GAUGE_MAX_LBF : THRUST_GAUGE_MAX_KGF;
        const thrustVal = thrustMissing ? 0 : Math.max(0, thrustDisp);
        const thrustPct = Math.min(100, (maxThrust > 0 && isFinite(thrustVal) ? (thrustVal / maxThrust) * 100 : 0));
        el.thrustGauge.style.setProperty("--gauge-pct", thrustPct.toFixed(1) + "%");
      }
      if(el.pressureGauge){
        const pressureVal = Math.max(0, p);
        const pressurePct = Math.min(100, (PRESSURE_GAUGE_MAX_MPA > 0 ? (pressureVal / PRESSURE_GAUGE_MAX_MPA) * 100 : 0));
        el.pressureGauge.style.setProperty("--gauge-pct", pressurePct.toFixed(1) + "%");
      }

      ensureSpiFlashStateKnown();
      if(el.quickHxHz){
        if(inFlightMode){
          const sdTextHx = (spiFlashReadyState == null) ? "--" : (spiFlashReadyState ? "READY" : "NOT READY");
        updateNumValue(el.quickHxHz, sdTextHx);
          setQuickItemStatus(el.quickHxHz, (spiFlashReadyState == null) ? null : (spiFlashReadyState ? "ok" : "warn"));
        }else{
          const hxNum = (hxHzDisplay>0 && isFinite(hxHzDisplay)) ? hxHzDisplay.toFixed(0) : "--";
        updateNumValue(el.quickHxHz, hxNum, "Hz");
          setQuickItemStatus(el.quickHxHz, null);
        }
      }
      if(el.quickNullValue){
        if(inFlightMode){
          const displayYawDeg = getGyroDisplayYawDeg();
        updateNumValue(el.quickNullValue, displayYawDeg.toFixed(1), "deg");
          setQuickItemStatus(el.quickNullValue, null);
        }else{
          const sdText = (spiFlashReadyState == null) ? "--" : (spiFlashReadyState ? "READY" : "NOT READY");
        updateNumValue(el.quickNullValue, sdText);
          setQuickItemStatus(el.quickNullValue, (spiFlashReadyState == null) ? null : (spiFlashReadyState ? "ok" : "warn"));
        }
      }

      showQuickArm(arm);

      if(el.quickRelay1 || el.quickRelay2 || el.quickMetricPyro){
        const rlyMask = (rly == null || !Number.isFinite(rly)) ? null : relayMask;
        const r2On = (rlyMask == null) ? null : ((rlyMask & 2) !== 0);
        const lockMask = lockoutLatched ? (lockoutRelayMask || 0) : 0;
        const lockAll = lockoutLatched && lockMask === 0;
        const r2Lock = lockoutLatched && (lockAll || ((lockMask & 2) !== 0));

        const pyro = readPyroDisplay(rlyMask, lockoutLatched);
        if(el.quickRelay1){
          updateNumValue(el.quickRelay1, pyro.text);
          setQuickItemStatus(el.quickRelay1, pyro.tone);
        }
        updateNumValue(el.quickMetricPyro, pyro.text);
        if(el.quickRelay2){
          if(inFlightMode){
            const displayRollDeg = getGyroDisplayRollDeg();
          updateNumValue(el.quickRelay2, displayRollDeg.toFixed(1), "deg");
            setQuickItemStatus(el.quickRelay2, null);
          }else{
            let r2Label = (r2On == null) ? "--" : (r2On ? t("relayOn") : t("relayOff"));
            let r2Status = (r2On == null) ? null : (r2On ? "ok" : "warn");
            if(r2Lock){
              r2Label = "ERROR";
              r2Status = "bad";
            }
          updateNumValue(el.quickRelay2, r2Label);
            setQuickItemStatus(el.quickRelay2, r2Status);
          }
        }
      }

    }

    // The state shown on the dashboard. Faults come first, then the flight phase, then the sequence.
    function resolveSequenceStatus({sequenceStateCode, ab, icOn, flightPhaseInfo, parachuteStatusActive}){
      let stateLabel="--";
      let stateStatus=null;
      let isNotArmed=false;
      const showFlightPhase =
        isFlightModeUi() &&
        !!flightPhaseInfo &&
        !lockoutLatched &&
        !ab &&
        !loadcellErrorActive &&
        !sequenceActive &&
        sequenceStateCode !== 1;
      if(lockoutLatched) stateLabel = t("statusLockout");
      else if(ab) stateLabel = t("statusAbort");
      else if(sequenceStateCode===5){
        stateLabel = "LAUNCH FAULT";
        stateStatus = "bad";
      }
      else if(sequenceStateCode===4){
        stateLabel = "WAITING LAUNCH";
        stateStatus = "warn";
      }
      else if(showFlightPhase && (sequenceStateCode === 0 || sequenceStateCode === 2 || sequenceStateCode === 3)){
        stateLabel = flightPhaseInfo.label;
        stateStatus = flightPhaseInfo.status;
        isNotArmed = !icOn && flightPhaseInfo.phase === FLIGHT_PHASES.PRE_FLIGHT;
      }
      else if(sequenceStateCode===3) stateLabel = "T+";
      else if(sequenceStateCode===2) stateLabel = t("statusIgnition");
      else if(sequenceStateCode===1) stateLabel = t("statusCountdown");
      else if(parachuteStatusActive) stateLabel = t("statusParachute");
      else if(sequenceActive) stateLabel = t("statusSequence");
      else if(sequenceStateCode===0){
        if(loadcellErrorActive){
          stateLabel = t("statusLoadcellCheck");
        }else{
          isNotArmed = !icOn;
          stateLabel = isNotArmed ? t("statusNotArmed") : t("statusReady");
        }
      }
      if(stateStatus == null){
        if(lockoutLatched || ab || sequenceStateCode===2 || sequenceStateCode===5) stateStatus = "bad";
        else if(sequenceStateCode===3) stateStatus = "ok";
        else if(sequenceStateCode===4) stateStatus = "warn";
        else if(parachuteStatusActive) stateStatus = "ok";
        else if(sequenceStateCode===1 || sequenceActive || (sequenceStateCode===0 && (!icOn || loadcellErrorActive))) stateStatus = "warn";
        else if(sequenceStateCode===0) stateStatus = "ok";
      }
      if(isAraeaFlightSimulation() && !lockoutLatched && !ab){
        stateLabel = getAraeaStepLabel(getAraeaSimulationStep(simState, Date.now()));
        stateStatus = sequenceStateCode===1 ? "warn" : "ok";
      }
      return {stateLabel, stateStatus, isNotArmed};
    }
    function renderSequenceStatus({stateLabel, stateStatus, isNotArmed}){
      const loadcellLabel = t("statusLoadcellCheck");
      const stateHtml = (stateLabel === loadcellLabel)
        ? loadcellLabel.replace(" ", "<br>")
        : String(stateLabel).replace(/_/g, "<br>");
      el.quickState.innerHTML = `<span class="num">${stateHtml}</span>`;
      el.quickState.classList.toggle("is-not-armed", isNotArmed);
      const quickStateItem = el.quickState.closest(".item-quick-state");
      if(quickStateItem){
        quickStateItem.classList.toggle("state-lockout", lockoutLatched);
      }
      setQuickItemStatus(el.quickState, stateStatus);
    }
    function syncSafetyAndArmControls({gs, sm, al, arm}){
      if(el.igswitch) el.igswitch.checked=!!gs;
      if(el.safeModeToggle && sm != null){
        el.safeModeToggle.checked = !!sm;
        updateTogglePill(el.safeModePill, el.safeModeToggle.checked);
      }
      if(el.armLockToggle && al != null){
        el.armLockToggle.checked = !!al;
        updateTogglePill(el.armLockPill, el.armLockToggle.checked);
        updateMobileArmLockWideButton();
      }
      updateMobileDashboardSafetyArmState();
      if(el.mobilePreviewArm) el.mobilePreviewArm.textContent = arm.text;
    }
    function formatSequenceClock(ms){
      const value = Math.max(0, Math.round(Number(ms) || 0));
      return [Math.floor(value / 60000), Math.floor((value % 60000) / 1000), Math.floor((value % 1000) / 10)]
        .map((part)=>String(part).padStart(2, "0"))
        .join(":");
    }
    // Shows T- or T+ and keeps the countdown voice in step. Returns whether time after launch is running.
    function renderSequenceClock({sequenceStateCode, sequenceTimeMs, allowClientTplusFallback}){
      if(!el.countdown) return false;
      let tplusActive = false;
      let prefix = "T- ";
      let cdText="--:--:--";
      let useTd = (sequenceTimeMs != null && isFinite(sequenceTimeMs) && !(sequenceStateCode === 0 && Number(sequenceTimeMs) === 0));
      if(useTd && allowClientTplusFallback && sequenceTimeMs < 0 && localTplusActive && localTplusStartMs != null){
        useTd = false;
      }

      if(useTd){
        if(sequenceStateCode === 1 || sequenceTimeMs < 0){
          const msRemain = Math.max(0, Math.round(Math.abs(sequenceTimeMs)));

          cdText = formatSequenceClock(msRemain);
          syncCountdownAudio(msRemain,{counting:sequenceStateCode===1,launched:false,
            enabled:!isReplayScreenActive || !!replayState.playing});
        }else if(sequenceStateCode === 2 || sequenceStateCode === 3 || sequenceTimeMs >= 0){
          prefix = "T+ ";
          const elapsedMs = Math.max(0, Math.round(Math.abs(sequenceTimeMs)));
          tplusActive = true;

          cdText = formatSequenceClock(elapsedMs);
          syncCountdownAudio(0,{counting:false,launched:true,enabled:!isReplayScreenActive || !!replayState.playing});
        }
      }else if(localTplusActive && localTplusStartMs!=null){
        prefix = "T+ ";
        const elapsedMs = Math.max(0, Date.now() - localTplusStartMs);
        tplusActive = true;

        cdText = formatSequenceClock(elapsedMs);
        syncCountdownAudio(0,{counting:false,launched:true,enabled:!isReplayScreenActive || !!replayState.playing});
      }else{
        stopCountdownAudio();

      }
      const cdLabel = prefix + cdText;
      el.countdown.textContent = cdLabel;
      if(el.countdownMobile) el.countdownMobile.textContent = cdLabel;

      syncMobileSequenceTime();
      return tplusActive;
    }
    // "Stay away from the pad" only makes sense while the rocket stands there.
    const PAD_NOTICE_KEYS = Object.freeze({firing:"pad-firing", thrust:"pad-thrust", misfire:"pad-misfire"});
    function announceSequenceStatus(statusCode){
      if(statusCode===1){
        addLogLine(t("countdownStartLog"),"COUNT");
        if(Date.now() >= suppressCountdownToastUntil){
          showToast(t("countdownStartToast", {safety:safetyLineSuffix()}),"warn");
        }
      }else if(statusCode===2){
        addLogLine(t("ignitionFiringLog"),"IGNITE");
        if(Date.now() >= suppressIgnitionToastUntil && !hasRocketLeftPad()){
          showToast(t("ignitionFiringToast", {safety:safetyLineSuffix()}),"ignite",{key:PAD_NOTICE_KEYS.firing});
        }
      }else if(statusCode===0 && lastStatusCode===2){
        addLogLine(t("sequenceCompleteLog"),"DONE");
        showToast(t("sequenceCompleteToast"),"success");
      }else if(statusCode===4){
        const reasonLabel = getAbortReasonLabel();
        addLogLine(t("sequenceAbortedLog") + " (" + reasonLabel + ")", "ABORT");
        showToast(t("sequenceAbortedToastReason", {reason:reasonLabel, safety:safetyLineSuffix()}),"error");
        lastAbortReason = null;
      }else if(statusCode===3){
        showToast(t("notArmedToast", {safety:safetyLineSuffix()}),"notice");
      }else if(statusCode===7){
        const chuteCh = parachuteDeployChannel || getParachuteChannel();
        addLogLine(t("statusParachuteLog", {ch:chuteCh}), "PYRO");
        showToast(t("statusParachuteToast", {ch:chuteCh}), "info", {key:"parachute-deploy"});
      }else if(statusCode===9){
        const now = Date.now();
        if(now - lastLockoutToastMs > 5000){
          lastLockoutToastMs = now;
          const name = relayMaskName(lockoutRelayMask);
          showToast(t("lockoutDetectedToastShort", {name}), "error", {duration:12000});
        }
      }
    }
    function getCountdownTotalMs(data){
      return clampCountdownMs(
        Number(data.virtual_countdown_total_ms) ||
          Number((uiSettings && uiSettings.countdownSec) || COUNTDOWN_SEC_RANGE.fallback) * 1000
      );
    }
    function readMissionEventFields(data){
      return {
        ignitionDelayMs:data.ignition_delay_ms,
        ignitionDelayValid:data.ignition_delay_valid,
        deploymentState:data.deployment_state,
        deploymentFlags:data.deployment_flags,
        flightPhaseCode:data.flight_phase_code,
        missionAlarmEvents:data.mission_alarm_events,
        missionAlarmTitle:data.mission_alarm_title,
        missionAlarmMessage:data.mission_alarm_message
      };
    }
    function followLatestChartData(){
      const len=thrustBaseHistory.length;
      const lastTime = (len > 0) ? chartTimeHistory[len - 1] : 0;
      let windowMs = chartView.windowMs || CHART_WINDOW_MS_DEFAULT;
      if(windowMs < CHART_WINDOW_MS_MIN) windowMs = CHART_WINDOW_MS_MIN;
      if(windowMs > CHART_WINDOW_MS_MAX) windowMs = CHART_WINDOW_MS_MAX;
      chartView.windowMs = windowMs;
      chartView.allowSmallWindow = false;
      chartView.startMs = lastTime - windowMs;
    }

    function renderTelemetrySequenceAndCharts({
      data, forceReplayUi, nowOk, sm, al,
      arm, swOn, icOn,
      sequenceStateCode, sequenceTimeMs, ab, gs, allowClientTplusFallback,
      quickAltitudeM, quickSpeedMps, quickTotalAccelG, flightPhaseInfo, quickAltitudeRateMps
    }){
      const parachuteStatusActive = isParachuteDeployStatusActive(sequenceStateCode, !!ab);
      let cameraStateLabel = "";
      let cameraStateStatus = null;
      if(el.quickState){
        const status = resolveSequenceStatus({sequenceStateCode, ab, icOn, flightPhaseInfo, parachuteStatusActive});
        renderSequenceStatus(status);
        cameraStateLabel = String(status.stateLabel || "--").replace(/\s+/g, " ").trim() || "--";
        cameraStateStatus = status.stateStatus;
        lastOverlayStateText = cameraStateLabel;
        lastOverlayStateStatus = cameraStateStatus;
      }

      syncSafetyAndArmControls({gs, sm, al, arm});
      const tplusActive = renderSequenceClock({sequenceStateCode, sequenceTimeMs, allowClientTplusFallback});
      updateAbortButtonLabel(isFirmwareTplusState(sequenceStateCode) || (tplusActive && sequenceStateCode !== 2));
      const statusCode=setStatusFromState(sequenceStateCode,icOn,!!ab,lockoutLatched, sequenceActive, parachuteStatusActive);
      syncCountdownInlineStatus();

      setButtonsFromState(sequenceStateCode, lockoutLatched, sequenceActive);
      syncCameraHud(buildCameraHudStageValues({
        stateText:cameraStateLabel,
        stateStatus:cameraStateStatus,
        st:sequenceStateCode,
        td:sequenceTimeMs,
        countdownTotalMs:getCountdownTotalMs(data),
        altitudeM:quickAltitudeM,
        altitudeRateMps:quickAltitudeRateMps,
        speedMps:quickSpeedMps,
        gforceG:quickTotalAccelG,
        swOn,
        sp:arm.physical,
        al:arm.lock,
        icOn,
        chip_temp_c:data.chip_temp_c ?? data.ctemp ?? data.chip_temp ?? data.chipTemp,
        chip_temp_ok:data.chip_temp_ok ?? data.ctemp_ok ?? data.chipTempOk,
        ...readMissionEventFields(data)
      }));
      syncHeaderStatus();
      if(statusCode!==lastStatusCode){
        announceSequenceStatus(statusCode);
        lastStatusCode=statusCode;
      }
      if(virtualMissionActive) renderVirtualMissionUi(nowOk);
      if(autoScrollChart) followLatestChartData();
      if(stageTelemetryModeActive) syncDashboardSelectedStageTelemetry();

      const nowPerf=(typeof performance!=="undefined" && performance.now) ? performance.now() : Date.now();
      if(forceReplayUi || nowPerf-lastChartRedraw>=CHART_MIN_INTERVAL){
        redrawCharts();
        lastChartRedraw=nowPerf;
      }
    }


    // =====================
    // Wi-Fi 폴링 루프
    // =====================
    // Polling and storage are implemented by dedicated runtime modules.
