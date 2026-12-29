/* FLASH7 runtime module: flash7-telemetry.js. Loaded in manifest order by flash7-loader.js. */
    let quickAltitudeRateHistory = [];
    let quickVelocityHistory = [];
    let quickSpeedHistory = [];
    let gyroSpeedHistory = [];
    const SAMPLE_HISTORY_MAX = 10000;
    const RAW_LOG_MAX   = 20000;
    const HISTORY_TRIM_CHUNK = 256;
    const IGN_PRESSURE_WINDOW_THRESHOLD_MPA = 0.3;
    const IGN_PRE_WINDOW_MS    = 2000;
    const IGN_POST_WINDOW_MS   = 1000;
    let prevStForIgn = 0;
    const missionAlarmEventKeys = new Set();
    const MAX_POINTS         = 300;
    // Keep the main console and OBS HUD on the same visible sample cadence.
    // 50 Hz live telemetry becomes 25 Hz UI, while 60 fps replay rendering
    // settles near 30 Hz without running the full DOM path for every packet.
    const UI_SAMPLE_SKIP     = 2;
    const CHART_MIN_INTERVAL = 40;
    let lastChartRedraw = 0;
    let telemetryUiSampleCounter = 0;
    let rxWindowStartMs = 0;
    let rxWindowCount = 0;
    let sampleRateWindowStartMs = 0;
    let sampleRateWindowCount = 0;
    let lastSampleTimelineMs = NaN;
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
    let lastPerfCpuUs = null;
    let lastPerfLoopUs = null;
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
          "SERVO CH1 command failed.":"서보 CH1이 명령을 처리하지 못했습니다.",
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
          "Virtual T+ started. No pyro output; CH1/CH2 servo schedule is active.":"점화는 하지 않고 서보만 실제로 움직입니다.",
          "Mission standby rejected. Physical ARM is released; safety mode enabled.":"ARM이 풀려 있어 미션 대기를 시작하지 않고 안전 모드를 켰습니다.",
          "Mission standby rejected. ARM/separation mechanism is released; safety mode enabled.":"ARM이나 단 분리 장치가 풀려 있어 미션 대기를 시작하지 않고 안전 모드를 켰습니다.",
          "Waiting for stable stage-1 physical ARM release.":"1단 ARM이 완전히 풀리기를 기다립니다. 접근하지 마세요.",
          "Waiting for physical ARM release or thrust-flight detection.":"ARM이 풀리거나 추력이 감지되면 이륙으로 판단합니다. 접근하지 마세요.",
          "Remote ARM release received.":"다른 단에서 ARM이 풀렸다는 신호를 받았습니다.",
          "Local ARM release confirmed.":"이 단의 ARM이 풀린 것을 확인했습니다.",
          "Hall sensor confirmed magnet departure.":"분리 감지 센서가 2단이 떨어진 것을 확인했습니다.",
          "Ignition ended without stage-1 ARM release. Keep clear of the vehicle.":"점화가 끝났는데 1단 ARM이 풀리지 않았습니다. 기체에 접근하지 마세요.",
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
      return {
        title:localizedTitle || title || "미션 알람",
        message:localizedMessage || "미션 알람"
      };
    }

    function handleMissionAlarmTelemetry(data, src, isReplaySample, stageIdOverride){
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
      events.forEach((event)=>{
        const seq = Number(event && event.seq);
        if(!isFinite(seq) || seq <= 0) return;
        const block = Math.max(0, Math.round(Number(event.block) || 0));
        const timestampMs = Math.max(0, Math.round(Number(event.timestampMs) || 0));
        const eventStageId = Number(event && (event.stageId ?? event.stage_id)) || resolvedStageId || 0;
        const eventKey = (isReplaySample ? "replay" : "live") +
          ":s" + eventStageId + ":" + seq + ":" + (isReplaySample ? timestampMs : "");
        if(missionAlarmEventKeys.has(eventKey)) return;
        missionAlarmEventKeys.add(eventKey);
        if(missionAlarmEventKeys.size > 256){
          const oldestKey = missionAlarmEventKeys.values().next().value;
          if(oldestKey) missionAlarmEventKeys.delete(oldestKey);
        }
        const localized = localizeFirmwareMissionAlarm(event.title, event.message);
        const stagePrefix = eventStageId === 1 ? "1단 · " : (eventStageId === 2 ? "2단 · " : "");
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
      logDataRevision += 1;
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

    function countReceivedSample(nowMs){
      if(rxWindowStartMs === 0) rxWindowStartMs = nowMs;
      rxWindowCount++;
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
          latestAvionicsStorageOkMs = Date.now();
        }
      }else{
        latestSpiFlashStorageInfo = telemetryStorageInfo;
        latestSpiFlashStorageOkMs = Date.now();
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
      const lcScaleRaw = (data.lc_scale != null) ? Number(data.lc_scale) : null;
      lastLoadcellRawValid = lcRawOk && isFinite(lcRawNum);
      lastLoadcellRaw = lastLoadcellRawValid ? lcRawNum : null;
      lastLoadcellReadyFlag = (lcReadyRaw != null && isFinite(lcReadyRaw)) ? (lcReadyRaw !== 0 ? 1 : 0) : null;
      lastLoadcellSaturated = !!(lcSatRaw != null && isFinite(lcSatRaw) && lcSatRaw !== 0);
      lastLoadcellOffsetValid = (lcOffsetOkRaw != null && isFinite(lcOffsetOkRaw)) ? (lcOffsetOkRaw !== 0 ? 1 : 0) : null;
      lastLoadcellNoiseDeadband = (lcNoiseRaw != null && isFinite(lcNoiseRaw)) ? lcNoiseRaw : lastLoadcellNoiseDeadband;
      lastLoadcellScale = (lcScaleRaw != null && isFinite(lcScaleRaw)) ? lcScaleRaw : lastLoadcellScale;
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

    function updatePerfLoad(perfLoadPct, ctUs, ltUs, nowMs){
      if(isFinite(perfLoadPct)){
        lastPerfLoadRawPct = Number(perfLoadPct);
        if(lastPerfLoadPct == null || !isFinite(Number(lastPerfLoadPct))){
          lastPerfLoadPct = Number(perfLoadPct);
        }else{
          const prev = Number(lastPerfLoadPct);
          const smoothed = prev + ((Number(perfLoadPct) - prev) * PERF_LOAD_EMA_ALPHA);
          lastPerfLoadPct = Math.max(0, Math.min(100, smoothed));
        }
        lastPerfCpuUs = isFinite(ctUs) ? ctUs : null;
        lastPerfLoopUs = isFinite(ltUs) ? ltUs : null;
        lastPerfSampleMs = nowMs;
      }
    }

    function updateBatteryAndChipTemp(data){
      const battRaw = data.vbatt ?? data.vbat ?? data.batt ?? data.battery ?? data.iv ?? null;
      if(battRaw != null && isFinite(Number(battRaw))){
        lastBatteryV = Number(battRaw);
      }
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
      const applyNumber = (key, raw, min, max, scale)=>{
        if(raw == null || !isFinite(Number(raw))) return;
        apply(key, Math.max(min, Math.min(max, Math.round(Number(raw) / (scale || 1)))));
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
        applyNumber("ignDurationMs", data.ign_ms ?? data.ignition_ms ?? data.ignDurationMs, 100, 3000);
      }
      if(activeEl !== el.countdownSecInput){
        applyNumber("countdownSec", data.cd_ms ?? data.countdown_ms ?? data.countdownDurationMs, 3, 60, 1000);
      }
      const pyroChannel = data.daq_seq_pyro ?? data.daq_pyro ?? data.pyro_ch ?? null;
      if(pyroChannel != null && activeEl !== el.daqSequencePyroSelect){
        apply("daqSequencePyroChannel", normalizePyroChannel(pyroChannel, uiSettings.daqSequencePyroChannel || 1));
      }
      applyNumber("missionStage1SeparationBackupMs", data.mission_s1_sep_backup_ms, 500, 15000);
      applyNumber("missionStage1EjectionDelayMs", data.mission_s1_eject_delay_ms, 100, 10000);
      applyNumber("missionStage2EjectionDelayMs", data.mission_s2_eject_delay_ms, 8000, 30000);
      applyNumber("missionLaunchGraceMs", data.mission_launch_grace_ms, 1000, 30000);
      applyNumber("missionLinkLossMs", data.mission_link_loss_ms, 200, 5000);
      applyNumber("missionStage1SeparationAngleDeg", data.mission_s1_sep_angle_deg, 0, 180);
      applyNumber("missionStage1EjectionAngleDeg", data.mission_s1_eject_angle_deg, 0, 180);
      applyNumber("missionStage2EjectionAngleDeg", data.mission_s2_eject_angle_deg, 0, 180);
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
      lastChipTempC = null;
      lastPerfLoadPct = null;
      lastPerfCpuUs = null;
      lastPerfLoopUs = null;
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
      logDataRevision = 0;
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
      if(
        pressureWindowReached &&
        ignitionAnalysis.windowCloseMs!=null &&
        ignitionAnalysis.windowEndMs!=null &&
        timeMs > ignitionAnalysis.windowEndMs
      ){
        ignitionAnalysis=createIgnitionAnalysis(sequenceStateCode===2 ? timeMs : null);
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
            showToast(t("ignitionThresholdToast", {thr:IGN_THRUST_THRESHOLD.toFixed(1), delay:ignitionAnalysis.delaySec.toFixed(3), safety:safetyLineSuffix()}),"ignite");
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
            showToast(t("ignitionEndToast"),"info");
          }
        }else{
          if(!isFastReplaySeek){
            addLogLine(t("ignitionNoThrustLog"),"IGN");
            showToast(t("ignitionNoThrustToast", {safety:safetyLineSuffix()}),"warn");
          }
        }
      }
      prevStForIgn=sequenceStateCode;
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
        countdownTotalMs:Math.max(
          3000,
          Math.min(
            60000,
            Number(data.virtual_countdown_total_ms) ||
              Number((uiSettings && uiSettings.countdownSec) || 10) * 1000
          )
        ),
        altitudeM:quickAltitudeM,
        altitudeRateMps:quickAltitudeRateMps,
        speedMps:quickSpeedMps,
        gforceG:quickTotalAccelG,
        swOn,
        icOn,
        ignitionDelayMs:data.ignition_delay_ms,
        ignitionDelayValid:data.ignition_delay_valid,
        deploymentState:data.deployment_state,
        deploymentFlags:data.deployment_flags,
        flightPhaseCode:data.flight_phase_code,
        missionAlarmEvents:data.mission_alarm_events,
        missionAlarmTitle:data.mission_alarm_title,
        missionAlarmMessage:data.mission_alarm_message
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
        pyroChannel:normalizePyroChannel(
          uiSettings && uiSettings.daqSequencePyroChannel,
          1
        ),
        storagePercent:isFinite(storagePercent) ? storagePercent : null
      });
    }

    function onIncomingSample(data, srcTag, opts){
      const src = String(srcTag || "").toUpperCase();
      const isReplaySample = (src === "REPLAY");
      const sampleOptions = opts || {};
      const isFastReplaySeek = isReplaySample && !!sampleOptions.fastSeek;
      const forceReplayUi = isReplaySample && !!sampleOptions.forceUi;
      if(isReplayDataSourceActive){
        if(!isReplaySample) return;
      }else if(isReplaySample){
        return;
      }
      recordWelcomeBoardLink(data,src);
      if(!isFastReplaySeek) telemetryUiSampleCounter++;
      const shouldRefreshUi = !isFastReplaySeek && (
        sampleOptions.forceUi ||
        telemetryUiSampleCounter === 1 ||
        (simEnabled
          ? (telemetryUiSampleCounter % 2 === 0)
          : (telemetryUiSampleCounter % UI_SAMPLE_SKIP === 0))
      );
      if(!isFastReplaySeek){
        handleMissionAlarmTelemetry(data, src, isReplaySample, resolveTelemetryStageId(data));
        ingestStageTelemetryBundle(data, src, isReplaySample, shouldRefreshUi);
        if(!isReplaySample && data && Array.isArray(data.stage_telemetry)){
          data.stage_telemetry.forEach((stageSample)=>maybeShowBrownoutWarning(stageSample));
        }
      }
      if(!isFastReplaySeek && typeof window !== "undefined"){
        window.__flashLastSample = data;
        window.__flashLastSampleSrc = src;
        window.__flashLastSampleAt = Date.now();
      }
      if(!isFastReplaySeek){
        handleFlashLinkRoleHardwareUnlock(data, isReplaySample);
      }
      const flashLinkWaitingForRemote = !isReplaySample && !!data && syncIncomingLinkMode(data);
      const nowOk = Date.now();
      if(src === "SER") lastSerialSampleAt = nowOk;
      countReceivedSample(nowOk);
      const linkEstablished = markBoardLinkUp(nowOk);
      finishRebootConfirmOnSample(data, isReplaySample, nowOk);

      if(linkEstablished && !isFastReplaySeek){
        updateConnectionUI(true);
        addLogLine(t("linkEstablished", {src:srcTag}), "NET");
        // A simulation announces itself; it must not claim that a board is connected.
        if(!simEnabled) showToast(t("linkEstablishedToast", {src:srcTag}), "success", {duration:2600});
      }
      if(!isReplaySample){
        maybeShowBrownoutWarning(data);
      }
      if(flashLinkWaitingForRemote){
        showFlashLinkWaitingForRemote(data, nowOk, shouldRefreshUi);
        return;
      }
      clearFlashLinkGroundWaitingUi();
      const dataOrigin = normalizeDataOrigin(data);
      data.data_origin = dataOrigin;
      currentDataOrigin = dataOrigin;
      if(!isReplaySample) applyFlightDataLoggingTelemetry(data);
      applyTelemetryStorageFields(data, dataOrigin, isReplaySample, shouldRefreshUi);
      // HTTP fallback로만 살아난 상황에서는 WS를 다시 붙여준다.
      if(src === "WIFI" && !wsConnected && !wsRetryTimer){
        const socketState = wsSocket ? wsSocket.readyState : WebSocket.CLOSED;
        if(socketState !== WebSocket.CONNECTING && socketState !== WebSocket.OPEN){
          scheduleWsReconnect("http alive");
        }
      }

      sampleCounter++;

      const nowDate=new Date();
      const hostTimeMs=nowDate.getTime();
      const timeIso=nowDate.toISOString();
      const rawReplayTsMs = Number(data && data._replayTsMs);
      const rawUptimeMs = Number(data && (data.ut != null ? data.ut : data.uptime_ms));
      const replayTimelineMs = isFinite(rawReplayTsMs) ? rawReplayTsMs : NaN;
      const uptimeTimelineMs = isFinite(rawUptimeMs) ? rawUptimeMs : NaN;
      const timelineMs = isReplaySample
        ? (isFinite(replayTimelineMs) ? replayTimelineMs : hostTimeMs)
        : (isFinite(uptimeTimelineMs) ? uptimeTimelineMs : hostTimeMs);
      const timeMs = timelineMs;
      if(firstSampleMs === null || !isFinite(firstSampleMs)) firstSampleMs = timelineMs;
      const elapsedMs = Math.max(0, timelineMs - firstSampleMs);
      updateSampleRateWindow(timelineMs);

      const {thrustVal, hxHz, hxHzDisplay, thrustMissing} = updateLoadcellFromTelemetry(data, {
        hostTimeMs, elapsedMs, isReplaySample, isFastReplaySeek, shouldRefreshUi
      });
      const p   = parsePressureMpa(data);
      const ax  = Number(data.ax != null ? data.ax : (data.accel_x ?? data.ax_g ?? 0));
      const ay  = Number(data.ay != null ? data.ay : (data.accel_y ?? data.ay_g ?? 0));
      const az  = Number(data.az != null ? data.az : (data.accel_z ?? data.az_g ?? 0));
      const gx  = Number(data.gx != null ? data.gx : (data.gyro_x ?? data.gx_dps ?? 0));
      const gy  = Number(data.gy != null ? data.gy : (data.gyro_y ?? data.gy_dps ?? 0));
      const gz  = Number(data.gz != null ? data.gz : (data.gyro_z ?? data.gz_dps ?? 0));
      const gr  = Number(data.gr != null ? data.gr : (data.gyro_roll_deg ?? data.roll_deg ?? NaN));
      const gp  = Number(data.gp != null ? data.gp : (data.gyro_pitch_deg ?? data.pitch_deg ?? NaN));
      const gyw = Number(data.gyw != null ? data.gyw : (data.gyro_yaw_deg ?? data.yaw_deg ?? NaN));
      const ga  = Number(data.ga != null ? data.ga : (data.gyro_att_ok ?? 0));
      // Firmware `lt` is sampler loop period in milliseconds.
      const lt  = Number(data.lt != null ? data.lt : (data.loop ?? data.loopTime ?? 0));
      const ltUs = (isFinite(lt) && lt > 0) ? (lt * 1000) : NaN;
      const ctUs = Number(data.ct != null ? data.ct : (data.cpu_us ?? data.cpu ?? 0));
      const perfLoadPct = (isFinite(ctUs) && ctUs > 0 && isFinite(ltUs) && ltUs > 0)
        ? Math.max(0, Math.min(100, (ctUs / ltUs) * 100))
        : NaN;
      updatePerfLoad(perfLoadPct, ctUs, ltUs, hostTimeMs);

      const swRaw  = (data.s  != null ? data.s  : (data.sw  != null ? data.sw  : null));
      const icRaw  = (data.ic != null ? data.ic : (data.ign != null ? data.ign : null));
      const rlyRaw = (data.r  != null ? data.r  : (data.rly != null ? data.rly : null));
      const sw = Number(swRaw);
      const ic = Number(icRaw);
      const rly = Number(rlyRaw);
      const smRaw = (data.sm != null ? data.sm : (data.safe != null ? data.safe : null));
      const sm = reconcileBoardControlTelemetry(
        "safety",
        (smRaw != null) ? Number(smRaw) : null,
        !flashLinkWaitingForRemote
      );
      const alRaw = (data.al != null ? data.al : (data.arm_lock != null ? data.arm_lock : null));
      const al = reconcileBoardControlTelemetry(
        "armLock",
        (alRaw != null) ? Number(alRaw) : null,
        !flashLinkWaitingForRemote
      );
      const spRaw = (data.sp != null ? data.sp : (data.arm_physical != null ? data.arm_physical : null));
      const sp = (spRaw != null) ? Number(spRaw) : null;
      const swKnown = Number.isFinite(sw);
      const icKnown = Number.isFinite(ic);
      const rlyKnown = Number.isFinite(rly);
      const prevSwOn = !!(latestTelemetry && latestTelemetry.sw === 1);
      const prevIcOn = (latestTelemetry && latestTelemetry.ic != null) ? (latestTelemetry.ic === 1) : true;
      const prevRelayMask = (latestTelemetry && Number.isFinite(Number(latestTelemetry.rly)))
        ? Math.max(0, Math.trunc(Number(latestTelemetry.rly)))
        : 0;
      const armLockOn = (al != null && Number.isFinite(al))
        ? (al !== 0)
        : !!(latestTelemetry && latestTelemetry.al === 1);
      const physicalArmKnown = Number.isFinite(sp) || (!armLockOn && swKnown);
      const physicalArmOn = Number.isFinite(sp) ? (sp !== 0) : (physicalArmKnown && sw !== 0);
      const swOn = armLockOn || (swKnown ? (sw !== 0) : prevSwOn);
      const icOn = icKnown ? (ic !== 0) : prevIcOn;
      const relayMask = rlyKnown ? Math.max(0, Math.trunc(rly)) : prevRelayMask;
      const sequenceStateCode  = Number(data.st != null ? data.st : (data.state ?? 0));
      const sequenceTimeMs  = (data.td != null ? Number(data.td) : null);
      const uw  = Number(data.uw ?? 0);
      const ab  = Number(data.ab != null ? data.ab : 0);
      const ar  = (data.ar != null ? Number(data.ar) : null);
      const gs  = Number(data.gs != null ? data.gs : data.igs ?? 0);
      const ipRaw = (data.ip != null)
        ? data.ip
        : ((data.inspection != null) ? data.inspection : (data.insp != null ? data.insp : null));
      const ip = (ipRaw != null) ? Number(ipRaw) : null;
      const srRaw = (data.sr != null) ? data.sr : (data.storage_ready != null ? data.storage_ready : null);
      const sr = (srRaw != null) ? Number(srRaw) : null;
      const mode = Number(data.m != null ? data.m : data.mode ?? -1);
      const wsQueueDropCount = Number(data.wq != null ? data.wq : (data.ws_queue_drop ?? 0));

      if(sr != null && Number.isFinite(sr)){
        spiFlashReadyState = (sr !== 0);
      }
      if(!isFastReplaySeek && ip != null && Number.isFinite(ip)){
        applyInspectionAuthorityFromTelemetry(ip);
      }

      if(!isReplaySample && isFinite(wsQueueDropCount)){
        handleWsBackpressureSignal(wsQueueDropCount);
      }

      // ✅ LOCKOUT 필드 매칭(펌웨어: rf/rm 우선)
      const lko = Number(data.lko ?? data.lockout ?? data.rf ?? 0);
      const rm  = Number(data.rm  ?? data.rmask   ?? data.rm ?? 0);
      updateBatteryAndChipTemp(data);

      if(uiSettings && !isReplaySample && !simEnabled) applyBoardSettingsTelemetry(data);
      if(!isReplaySample) updateFlashLinkStatusUi(data, shouldRefreshUi);

      if(!isFastReplaySeek && isFirmwareSequenceRunningState(sequenceStateCode) &&
         confirmOverlayEl &&
         !confirmOverlayEl.classList.contains("hidden")){
        closeSequenceStartOverlay(false);
      }
      if(shouldRefreshUi){
        syncSequenceInteractionState(sequenceStateCode);
      }
      const allowClientTplusFallback = isReplaySample || simEnabled;
      updateSequenceStateFromTelemetry({sequenceStateCode, sequenceTimeMs, uw, ab, ar, allowClientTplusFallback});
      updateParachuteDeployState(sequenceStateCode, relayMask, !!ab, timeMs);
      updateGyroRecoverySignals(data);
      latestTelemetry = {
        sw: swOn ? 1 : 0,
        swPhysical: physicalArmKnown ? (physicalArmOn ? 1 : 0) : null,
        ic: icOn ? 1 : 0,
        rly: relayMask,
        st:sequenceStateCode,
        mode,
        gs,
        uw: uw?1:0,
        td: (sequenceTimeMs != null && isFinite(sequenceTimeMs)) ? Number(sequenceTimeMs) : null,
        sm: (sm != null) ? (sm ? 1 : 0) : (safetyModeEnabled ? 1 : 0),
        al: (al != null) ? (al ? 1 : 0) : null,
        lc_raw: lastLoadcellRaw,
        lc_raw_ok: lastLoadcellRawValid ? 1 : 0,
        lc_ready: lastLoadcellReadyFlag,
        lc_sat: lastLoadcellSaturated ? 1 : 0,
        lc_offset_ok: lastLoadcellOffsetValid,
        deployment_state:(data.deployment_state != null && isFinite(Number(data.deployment_state)))
          ? Number(data.deployment_state)
          : 0,
        deployment_flags:(data.deployment_flags != null && isFinite(Number(data.deployment_flags)))
          ? Number(data.deployment_flags)
          : 0,
        flight_phase_code:(data.flight_phase_code != null && isFinite(Number(data.flight_phase_code)))
          ? Number(data.flight_phase_code)
          : 0,
        gps_fix: (data.gps_fix != null) ? (Number(data.gps_fix) ? 1 : 0) : null,
        gps_seen: (data.gps_seen != null) ? (Number(data.gps_seen) ? 1 : 0) : null,
        gps_age_ms: (data.gps_age_ms != null && isFinite(Number(data.gps_age_ms))) ? Number(data.gps_age_ms) : null
      };
      if(isFirmwareUpdateOpen() && !firmwareUpdateUiBusy){
        updateFirmwareUpdateUi();
      }
      if(!isFastReplaySeek){
        updateGpsFixAlarm(data, isReplaySample);
      }
      const telemetryGeo = extractTelemetryGeo(data, {koreaOnly:false}) ||
        ((simEnabled && !isReplayDataSourceActive && simState && simState.lastGeo) ? simState.lastGeo : null);
      if(telemetryGeo && isFinite(Number(telemetryGeo.lat)) && isFinite(Number(telemetryGeo.lon))){
        const geoLat = Number(telemetryGeo.lat);
        const geoLon = Number(telemetryGeo.lon);
        const geoAlt = Number(telemetryGeo.alt);
        latestTelemetryGeo = {
          lat: geoLat,
          lon: geoLon,
          alt: isFinite(geoAlt) ? geoAlt : NaN,
          fix: (data.gps_fix != null) ? (Number(data.gps_fix) ? 1 : 0) : 1,
          seen: (data.gps_seen != null) ? (Number(data.gps_seen) ? 1 : 0) : 1,
          ts: Date.now()
        };
        if(latestTelemetry){
          latestTelemetry.gps_lat = geoLat;
          latestTelemetry.gps_lon = geoLon;
          latestTelemetry.gps_alt = isFinite(geoAlt) ? geoAlt : null;
        }
        if(shouldRefreshUi){
          updateIntelligentCalibrationMap();
        }
      }
      if(!isFastReplaySeek){
        updateStatusMapFromTelemetry(data);
      }
      if(stageTelemetryModeActive){
        applyActiveStageGyroAttitude(timeMs);
      }else if(!(ga !== 0 && applyFirmwareGyroAttitudeEstimate(
        gr,
        gp,
        gyw,
        timeMs,
        gx,
        gy,
        gz,
        data.attitude_q ?? data.attitudeQuat ?? null))){
        updateGyroAttitudeEstimate(ax, ay, az, gx, gy, gz, timeMs);
      }
      const motionTelemetryData = stageTelemetryModeActive
        ? (getActiveGyroTelemetryData(data) || data)
        : data;
      const motionAx = Number(motionTelemetryData && motionTelemetryData.ax);
      const motionAy = Number(motionTelemetryData && motionTelemetryData.ay);
      const motionAz = Number(motionTelemetryData && motionTelemetryData.az);
      const quickFlight = getQuickFlightMetrics(motionTelemetryData, timeMs);
      const quickAltitudeM = isFinite(quickFlight.altitudeM)
        ? ((Math.abs(quickFlight.altitudeM) < 0.05) ? 0 : quickFlight.altitudeM)
        : NaN;
      const quickSpeedMps = isFinite(quickFlight.speedMps) ? Math.max(0, quickFlight.speedMps) : NaN;
      if(isFinite(quickSpeedMps)){
        // Replay-derived speed is display state, not a field that existed in
        // the source recording. Do not mutate legacy replay samples into
        // looking like they contain a trustworthy recorded scalar speed.
        if(!isReplaySample) data.actual_speed_mps = quickSpeedMps;
        if(motionTelemetryData && motionTelemetryData !== data){
          const activeStageState = stageTelemetryStore[cameraHudActiveStageId];
          if(activeStageState) activeStageState.speedMps = quickSpeedMps;
        }
      }
      if(!isFastReplaySeek){
        recordIncomingSampleToApp(data, src, isReplaySample);
      }
      const ascentAccelG = calcAscentAccelG(motionAx, motionAy, motionAz);
      const quickTotalAccelG = calcTotalAccelG(motionAx, motionAy, motionAz);
      const firmwareFlightPhaseInfo = readFirmwareFlightPhase(motionTelemetryData);
      const flightPhaseInfo = isFlightModeUi()
        ? (firmwareFlightPhaseInfo ||
          updateDerivedFlightPhase(quickAltitudeM, quickSpeedMps, quickTotalAccelG, timeMs))
        : null;
      const telemetryAltitudeRateMps = readTelemetryVerticalSpeedMps(motionTelemetryData);
      let quickAltitudeRateMps = isFinite(telemetryAltitudeRateMps)
        ? telemetryAltitudeRateMps
        : Number(flightPhaseInfo && flightPhaseInfo.verticalSpeedMps);
      if(!isFinite(quickAltitudeRateMps)) quickAltitudeRateMps = 0;
      if(Math.abs(quickAltitudeRateMps) < 0.05) quickAltitudeRateMps = 0;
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

      if(sequenceStateCode===0){
        igniterAbortSent = false;
        if(!ab) lastAbortReason = null;
      }else if(sequenceStateCode===1 && isIgniterCheckEnabled() && icKnown && !icOn && !igniterAbortSent){
        igniterAbortSent = true;
        lastAbortReason = "igniter";
        sendCommand({http:"/abort", ser:"ABORT"}, true);
        addLogLine(t("igniterLostAbortLog"), "ABORT");
        showToast(t("igniterLostAbortToast", {safety:safetyLineSuffix()}), "error");
      }

      appendTelemetryChartHistory({
        timeMs, thrustVal, p, ax, ay,
        az, gx, gy, gz, quickAltitudeM,
        quickSpeedMps, ascentAccelG, quickTotalAccelG, quickAltitudeRateMps
      });

      appendTelemetryHistorySample({
        timeMs, timeIso, t:thrustVal, p, lt, elapsed:elapsedMs, hz:hxHz, ct:ctUs,
        sw:swOn?1:0, ic:icOn?1:0, r:relayMask, st:sequenceStateCode, td:sequenceTimeMs
      });

      appendTelemetryExportRow({
        time:timeIso,origin:dataOrigin,t:thrustVal,p,alt_m:quickAltitudeM,speed_mps:quickSpeedMps,
        vertical_speed_mps:quickAltitudeRateMps,
        flight_phase: flightPhaseInfo ? flightPhaseInfo.phase : null,
        flight_phase_code:(data.flight_phase_code != null && isFinite(Number(data.flight_phase_code)))
          ? Number(data.flight_phase_code)
          : null,
        gps_lat:(telemetryGeo && isFinite(Number(telemetryGeo.lat))) ? Number(telemetryGeo.lat) : null,
        gps_lon:(telemetryGeo && isFinite(Number(telemetryGeo.lon))) ? Number(telemetryGeo.lon) : null,
        gps_alt:(telemetryGeo && isFinite(Number(telemetryGeo.alt))) ? Number(telemetryGeo.alt) : null,
        gps_age_ms:(data.gps_age_ms != null && isFinite(Number(data.gps_age_ms))) ? Number(data.gps_age_ms) : null,
        gps_fix:(data.gps_fix != null) ? (Number(data.gps_fix) ? 1 : 0) : null,
        gps_seen:(data.gps_seen != null) ? (Number(data.gps_seen) ? 1 : 0) : null,
        gps_time_valid:(data.gps_time_valid != null) ? (Number(data.gps_time_valid) ? 1 : 0) : null,
        gps_utc_ms:(data.gps_utc_ms != null && isFinite(Number(data.gps_utc_ms))) ? Number(data.gps_utc_ms) : null,
        ax,ay,az,gx,gy,gz,lt,elapsed:elapsedMs,hz:hxHz,ct:ctUs,
        s:swOn?1:0,sp:physicalArmKnown?(physicalArmOn?1:0):null,al:armLockOn?1:0,
        ic:icOn?1:0,r:relayMask,gs,st:sequenceStateCode,td:sequenceTimeMs,
        deployment_state:(data.deployment_state != null && isFinite(Number(data.deployment_state)))
          ? Number(data.deployment_state)
          : null,
        deployment_flags:(data.deployment_flags != null && isFinite(Number(data.deployment_flags)))
          ? Number(data.deployment_flags)
          : null,
        mission_alarm_events:Array.isArray(data.mission_alarm_events)
          ? data.mission_alarm_events.map((event)=>Object.assign({}, event))
          : []
      }, shouldRefreshUi);

      // ✅ LOCKOUT 반영(보드가 내보내면)
      if(lko === 1) applyLockoutTelemetry(rm, isFastReplaySeek);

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
        renderTelemetryMetrics({
          thrustVal, hxHzDisplay, thrustMissing, p, rly,
          armLockOn, physicalArmKnown, physicalArmOn, relayMask, quickAltitudeM,
          quickSpeedMps, gyroPreviewAltitudeM
        });
        renderTelemetrySequenceAndCharts({
          data, forceReplayUi, nowOk, sm, al,
          armLockOn, physicalArmKnown, physicalArmOn, swOn, icOn,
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

      const maxKeep=MAX_POINTS*4;
      if(thrustBaseHistory.length > maxKeep + HISTORY_TRIM_CHUNK){
        const remove = thrustBaseHistory.length - maxKeep;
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
        if(uiSettings){
          uiSettings.safetyMode = safetyModeEnabled;
          saveSettings();
        }
      }

    }

    function renderTelemetryMetrics({
      thrustVal, hxHzDisplay, thrustMissing, p, rly,
      armLockOn, physicalArmKnown, physicalArmOn, relayMask, quickAltitudeM,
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
      if(el.quickNull2Value){
      updateNumValue(el.quickNull2Value, "null");
        setQuickItemStatus(el.quickNull2Value, null);
      }
      if(el.quickNull3Value){
      updateNumValue(el.quickNull3Value, "null");
        setQuickItemStatus(el.quickNull3Value, null);
      }

      if(el.quickSw){
        const swLabel = physicalArmKnown ? (physicalArmOn ? "ON" : "OFF") : "--";
        updateNumValue(el.quickSw, swLabel);
        let lockLabel = el.quickSw.querySelector(".quick-arm-lock");
        if(!lockLabel){
          lockLabel = document.createElement("span");
          lockLabel.className = "quick-arm-lock";
          lockLabel.textContent = "(LOCK ON)";
          el.quickSw.appendChild(lockLabel);
        }
        lockLabel.hidden = !armLockOn;
        setQuickItemStatus(el.quickSw, physicalArmKnown ? (physicalArmOn ? "ok" : "warn") : null);
      }

      if(el.quickRelay1 || el.quickRelay2 || el.quickMetricPyro){
        const rlyMask = (rly == null || !Number.isFinite(rly)) ? null : relayMask;
        const r2On = (rlyMask == null) ? null : ((rlyMask & 2) !== 0);
        const lockMask = lockoutLatched ? (lockoutRelayMask || 0) : 0;
        const lockAll = lockoutLatched && lockMask === 0;
        const r2Lock = lockoutLatched && (lockAll || ((lockMask & 2) !== 0));

        if(el.quickRelay1){
          let pyroLabel = "--";
          let pyroStatus = null;
          if(rlyMask != null){
            const active = [];
            for(let ch=1; ch<=4; ch++){
              if((rlyMask & (1 << (ch - 1))) !== 0){
                active.push("CH" + ch);
              }
            }
            pyroLabel = active.length ? active.join(",") : "ALL OFF";
            pyroStatus = active.length ? "ok" : "warn";
          }
          if(lockoutLatched){
            pyroLabel = "ERROR";
            pyroStatus = "bad";
          }
        updateNumValue(el.quickRelay1, pyroLabel);
          setQuickItemStatus(el.quickRelay1, pyroStatus);
        }
        if(el.quickMetricPyro){
          let pyroLabel = "--";
          if(rlyMask != null){
            const active = [];
            for(let ch=1; ch<=4; ch++){
              if((rlyMask & (1 << (ch - 1))) !== 0) active.push("CH" + ch);
            }
            pyroLabel = active.length ? active.join(",") : "ALL OFF";
          }
          if(lockoutLatched) pyroLabel = "ERROR";
          updateNumValue(el.quickMetricPyro, pyroLabel);
        }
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

    function renderTelemetrySequenceAndCharts({
      data, forceReplayUi, nowOk, sm, al,
      armLockOn, physicalArmKnown, physicalArmOn, swOn, icOn,
      sequenceStateCode, sequenceTimeMs, ab, gs, allowClientTplusFallback,
      quickAltitudeM, quickSpeedMps, quickTotalAccelG, flightPhaseInfo, quickAltitudeRateMps
    }){
      const parachuteStatusActive = isParachuteDeployStatusActive(sequenceStateCode, !!ab);
      let cameraStateLabel = "";
      let cameraStateStatus = null;
      if(el.quickState){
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
          stateLabel = sequenceStateCode===1 ? "COUNTDOWN" : simState.flightPhase.replace(/_/g," ");
          stateStatus = sequenceStateCode===1 ? "warn" : "ok";
        }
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

        cameraStateLabel = String(stateLabel || "--").replace(/\s+/g, " ").trim() || "--";
        cameraStateStatus = stateStatus;
        lastOverlayStateText = cameraStateLabel;
        lastOverlayStateStatus = cameraStateStatus;
      }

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
      if(el.mobilePreviewArm){
        const physicalArmLabel = physicalArmKnown ? (physicalArmOn ? "ON" : "OFF") : "--";
        el.mobilePreviewArm.textContent = physicalArmLabel + (armLockOn ? " (LOCK ON)" : "");
      }

      let tplusActive = false;
      if(el.countdown){
        let prefix = "T- ";
        let cdText="--:--:??";
        const pad2 = (n)=>String(n).padStart(2,"0");
        const formatCountdown = (ms)=>{
          const value = Math.max(0, Math.round(Number(ms) || 0));
          const minPart = Math.floor(value / 60000);
          const secPart = Math.floor((value % 60000) / 1000);
          const centiPart = Math.floor((value % 1000) / 10);
          return pad2(minPart) + ":" + pad2(secPart) + ":" + pad2(centiPart);
        };
        let useTd = (sequenceTimeMs != null && isFinite(sequenceTimeMs) && !(sequenceStateCode === 0 && Number(sequenceTimeMs) === 0));
        if(useTd && allowClientTplusFallback && sequenceTimeMs < 0 && localTplusActive && localTplusStartMs != null){
          useTd = false;
        }

        if(useTd){
          if(sequenceStateCode === 1 || sequenceTimeMs < 0){
            const msRemain = Math.max(0, Math.round(Math.abs(sequenceTimeMs)));

            cdText = formatCountdown(msRemain);
            syncCountdownAudio(msRemain,{counting:sequenceStateCode===1,launched:false,
              enabled:!isReplayScreenActive || !!replayState.playing});
          }else if(sequenceStateCode === 2 || sequenceStateCode === 3 || sequenceTimeMs >= 0){
            prefix = "T+ ";
            const elapsedMs = Math.max(0, Math.round(Math.abs(sequenceTimeMs)));
            tplusActive = true;

            cdText = formatCountdown(elapsedMs);
            syncCountdownAudio(0,{counting:false,launched:true,enabled:!isReplayScreenActive || !!replayState.playing});
          }
        }else if(localTplusActive && localTplusStartMs!=null){
          prefix = "T+ ";
          const elapsedMs = Math.max(0, Date.now() - localTplusStartMs);
          tplusActive = true;

          cdText = formatCountdown(elapsedMs);
          syncCountdownAudio(0,{counting:false,launched:true,enabled:!isReplayScreenActive || !!replayState.playing});
        }else{
          stopCountdownAudio();

        }
        const cdLabel = prefix + cdText;
        el.countdown.textContent = cdLabel;
        if(el.countdownMobile) el.countdownMobile.textContent = cdLabel;

        syncMobileSequenceTime();
      }
      updateAbortButtonLabel(isFirmwareTplusState(sequenceStateCode) || (tplusActive && sequenceStateCode !== 2));
      const statusCode=setStatusFromState(sequenceStateCode,icOn,!!ab,lockoutLatched, sequenceActive, parachuteStatusActive);
      syncCountdownInlineStatus();

      setButtonsFromState(sequenceStateCode, lockoutLatched, sequenceActive);
      const cameraHudFallbackValues = {
        stateText: cameraStateLabel,
        stateStatus: cameraStateStatus,
        st:sequenceStateCode,
        td:sequenceTimeMs,
        countdownTotalMs: Math.max(
          3000,
          Math.min(
            60000,
            Number(data.virtual_countdown_total_ms) ||
              Number((uiSettings && uiSettings.countdownSec) || 10) * 1000
          )
        ),
        altitudeM: quickAltitudeM,
        altitudeRateMps: quickAltitudeRateMps,
        speedMps: quickSpeedMps,
        gforceG: quickTotalAccelG,
        swOn,
        icOn,
        ignitionDelayMs:data.ignition_delay_ms,
        ignitionDelayValid:data.ignition_delay_valid,
        deploymentState:data.deployment_state,
        deploymentFlags:data.deployment_flags,
        flightPhaseCode:data.flight_phase_code,
        missionAlarmEvents:data.mission_alarm_events,
        missionAlarmTitle:data.mission_alarm_title,
        missionAlarmMessage:data.mission_alarm_message
      };
      const cameraHudValues = buildCameraHudStageValues(cameraHudFallbackValues);
      syncCameraHud(cameraHudValues);
      syncHeaderStatus();
      if(statusCode!==lastStatusCode){
        if(statusCode===1){
          addLogLine(t("countdownStartLog"),"COUNT");
          if(Date.now() >= suppressCountdownToastUntil){
            showToast(t("countdownStartToast", {safety:safetyLineSuffix()}),"warn");
          }
        }else if(statusCode===2){
          addLogLine(t("ignitionFiringLog"),"IGNITE");
          if(Date.now() >= suppressIgnitionToastUntil){
            showToast(t("ignitionFiringToast", {safety:safetyLineSuffix()}),"ignite");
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
          const chuteCh = parachuteDeployChannel || normalizePyroChannel(uiSettings && uiSettings.daqSequencePyroChannel, 1);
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
        lastStatusCode=statusCode;
      }
      if(virtualMissionActive){
        renderVirtualMissionUi(nowOk);
      }

      if(autoScrollChart){
        const len=thrustBaseHistory.length;
        const lastTime = (len > 0) ? chartTimeHistory[len - 1] : 0;
        let windowMs = chartView.windowMs || CHART_WINDOW_MS_DEFAULT;
        if(windowMs < CHART_WINDOW_MS_MIN) windowMs = CHART_WINDOW_MS_MIN;
        if(windowMs > CHART_WINDOW_MS_MAX) windowMs = CHART_WINDOW_MS_MAX;
        chartView.windowMs = windowMs;
        chartView.allowSmallWindow = false;
        chartView.startMs = lastTime - windowMs;
      }

      if(stageTelemetryModeActive){
        syncDashboardSelectedStageTelemetry();
      }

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
