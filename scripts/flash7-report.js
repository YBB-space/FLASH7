/* FLASH7 export state and close-guard runtime. */
    let reportExportedOnce = false;

    let pendingExportLeaveAction = null;
    const FLIGHT_TRANSITION_REASON_NAMES = Object.freeze([
      "NONE",
      "LAUNCH_ACCEL",
      "LAUNCH_BARO",
      "BURNOUT_ACCEL_FILTERED",
      "APOGEE_FAST_BARO",
      "LANDING_STABLE"
    ]);

    function updateExportButtonState(){
      const replayExportable = !!(replayState && Array.isArray(replayState.samples) && replayState.samples.length > 0);
      const ok = hasMissionSelected() || replayExportable;
      [el.exportXlsxBtn, el.exportDocxBtn].forEach((button)=>{
        if(!button) return;
        button.disabled = !ok;
        button.classList.toggle("disabled", !ok);
      });
      updateExportGuardUi();
    }
    function flightPhaseCodeFromExportRow(row){
      if(!row || typeof row !== "object") return -1;
      const rawCode = Number(row.flight_phase_code ?? NaN); // a missing code is not phase 0
      if(Number.isInteger(rawCode) && rawCode >= 0 && rawCode < FLIGHT_PHASE_CODE_NAMES.length){
        return rawCode;
      }
      const name = String(row.flight_phase || "").trim().toUpperCase();
      return FLIGHT_PHASE_CODE_NAMES.indexOf(name);
    }
    function flightPhaseTextFromExportRow(row, language){
      const phaseCode = flightPhaseCodeFromExportRow(row);
      const phaseName = phaseCode >= 0
        ? FLIGHT_PHASE_CODE_NAMES[phaseCode]
        : String((row && row.flight_phase) || "").trim().toUpperCase();
      if(!phaseName) return "";
      if(String(language || currentLang || "ko").toLowerCase() !== "ko") return phaseName;
      const labels = {
        PRE_FLIGHT:"발사 전",
        POWERED_FLIGHT:"추력 비행",
        COASTING:"코스팅",
        DESCENT:"하강",
        LANDED:"착지"
      };
      return labels[phaseName] || phaseName;
    }
    function selectFlightRecordWindow(rows){
      const input = Array.isArray(rows) ? rows.filter(row=>row && typeof row === "object") : [];
      if(!input.length){
        return {
          rows:[], startIndex:-1, endIndex:-1, startReason:"none", landed:false,
          launchElapsedMs:null, launchTimeMs:null
        };
      }
      const finiteBinary = (value)=>{
        if(value == null || value === "") return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? (parsed !== 0 ? 1 : 0) : null;
      };
      const findFallingEdge = (key, rejectLocked)=>{
        let previous = null;
        for(let index=0; index<input.length; index++){
          const current = finiteBinary(input[index][key]);
          if(current == null) continue;
          const locked = rejectLocked && finiteBinary(input[index].al) === 1;
          if(previous === 1 && current === 0 && !locked) return index;
          previous = current;
        }
        return -1;
      };

      const physicalArmOffIndex = findFallingEdge("sp", false);
      const effectiveArmOffIndex = findFallingEdge("s", true);
      let missionTplusIndex = -1;
      let missionLaunchElapsedMs = NaN;
      let missionLaunchTimeMs = NaN;
      for(let index=0; index<input.length; index++){
        const sequenceState = Number(input[index].st);
        const tdMs = Number(input[index].td);
        if(sequenceState !== 3 || !Number.isFinite(tdMs) || tdMs < 0) continue;
        const elapsedMs = Number(input[index].elapsed);
        const timeMs = Date.parse(input[index].time);
        missionTplusIndex = index;
        if(Number.isFinite(elapsedMs)) missionLaunchElapsedMs = elapsedMs - tdMs;
        if(Number.isFinite(timeMs)) missionLaunchTimeMs = timeMs - tdMs;
        break;
      }
      let phaseStartIndex = -1;
      for(let index=0; index<input.length; index++){
        const phaseCode = flightPhaseCodeFromExportRow(input[index]);
        const sequenceState = Number(input[index].st);
        if((phaseCode >= 1 && phaseCode <= 4) || sequenceState === 3){
          phaseStartIndex = index;
          break;
        }
      }

      let startIndex = -1;
      let startReason = "not_detected";
      if(missionTplusIndex >= 0){
        startIndex = missionTplusIndex;
        startReason = "mission_tplus";
        if(Number.isFinite(missionLaunchElapsedMs)){
          for(let index=0; index<input.length; index++){
            const elapsedMs = Number(input[index].elapsed);
            if(Number.isFinite(elapsedMs) && elapsedMs >= missionLaunchElapsedMs){
              startIndex = index;
              break;
            }
          }
        }else if(Number.isFinite(missionLaunchTimeMs)){
          for(let index=0; index<input.length; index++){
            const timeMs = Date.parse(input[index].time);
            if(Number.isFinite(timeMs) && timeMs >= missionLaunchTimeMs){
              startIndex = index;
              break;
            }
          }
        }
      }
      if(startIndex < 0 && input[0].report_launch_row){
        startIndex = 0;
        startReason = "saved_report";
      }
      if(startIndex < 0){
        const fallbackCandidates = [
          {index:physicalArmOffIndex, reason:"physical_arm_off"},
          {index:effectiveArmOffIndex, reason:"arm_off"},
          {index:phaseStartIndex, reason:"flight_phase"}
        ].filter((candidate)=>candidate.index >= 0);
        fallbackCandidates.sort((a, b)=>a.index - b.index);
        if(fallbackCandidates.length){
          startIndex = fallbackCandidates[0].index;
          startReason = fallbackCandidates[0].reason;
        }
      }
      if(startIndex < 0){
        return {
          rows:[], startIndex:-1, endIndex:-1, startReason:"not_detected", landed:false,
          launchElapsedMs:null, launchTimeMs:null
        };
      }

      const fallbackLaunchRow = input[startIndex] || {};
      const fallbackLaunchElapsedMs = Number(fallbackLaunchRow.elapsed);
      const fallbackLaunchTimeMs = Date.parse(fallbackLaunchRow.time);
      const launchElapsedMs = Number.isFinite(missionLaunchElapsedMs)
        ? missionLaunchElapsedMs
        : (Number.isFinite(fallbackLaunchElapsedMs) ? fallbackLaunchElapsedMs : null);
      const launchTimeMs = Number.isFinite(missionLaunchTimeMs)
        ? missionLaunchTimeMs
        : (Number.isFinite(fallbackLaunchTimeMs) ? fallbackLaunchTimeMs : null);

      let endIndex = input.length - 1;
      let landed = false;
      for(let index=startIndex; index<input.length; index++){
        if(flightPhaseCodeFromExportRow(input[index]) === 4){
          endIndex = index;
          landed = true;
          break;
        }
      }
      return {
        rows:input.slice(startIndex, endIndex + 1),
        startIndex,
        endIndex,
        startReason,
        landed,
        launchElapsedMs,
        launchTimeMs
      };
    }
    // Which ejection begins with a row: by the state of the board (2 first, 3 second), the flag of the second one, or an alarm.
    function detectDeploymentStart(state, flags, previousState, previousFlags, alarmEvents){
      const entered = (code)=>isFinite(state) && state >= code && !(isFinite(previousState) && previousState >= code);
      const primaryAlarmDetected = missionAlarmSignalsPrimaryDeployment({mission_alarm_events:alarmEvents});
      const secondaryAlarmDetected = missionAlarmSignalsSecondaryDeployment({mission_alarm_events:alarmEvents});
      const secondaryStateEntered = entered(3);
      const secondaryFlagEntered = (flags & (1 << 5)) !== 0 && (previousFlags & (1 << 5)) === 0;
      return {
        primaryAlarmDetected, secondaryAlarmDetected, primaryStateEntered:entered(2), secondaryStateEntered,
        secondaryDetected:secondaryStateEntered || secondaryFlagEntered || secondaryAlarmDetected
      };
    }

    function buildStoredFlightEventRows(sourceRows, flightWindow){
      const rows = [[t("hdrTimeIso"), "T_PLUS", t("hdrTag"), t("hdrMessage")]];
      const source = Array.isArray(sourceRows) ? sourceRows : [];
      if(!flightWindow || flightWindow.startIndex < 0 || !source.length) return rows;
      const startIndex = Math.max(0, flightWindow.startIndex);
      const endIndex = Math.min(source.length - 1, flightWindow.endIndex);
      const launchRow = source[startIndex] || {};
      const windowLaunchElapsedMs = flightWindow.launchElapsedMs != null
        ? Number(flightWindow.launchElapsedMs)
        : NaN;
      const windowLaunchTimeMs = flightWindow.launchTimeMs != null
        ? Number(flightWindow.launchTimeMs)
        : NaN;
      const launchElapsedMs = isFinite(windowLaunchElapsedMs)
        ? windowLaunchElapsedMs
        : Number(launchRow.elapsed);
      const launchTimeMs = isFinite(windowLaunchTimeMs)
        ? windowLaunchTimeMs
        : Date.parse(launchRow.time);
      const phaseLabels = {
        PRE_FLIGHT:"발사 전",
        POWERED_FLIGHT:"추력 비행",
        COASTING:"코스팅",
        DESCENT:"하강",
        LANDED:"착지"
      };
      const sequenceLabels = {
        0:"대기",
        1:"카운트다운",
        2:"점화",
        3:"비행 시퀀스"
      };
      const binary = (value)=>{
        if(value == null || value === "") return null;
        const number = Number(value);
        return isFinite(number) ? (number ? 1 : 0) : null;
      };
      const eventKeys = new Set();
      const formatTPlus = (row)=>{
        const elapsedMs = Number(row && row.elapsed);
        const rowTimeMs = Date.parse(row && row.time);
        let relativeMs = NaN;
        if(isFinite(elapsedMs) && isFinite(launchElapsedMs)){
          relativeMs = elapsedMs - launchElapsedMs;
        }else if(isFinite(rowTimeMs) && isFinite(launchTimeMs)){
          relativeMs = rowTimeMs - launchTimeMs;
        }
        if(!isFinite(relativeMs)) return "";
        const clampedMs = Math.max(0, Math.round(relativeMs));
        const minutes = Math.floor(clampedMs / 60000);
        const seconds = Math.floor((clampedMs % 60000) / 1000);
        const milliseconds = clampedMs % 1000;
        return "T+" + String(minutes).padStart(2, "0") + ":" +
          String(seconds).padStart(2, "0") + "." + String(milliseconds).padStart(3, "0");
      };
      const shiftEventRow = (row, deltaMs)=>{
        const shifted = Object.assign({}, row || {});
        const elapsedMs = Number(shifted.elapsed);
        if(isFinite(elapsedMs)) shifted.elapsed = Math.max(0, elapsedMs + deltaMs);
        const timeMs = Date.parse(shifted.time);
        if(isFinite(timeMs)) shifted.time = new Date(timeMs + deltaMs).toISOString();
        return shifted;
      };
      let primaryDeploymentLogged = false;
      const singleStage = isSingleStageMission();
      const primaryName = singleStage ? DROGUE_EJECTION_LABEL : "단분리";
      const secondaryName = singleStage ? MAIN_EJECTION_LABEL : "사출";
      const primaryCh = "CH" + (singleStage ? ARAEA_PYRO.drogue : 1), secondaryCh = "CH" + (singleStage ? ARAEA_PYRO.main : 2);
      const servo = singleStage ? "" : "서보 ";
      const servoAngle = singleStage ? "" : " 85°";
      const append = (row, tag, message, uniqueKey)=>{
        const time = row && row.time ? row.time : "";
        const key = uniqueKey || (time + "|" + tag + "|" + message);
        if(eventKeys.has(key)) return;
        eventKeys.add(key);
        rows.push([time, formatTPlus(row), tag, message]);
      };
      let previous = startIndex > 0 ? source[startIndex - 1] : null;
      for(let index=startIndex; index<=endIndex; index++){
        const row = source[index];
        if(!row) continue;
        if(index === startIndex && row.report_launch_events){
          row.report_launch_events.forEach(([tag, message])=>append(row, tag, message));
          previous = row;
          continue;
        }
        const previousPhysical = binary(previous && previous.sp);
        const currentPhysical = binary(row.sp);
        const previousEffective = binary(previous && previous.s);
        const currentEffective = binary(row.s);
        if(previousPhysical === 1 && currentPhysical === 0){
          append(row, "ARM", "발사대 분리 감지 (ARM OFF)", "arm-physical-off");
        }else if(previousPhysical == null && previousEffective === 1 && currentEffective === 0){
          append(row, "ARM", "ARM OFF 감지", "arm-effective-off");
        }

        const phaseCode = flightPhaseCodeFromExportRow(row);
        const previousPhaseCode = flightPhaseCodeFromExportRow(previous);
        if(phaseCode >= 0 && phaseCode !== previousPhaseCode){
          const phaseName = FLIGHT_PHASE_CODE_NAMES[phaseCode] || String(row.flight_phase || "");
          append(row, "FLIGHT_PHASE", (phaseLabels[phaseName] || phaseName) + " 진입", "phase-" + phaseCode);
        }

        const state = Number(row.st);
        const previousState = Number(previous && previous.st);
        if(isFinite(state) && state !== previousState && sequenceLabels[state]){
          append(row, "SEQUENCE", sequenceLabels[state] + " 상태 진입", "sequence-" + state + "-" + index);
        }

        const relayMask = Number(row.r);
        const previousRelayMask = Number(previous && previous.r);
        if(isFinite(relayMask) && isFinite(previousRelayMask) && relayMask !== previousRelayMask){
          append(
            row,
            "PYRO",
            relayMask ? ("파이로 출력 ON (mask " + relayMask + ")") : "파이로 출력 OFF",
            "relay-" + index + "-" + relayMask
          );
        }

        const storedEvents = Array.isArray(row.mission_alarm_events) ? row.mission_alarm_events : [];
        const deploymentState = Number(row.deployment_state);
        const previousDeploymentState = Number(previous && previous.deployment_state);
        const deploymentFlags = Number(row.deployment_flags) || 0;
        const previousDeploymentFlags = Number(previous && previous.deployment_flags) || 0;
        const {primaryAlarmDetected, secondaryAlarmDetected, primaryStateEntered, secondaryStateEntered, secondaryDetected} =
          detectDeploymentStart(deploymentState, deploymentFlags, previousDeploymentState, previousDeploymentFlags, storedEvents);
        if(primaryStateEntered || primaryAlarmDetected){
          const primaryFailed = (deploymentFlags & (1 << 3)) !== 0;
          // Only a two-stage vehicle ejects one second after the separation. The Drogue opens long before the Main.
          const inferredFromSecondary = !singleStage && !primaryDeploymentLogged && !primaryAlarmDetected &&
            secondaryAlarmDetected && deploymentState >= 3 &&
            (!isFinite(previousDeploymentState) || previousDeploymentState < 2);
          const unseen = singleStage && !primaryDeploymentLogged && !primaryAlarmDetected && secondaryStateEntered;
          const primaryEventRow = inferredFromSecondary ? shiftEventRow(row, -1000) : row;
          append(
            primaryEventRow,
            singleStage ? "DROGUE_EJECTION" : "STAGE_SEPARATION",
            primaryFailed
              ? primaryName + " 명령 실패 (" + servo + primaryCh + ")"
              : unseen ? primaryName + " 시각 기록 없음 (" + secondaryName + " 시점에 확인)"
              : (inferredFromSecondary
                ? primaryName + " 실행 (" + servo + primaryCh + servoAngle + " · " + secondaryCh + " 시점에서 1초 역산)"
                : primaryName + " 실행 (" + servo + primaryCh + servoAngle + ")"),
            "stage-separation-ch1"
          );
          primaryDeploymentLogged = true;
        }
        if(secondaryDetected){
          const secondaryFailed = (deploymentFlags & (1 << 6)) !== 0;
          append(
            row,
            singleStage ? "MAIN_EJECTION" : "SECONDARY_DEPLOYMENT",
            secondaryFailed
              ? secondaryName + " 명령 실패 (" + servo + secondaryCh + ")"
              : secondaryName + " 실행 (" + servo + secondaryCh + servoAngle + ")",
            "secondary-deployment-ch2"
          );
        }
        for(const storedEvent of storedEvents){
          const seq = Number(storedEvent && storedEvent.seq);
          const title = normalizeMissionAlarmTitle(storedEvent && storedEvent.title) || "미션 알람";
          const message = normalizeMissionAlarmMessage(storedEvent && storedEvent.message) || "미션 알람";
          append(
            row,
            "MISSION_ALARM",
            title + ": " + message,
            isFinite(seq) && seq > 0 ? ("mission-alarm-" + seq) : null
          );
        }
        previous = row;
      }
      return rows;
    }
    function isReportExportedUpToDate(){
      return !!reportExportedOnce;
    }
    // Without a board, a running operation or received data a refresh loses nothing, so nobody is asked.
    function shouldWarnBeforeClose(){
      if(uiSettings && uiSettings.refreshGuard === false) return false;
      return connOk || serialConnected || wsConnected || simEnabled || logData.length > 0 ||
        isFirmwareSequenceRunningState(currentSt) || sequenceActive || missionStandbyUiActive ||
        virtualMissionActive || localTplusActive;
    }
    function blockUiRefreshShortcut(ev){
      if(!ev) return;
      const key = String(ev.key || "").toLowerCase();
      // The R key arrives as a Korean letter while Hangul input is on.
      const refreshKey = key === "f5" || ((ev.ctrlKey || ev.metaKey) && ["r", "ㄱ", "ㄲ"].includes(key));
      if(!refreshKey || !shouldWarnBeforeClose()) return;
      // The start screen hides the notices, so the browser asks there instead of a refresh that silently does nothing.
      if(isWelcomeStartVisible()) return;
      ev.preventDefault();
      ev.stopPropagation();
      showToast(t("refreshGuardBlockedToast"), "warn", {key:"ui-refresh-blocked", duration:3000});
    }
    function updateExportGuardUi(){
      if(el.exportPendingBadge){
        el.exportPendingBadge.classList.remove("hidden");
        const exported = isReportExportedUpToDate();
        el.exportPendingBadge.classList.toggle("is-exported", exported);
        el.exportPendingBadge.textContent = exported ? t("exportDoneBadge") : t("exportPendingBadge");
        el.exportPendingBadge.setAttribute("aria-hidden", "false");
      }
    }
    function hideExportLeaveOverlay(){
      pendingExportLeaveAction = null;
      if(el.exportLeaveOverlay){
        setOverlayVisible(el.exportLeaveOverlay, false);
      }
    }
    function confirmLeaveWithExportGuard(){
      const action = pendingExportLeaveAction;
      pendingExportLeaveAction = null;
      if(el.exportLeaveOverlay){
        setOverlayVisible(el.exportLeaveOverlay, false);
      }
      if(action) action();
    }
    function handleBeforeUnload(ev){
      if(!shouldWarnBeforeClose()) return;
      const msg = t("exportBeforeCloseConfirm");
      ev.preventDefault();
      ev.returnValue = msg;
      return msg;
    }
/* FLASH7 report, workbook, and document export runtime. */
    // =====================
    // XLSX 유틸 (멀티 시트)
    // =====================
    function isNativeCapacitorApp(){
      try{
        const cap = (typeof window !== "undefined") ? window.Capacitor : null;
        if(!cap) return false;
        if(typeof cap.isNativePlatform === "function") return !!cap.isNativePlatform();
        if(typeof cap.getPlatform === "function"){
          const platform = String(cap.getPlatform() || "").toLowerCase();
          return platform === "ios" || platform === "android";
        }
      }catch(_e){}
      return false;
    }
    function blobToBase64Payload(blob){
      return new Promise((resolve, reject)=>{
        try{
          const reader = new FileReader();
          reader.onload = ()=>{
            const result = String(reader.result || "");
            const comma = result.indexOf(",");
            resolve(comma >= 0 ? result.slice(comma + 1) : result);
          };
          reader.onerror = ()=>reject(reader.error || new Error("FILE_READ_FAIL"));
          reader.readAsDataURL(blob);
        }catch(err){
          reject(err);
        }
      });
    }
    function triggerBrowserDownload(blob, filename){
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      if(isMobileLayout()){
        a.target = "_blank";
        a.rel = "noopener";
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(()=>{ try{ URL.revokeObjectURL(url); }catch(_e){} }, 30000);
    }
    function tryWebShareFile(blob, filename){
      try{
        if(!isMobileLayout()) return false;
        if(!navigator || typeof navigator.share !== "function" || typeof File === "undefined") return false;
        const file = new File([blob], filename, {type:blob.type || "application/octet-stream"});
        if(navigator.canShare && !navigator.canShare({files:[file]})) return false;
        navigator.share({
          title:filename,
          text:"ALTIS 보고서",
          files:[file]
        }).catch((err)=>{
          const msg = String((err && err.message) || err || "");
          if(msg.toLowerCase().indexOf("cancel") < 0){
            triggerBrowserDownload(blob, filename);
          }
        });
        return true;
      }catch(_e){
        return false;
      }
    }
    function tryNativeShareFile(blob, filename){
      if(!isNativeCapacitorApp()) return false;
      const cap = (typeof window !== "undefined") ? window.Capacitor : null;
      const plugins = cap && cap.Plugins ? cap.Plugins : {};
      const Filesystem = plugins.Filesystem;
      const Share = plugins.Share;
      if(!Filesystem || !Share || typeof Filesystem.writeFile !== "function" || typeof Share.share !== "function") return false;
      (async()=>{
        try{
          const safeFilename = String(filename || "altis_report.bin").replace(/[\\/:*?"<>|]+/g, "_");
          const data = await blobToBase64Payload(blob);
          const written = await Filesystem.writeFile({
            path:"reports/" + safeFilename,
            data,
            directory:"DOCUMENTS",
            recursive:true
          });
          const uri = written && (written.uri || written.path);
          await Share.share({
            title:safeFilename,
            text:"ALTIS 보고서 파일입니다. '파일에 저장'을 선택하면 iPhone Files 앱에 저장됩니다.",
            url:uri,
            dialogTitle:"보고서 저장/공유"
          });
        }catch(err){
          const msg = String((err && err.message) || err || "");
          if(msg.toLowerCase().indexOf("cancel") >= 0) return;
          reportSilentException("native-report-share", err);
          showToast("저장 창을 열지 못했습니다\n브라우저 다운로드로 저장합니다.", "notice", {key:"native-report-fallback"});
          triggerBrowserDownload(blob, filename);
        }
      })();
      return true;
    }
    function downloadBlobAsFile(blob, filename){
      if(tryNativeShareFile(blob, filename)) return;
      if(tryWebShareFile(blob, filename)) return;
      triggerBrowserDownload(blob, filename);
    }
    function requireFlash7ExportHelper(name){
      const api = (typeof window !== "undefined") ? window.FLASH7_EXPORT : null;
      const fn = api && api[name];
      if(typeof fn !== "function"){
        throw new Error("FLASH7 export helper missing: " + name);
      }
      return fn;
    }
    function buildZip(files){
      return requireFlash7ExportHelper("buildZip")(files);
    }
    function buildXlsxBytes(sheets, chart){
      return requireFlash7ExportHelper("buildXlsxBytes")(sheets, chart);
    }
    function buildDocxBytes(report){
      return requireFlash7ExportHelper("buildDocxBytes")(report);
    }
    function canvasPngBytes(canvas){
      if(!canvas || typeof canvas.toDataURL !== "function") return null;
      try{
        const dataUrl = canvas.toDataURL("image/png");
        const comma = dataUrl.indexOf(",");
        if(comma < 0) return null;
        const binary = atob(dataUrl.slice(comma + 1));
        const bytes = new Uint8Array(binary.length);
        for(let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 0xFF;
        return bytes;
      }catch(_err){
        return null;
      }
    }
    function buildTrajectoryScalarSpeedSeries(points, verticalSpeedValues){
      const sourcePoints = Array.isArray(points) ? points : [];
      const verticalSpeeds = Array.isArray(verticalSpeedValues) ? verticalSpeedValues : [];
      return sourcePoints.map((point, index)=>{
        const horizontalSpeedMps = Number(point && point.horizontalSpeedMps);
        const fusedVerticalSpeedMps = Number(point && point.verticalSpeedMps);
        const sourceIndex = Number(point && point.sourceIndex);
        const fallbackVerticalSpeedMps = Number(
          verticalSpeeds[Number.isInteger(sourceIndex) ? sourceIndex : index]
        );
        const verticalSpeedMps = isFinite(fusedVerticalSpeedMps)
          ? fusedVerticalSpeedMps
          : fallbackVerticalSpeedMps;
        const hasHorizontal = isFinite(horizontalSpeedMps) && horizontalSpeedMps >= 0;
        const hasVertical = isFinite(verticalSpeedMps);
        if(hasHorizontal && hasVertical){
          return Math.hypot(horizontalSpeedMps, verticalSpeedMps);
        }
        if(hasHorizontal) return horizontalSpeedMps;
        if(hasVertical) return Math.abs(verticalSpeedMps);
        return NaN;
      });
    }
    function selectReportScalarSpeedMps(
      recordedSpeedMps,
      estimatedSpeedMps,
      recordedSpeedIsTrusted
    ){
      const recorded = Number(recordedSpeedMps);
      if(recordedSpeedIsTrusted && isFinite(recorded)){
        return Math.max(0, recorded);
      }
      const estimated = Number(estimatedSpeedMps);
      return isFinite(estimated) ? Math.max(0, estimated) : NaN;
    }
    // Limits of the speed estimate. The first set fits small rockets. A vehicle that climbs higher than 500 m needs the
    // second one: ARAEA-I reaches 132 m/s2 and 308 m/s in the PDR and loses speed faster through drag and airbrake.
    const REPORT_SPEED_LIMITS = Object.freeze({
      low:{accel:30, speed:120, energyFactor:1.30, poweredLead:5, lead:3, poweredRate:45, rise:28, fall:35},
      high:{accel:150, speed:420, energyFactor:2, poweredLead:25, lead:8, poweredRate:160, rise:28, fall:90}
    });
    function getReportSpeedLimits(apogeeAltitudeM){
      return Number(apogeeAltitudeM) > 500 ? REPORT_SPEED_LIMITS.high : REPORT_SPEED_LIMITS.low;
    }
    function updateReportVerticalSpeedMps(
      previousSpeedMps,
      verticalAccelMps2,
      barometricSpeedMps,
      dtSec,
      options
    ){
      const previous = isFinite(Number(previousSpeedMps))
        ? Number(previousSpeedMps)
        : 0;
      const dt = Math.max(0.001, Math.min(0.05, Number(dtSec) || 0.01));
      const settings = options || {};
      const limits = getReportSpeedLimits(settings.apogeeAltitudeM);
      const powered = !!settings.powered;
      const coastingAscent = !!settings.coastingAscent && previous > 0;
      const established = !!settings.established;
      const accel = clampLocal(Number(verticalAccelMps2) || 0, -limits.accel, limits.accel);
      let candidate = previous + (accel * dt);
      const barometric = Number(barometricSpeedMps);
      if(isFinite(barometric)){
        let target = clampLocal(barometric, -limits.speed, limits.speed);
        const currentAltitudeM = Number(settings.currentAltitudeM);
        const apogeeAltitudeM = Number(settings.apogeeAltitudeM);
        if(
          settings.hasFutureApogee &&
          powered &&
          target > 0 &&
          isFinite(currentAltitudeM) &&
          isFinite(apogeeAltitudeM) &&
          apogeeAltitudeM > currentAltitudeM
        ){
          // A rocket cannot retain more vertical kinetic energy than its
          // remaining climb can absorb. The margin covers aerodynamic drag,
          // pressure lag, and thrust that is still active.
          const remainingHeightM = Math.max(0, apogeeAltitudeM - currentAltitudeM);
          const energyMarginMps = 4.0;
          const energyLimitMps =
            (Math.sqrt(2 * GYRO_IMU_GRAVITY_MPS2 * remainingHeightM) * limits.energyFactor) +
            energyMarginMps;
          target = Math.min(target, energyLimitMps);
        }
        const correctionAlpha = 1 - Math.exp(-dt / 0.32);
        candidate += (target - candidate) * correctionAlpha;
        if(established){
          const leadLimitMps = powered ? limits.poweredLead : limits.lead;
          candidate = clampLocal(
            candidate,
            target - leadLimitMps,
            target + leadLimitMps
          );
        }
      }
      if(coastingAscent){
        // After burnout the upward component must lose at least gravity every
        // second; aerodynamic drag only increases that deceleration. This
        // prevents a delayed/noisy barometric rise from freezing the estimate
        // at burnout speed.
        candidate = Math.min(
          candidate,
          previous - (GYRO_IMU_GRAVITY_MPS2 * dt)
        );
      }
      const riseRateMps2 = coastingAscent ? 0 : (powered ? limits.poweredRate : limits.rise);
      const fallRateMps2 = powered ? limits.poweredRate : limits.fall;
      return previous + clampLocal(
        candidate - previous,
        -fallRateMps2 * dt,
        riseRateMps2 * dt
      );
    }
    function getMetricTrajectoryProjectionScale(horizontalSpanM, altitudeSpanM){
      const horizontalSpan = Math.max(2, Number(horizontalSpanM) || 0);
      const altitudeSpan = Math.max(1, Number(altitudeSpanM) || 0);
      const horizontalFitScale = 720 / (horizontalSpan * 1.42);
      const altitudeFitScale = 500 / altitudeSpan;
      // X/Z and altitude must share one metres-to-pixels scale. Fitting each
      // axis independently makes a 30-40 m drift look almost as wide as a
      // 140 m ascent, even though the reconstructed coordinates are modest.
      return Math.min(horizontalFitScale, altitudeFitScale);
    }
    function buildFlightTrajectory3dArtifact(
      rows,
      altitudeValues,
      launchTimeIso,
      launchReferenceElapsedSec,
      verticalSpeedValues
    ){
      const {sourceRows, verticalSpeeds, rawPoints, baseLat, baseLon} = prepareReportTrajectoryPoints(rows, altitudeValues, verticalSpeedValues);

      const {gpsAvailable, positionMode, imuAssistEndElapsedSec, rawTrajectorySpeedMps, trajectorySpeedMps} = reconstructReportTrajectory({
        sourceRows, verticalSpeeds, rawPoints, baseLat, baseLon
      });
      let stageSeparationEvent = null;
      let ejectionEvent = null;
      let previousDeploymentState = NaN;
      let previousDeploymentFlags = 0;
      rawPoints.forEach((point, index)=>{
        const deploymentState = point.deploymentState;
        const deploymentFlags = point.deploymentFlags;
        const {primaryAlarmDetected, primaryStateEntered, secondaryDetected} =
          detectDeploymentStart(deploymentState, deploymentFlags, previousDeploymentState, previousDeploymentFlags, point.missionAlarmEvents);
        if(!stageSeparationEvent && (primaryAlarmDetected || (primaryStateEntered && !secondaryDetected))){
          stageSeparationEvent = {index, point, inferred:false};
        }
        if(!ejectionEvent && secondaryDetected){
          ejectionEvent = {index, point};
        }
        previousDeploymentState = deploymentState;
        previousDeploymentFlags = deploymentFlags;
      });
      const singleStage = isSingleStageMission();
      if(!stageSeparationEvent && ejectionEvent && !singleStage){
        const inferredElapsedSec = ejectionEvent.point.elapsedSec - 1;
        let inferredIndex = 0;
        let inferredDistance = Infinity;
        rawPoints.forEach((point, index)=>{
          const distance = Math.abs(point.elapsedSec - inferredElapsedSec);
          if(distance < inferredDistance){
            inferredDistance = distance;
            inferredIndex = index;
          }
        });
        stageSeparationEvent = {
          index:inferredIndex,
          point:rawPoints[inferredIndex],
          inferred:true
        };
      }
      const trajectoryStartElapsedSec = isFinite(Number(launchReferenceElapsedSec))
        ? Number(launchReferenceElapsedSec)
        : (rawPoints.length ? rawPoints[0].elapsedSec : 0);
      const eventTPlusSec = (event)=>event && event.point
        ? Math.max(0, event.point.elapsedSec - trajectoryStartElapsedSec)
        : null;
      const stageSeparationTPlusSec = eventTPlusSec(stageSeparationEvent);
      const ejectionTPlusSec = eventTPlusSec(ejectionEvent);
      const eventPointIndexes = new Set();
      if(stageSeparationEvent) eventPointIndexes.add(stageSeparationEvent.index);
      if(ejectionEvent) eventPointIndexes.add(ejectionEvent.index);
      let rawApogeePointIndex = 0;
      for(let index = 1; index < rawPoints.length; index++){
        if(rawPoints[index].altitudeM > rawPoints[rawApogeePointIndex].altitudeM){
          rawApogeePointIndex = index;
        }
      }
      eventPointIndexes.add(rawApogeePointIndex);

      const maxPoints = 1800;
      const stride = Math.max(1, Math.ceil(rawPoints.length / maxPoints));
      const points = rawPoints.filter((_point, index)=>
        index === 0 || index === rawPoints.length - 1 || eventPointIndexes.has(index) || (index % stride) === 0
      );
      const dataRows = [[
        "ELAPSED_S", "LOCAL_X_M", "LOCAL_Z_M", "ALTITUDE_M",
        "GPS_LAT_REFERENCE", "GPS_LON_REFERENCE", "POSITION_SOURCE",
        "GPS_EAST_M_REFERENCE", "GPS_NORTH_M_REFERENCE",
        "HORIZONTAL_SPEED_MPS", "VERTICAL_SPEED_MPS",
        "ESTIMATED_SPEED_MPS", "SPEED_SOURCE",
        "GPS_RANGE_ENVELOPE_M", "MODEL_RANGE_LIMIT_M", "EVENT"
      ]];
      points.forEach((point)=>{
        const pointIndex = point.pointIndex;
        const estimatedSpeedMps = Number(rawTrajectorySpeedMps[pointIndex]);
        const eventLabels = [];
        if(stageSeparationEvent && pointIndex === stageSeparationEvent.index) eventLabels.push(singleStage ? "DROGUE_EJECTION_CH" + ARAEA_PYRO.drogue : "STAGE_SEPARATION_CH1");
        if(ejectionEvent && pointIndex === ejectionEvent.index) eventLabels.push(singleStage ? "MAIN_EJECTION_CH" + ARAEA_PYRO.main : "EJECTION_CH2");
        dataRows.push([
          Number((point.elapsedSec - trajectoryStartElapsedSec).toFixed(3)),
          Number(point.eastM.toFixed(3)),
          Number(point.northM.toFixed(3)),
          Number(point.altitudeM.toFixed(3)),
          isFinite(point.lat) ? Number(point.lat.toFixed(7)) : "",
          isFinite(point.lon) ? Number(point.lon.toFixed(7)) : "",
          point.positionSource,
          Number(point.gpsEastM.toFixed(3)),
          Number(point.gpsNorthM.toFixed(3)),
          isFinite(point.horizontalSpeedMps)
            ? Number(point.horizontalSpeedMps.toFixed(3))
            : "",
          isFinite(point.verticalSpeedMps)
            ? Number(point.verticalSpeedMps.toFixed(3))
            : "",
          isFinite(estimatedSpeedMps)
            ? Number(estimatedSpeedMps.toFixed(3))
            : "",
          "MODEL ROCKET FUSION",
          isFinite(point.gpsRangeEnvelopeM)
            ? Number(point.gpsRangeEnvelopeM.toFixed(3))
            : "",
          isFinite(point.horizontalRangeLimitM)
            ? Number(point.horizontalRangeLimitM.toFixed(3))
            : "",
          eventLabels.join(" + ")
        ]);
      });
      if(points.length < 2 || typeof document === "undefined"){
        return {
          pngBytes:null,
          rows:dataRows,
          gpsAvailable,
          positionMode,
          imuAssistEndElapsedSec,
          actualSpeedMps:trajectorySpeedMps,
          stageSeparationTPlusSec,
          ejectionTPlusSec
        };
      }

      const width = 1400;
      const height = 900;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if(!ctx){
        return {
          pngBytes:null,
          rows:dataRows,
          gpsAvailable,
          positionMode,
          imuAssistEndElapsedSec,
          actualSpeedMps:trajectorySpeedMps,
          stageSeparationTPlusSec,
          ejectionTPlusSec
        };
      }

      drawReportTrajectoryImage({
        launchTimeIso, gpsAvailable, positionMode, stageSeparationEvent, ejectionEvent,
        trajectoryStartElapsedSec, stageSeparationTPlusSec, ejectionTPlusSec, points, width,
        height, ctx
      });
      return {
        pngBytes:canvasPngBytes(canvas),
        rows:dataRows,
        gpsAvailable,
        positionMode,
        imuAssistEndElapsedSec,
        actualSpeedMps:trajectorySpeedMps,
        stageSeparationTPlusSec,
        ejectionTPlusSec
      };
    }
    function prepareReportTrajectoryPoints(rows, altitudeValues, verticalSpeedValues){
      const sourceRows = Array.isArray(rows) ? rows : [];
      const altitudes = Array.isArray(altitudeValues) ? altitudeValues : [];
      const verticalSpeeds = Array.isArray(verticalSpeedValues) ? verticalSpeedValues : [];
      const rawPoints = [];
      let baseLat = NaN;
      let baseLon = NaN;
      let startTimeMs = NaN;
      for(let index = 0; index < sourceRows.length; index++){
        const row = sourceRows[index] || {};
        const altitudeM = Number(altitudes[index]);
        if(!isFinite(altitudeM)) continue;
        const lat = firstFiniteNumber([row.gps_lat]);
        const lon = firstFiniteNumber([row.gps_lon]);
        // Zero for both means "no position yet".
        const validGps = firstFiniteNumber([row.gps_fix]) !== 0 && isFinite(lat) && isFinite(lon) &&
          Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (Math.abs(lat) > 1e-7 || Math.abs(lon) > 1e-7);
        const rowTimeMs = Date.parse(row.time);
        if(!isFinite(startTimeMs) && isFinite(rowTimeMs)) startTimeMs = rowTimeMs;
        const elapsedSec = row.elapsed != null && isFinite(Number(row.elapsed))
          ? Number(row.elapsed) / 1000
          : (isFinite(rowTimeMs) && isFinite(startTimeMs) ? (rowTimeMs - startTimeMs) / 1000 : index * 0.01);
        const gpsAgeMs = firstFiniteNumber([row.gps_age_ms]);
        const gpsMeasurementElapsedSec = validGps && isFinite(gpsAgeMs) && gpsAgeMs >= 0 && gpsAgeMs <= 5000
          ? elapsedSec - (gpsAgeMs / 1000)
          : elapsedSec;
        rawPoints.push({
          pointIndex:rawPoints.length,
          sourceIndex:index,
          elapsedSec,
          altitudeM,
          lat:validGps ? lat : NaN,
          lon:validGps ? lon : NaN,
          gpsAgeMs,
          gpsMeasurementElapsedSec,
          gpsAccuracyM:Number(
            row.gps_accuracy_m ?? row.gpsAccuracyM ??
            (isFinite(Number(row.gps_hdop)) ? Number(row.gps_hdop) * 2.4 : NaN)
          ),
          ax:Number(row.ax),
          ay:Number(row.ay),
          az:Number(row.az),
          gx:Number(row.gx),
          gy:Number(row.gy),
          gz:Number(row.gz),
          flightPhaseCode:flightPhaseCodeFromExportRow(row),
          deploymentState:Number(row.deployment_state),
          deploymentFlags:Number(row.deployment_flags) || 0,
          missionAlarmEvents:Array.isArray(row.mission_alarm_events) ? row.mission_alarm_events : [],
          horizontalSpeedMps:NaN,
          verticalSpeedMps:NaN
        });
      }
      return {sourceRows, verticalSpeeds, rawPoints, baseLat, baseLon};
    }

    // Turns the attitude by the measured rates over dt seconds and keeps it a unit quaternion.
    function stepReportAttitude(quat, point, dt){
      const [qw, qx, qy, qz] = quat;
      const gx = isFinite(point.gx) ? point.gx * DEG_TO_RAD : 0;
      const gy = isFinite(point.gy) ? point.gy * DEG_TO_RAD : 0;
      const gz = isFinite(point.gz) ? point.gz * DEG_TO_RAD : 0;
      const next = [
        qw + (0.5 * ((-qx * gx) - (qy * gy) - (qz * gz)) * dt),
        qx + (0.5 * (( qw * gx) + (qy * gz) - (qz * gy)) * dt),
        qy + (0.5 * (( qw * gy) - (qx * gz) + (qz * gx)) * dt),
        qz + (0.5 * (( qw * gz) + (qx * gy) - (qy * gx)) * dt)
      ];
      const magnitude = Math.hypot(next[0], next[1], next[2], next[3]);
      return magnitude > 1e-9 ? next.map((value)=>value / magnitude) : next;
    }
    // Sum of the force directions in the first 0.25 s, from samples between minG and maxG; null without any.
    function sumReportLaunchUp(rawPoints, minG, maxG){
      const sum = [0, 0, 0];
      let samples = 0;
      rawPoints.forEach((point)=>{
        if((point.elapsedSec - rawPoints[0].elapsedSec) > 0.25) return;
        const magnitude = Math.hypot(point.ax, point.ay, point.az);
        if(!isFinite(magnitude) || magnitude < minG || magnitude > maxG) return;
        sum[0] += point.ax / magnitude;
        sum[1] += point.ay / magnitude;
        sum[2] += point.az / magnitude;
        samples++;
      });
      return samples ? sum : null;
    }
    // GPS east/north coordinates never define the path shape or heading: typical 1 Hz fixes and multipath jumps
    // create false loops when interpolated across a short flight. Only the accepted scalar distance envelope is used
    // as a sanity observation for the local IMU range. The GPS path correction below stays switched off.
    const REPORT_GPS_TRAJECTORY_ENABLED = false;
    const REPORT_METERS_PER_LAT_DEG = 111320;

    function normalizeReportVector(vector){
      const magnitude = Math.hypot(vector[0], vector[1], vector[2]);
      return magnitude > 1e-9
        ? [vector[0] / magnitude, vector[1] / magnitude, vector[2] / magnitude]
        : null;
    }
    function dotReportVectors(a, b){
      return (a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2]);
    }
    function rotateReportVector(quat, vector){
      const [w, x, y, z] = quat;
      const tx = 2 * ((y * vector[2]) - (z * vector[1]));
      const ty = 2 * ((z * vector[0]) - (x * vector[2]));
      const tz = 2 * ((x * vector[1]) - (y * vector[0]));
      return [
        vector[0] + (w * tx) + (y * tz) - (z * ty),
        vector[1] + (w * ty) + (z * tx) - (x * tz),
        vector[2] + (w * tz) + (x * ty) - (y * tx)
      ];
    }
    // Two level directions for the measured launch direction; the seed is any axis not close to it.
    function buildReportLevelAxes(up){
      const seed = Math.abs(up[0]) < 0.85 ? [1, 0, 0] : [0, 0, 1];
      const seedDotUp = dotReportVectors(seed, up);
      const x = normalizeReportVector([
        seed[0] - (up[0] * seedDotUp),
        seed[1] - (up[1] * seedDotUp),
        seed[2] - (up[2] * seedDotUp)
      ]);
      const z = x ? normalizeReportVector(vec3Cross(up, x)) : null;
      return x && z ? {x, z} : null;
    }
    function reportStepSec(point, previous){
      return Math.max(0.001, Math.min(0.05, point.elapsedSec - previous.elapsedSec));
    }
    // Runs the calculation in steps of at most 50 ms, so that a recording with fewer samples is not integrated over a
    // part of its time only. Half a second is the longest gap that is filled.
    function forReportSteps(point, previous, run){
      const gapSec = Math.max(0.001, Math.min(0.5, point.elapsedSec - previous.elapsedSec));
      const steps = Math.max(1, Math.ceil((gapSec / 0.05) - 1e-6));
      for(let step = 0; step < steps; step++) run(gapSec / steps);
    }
    function findReportApogee(rawPoints){
      const apogee = {index:0, altitudeM:-Infinity};
      rawPoints.forEach((point, index)=>{
        if(point.altitudeM > apogee.altitudeM){
          apogee.altitudeM = point.altitudeM;
          apogee.index = index;
        }
      });
      return apogee;
    }

    // Keeps one entry per new GPS measurement; the telemetry repeats the last one in between.
    function collectReportGpsFixes(rawPoints){
      const fixes = [];
      let previousGpsPoint = null;
      let lastFixElapsedSec = -Infinity;
      rawPoints.forEach((point, index)=>{
        if(!isFinite(point.lat) || !isFinite(point.lon)) return;
        const previous = fixes.length ? fixes[fixes.length - 1] : null;
        const coordinateChanged = !previous ||
          Math.abs(point.lat - previous.lat) > 1e-10 ||
          Math.abs(point.lon - previous.lon) > 1e-10;
        const ageReset = previousGpsPoint &&
          isFinite(previousGpsPoint.gpsAgeMs) && isFinite(point.gpsAgeMs) &&
          (previousGpsPoint.gpsAgeMs - point.gpsAgeMs) >= 3;
        const fixTimeSeparated = (point.gpsMeasurementElapsedSec - lastFixElapsedSec) >= 0.04;
        previousGpsPoint = point;
        if(!coordinateChanged && !(ageReset && fixTimeSeparated)) return;
        fixes.push({index, lat:point.lat, lon:point.lon, elapsedSec:point.gpsMeasurementElapsedSec});
        lastFixElapsedSec = point.gpsMeasurementElapsedSec;
      });
      return fixes;
    }
    // Moves each fix to the sample closest to the time it was measured.
    function syncReportGpsFixes(fixes, rawPoints){
      let previousIndex = 0;
      fixes.forEach((fix)=>{
        let syncedIndex = previousIndex;
        let bestDistance = Infinity;
        for(let index = previousIndex; index < rawPoints.length; index++){
          const distance = Math.abs(rawPoints[index].elapsedSec - fix.elapsedSec);
          if(distance > bestDistance) break;
          bestDistance = distance;
          syncedIndex = index;
        }
        fix.index = syncedIndex;
        previousIndex = syncedIndex;
      });
    }
    // Gives every sample a position: straight lines between the fixes, the nearest fix before the first and after the last.
    function fillReportGpsPositions(fixes, rawPoints){
      const hold = (fix, from, to)=>{
        for(let index = from; index < to; index++){
          rawPoints[index].lat = fix.lat;
          rawPoints[index].lon = fix.lon;
        }
      };
      hold(fixes[0], 0, fixes[0].index + 1);
      for(let fixIndex = 1; fixIndex < fixes.length; fixIndex++){
        const previous = fixes[fixIndex - 1];
        const current = fixes[fixIndex];
        const timeSpan = current.elapsedSec - previous.elapsedSec;
        const indexSpan = Math.max(1, current.index - previous.index);
        for(let index = previous.index; index <= current.index; index++){
          const point = rawPoints[index];
          const timeRatio = timeSpan > 0
            ? (point.elapsedSec - previous.elapsedSec) / timeSpan
            : (index - previous.index) / indexSpan;
          const ratio = Math.max(0, Math.min(1, timeRatio));
          point.lat = previous.lat + ((current.lat - previous.lat) * ratio);
          point.lon = previous.lon + ((current.lon - previous.lon) * ratio);
        }
      }
      const lastFix = fixes[fixes.length - 1];
      hold(lastFix, lastFix.index, rawPoints.length);
    }
    function readReportGps(rawPoints, baseLat, baseLon){
      const fixes = collectReportGpsFixes(rawPoints);
      syncReportGpsFixes(fixes, rawPoints);
      if(fixes.length){
        baseLat = fixes[0].lat;
        baseLon = fixes[0].lon;
        fillReportGpsPositions(fixes, rawPoints);
      }
      const available = isFinite(baseLat) && isFinite(baseLon);
      return {
        fixes, available, baseLat, baseLon,
        metersPerLon:available ? REPORT_METERS_PER_LAT_DEG * Math.cos(baseLat * DEG_TO_RAD) : 1
      };
    }
    // East/north metres from the launch point, and the largest distance reached so far.
    function setReportGpsOffsets(rawPoints, gps){
      let rangeEnvelopeM = NaN;
      rawPoints.forEach((point)=>{
        point.gpsEastM = gps.available && isFinite(point.lon)
          ? (point.lon - gps.baseLon) * gps.metersPerLon
          : 0;
        point.gpsNorthM = gps.available && isFinite(point.lat)
          ? (point.lat - gps.baseLat) * REPORT_METERS_PER_LAT_DEG
          : 0;
        point.eastM = 0;
        point.northM = 0;
        point.positionSource = "VERTICAL_ONLY";
        const rangeM = gps.available ? Math.hypot(point.gpsEastM, point.gpsNorthM) : NaN;
        if(isFinite(rangeM)){
          rangeEnvelopeM = isFinite(rangeEnvelopeM) ? Math.max(rangeEnvelopeM, rangeM) : rangeM;
        }
        point.gpsRangeM = rangeM;
        point.gpsRangeEnvelopeM = rangeEnvelopeM;
        point.horizontalRangeLimitM = NaN;
      });
    }

    function smoothReportVerticalSpeeds(rawPoints, verticalSpeeds, apogee){
      let speedMps = 0;
      rawPoints.forEach((point, index)=>{
        if(index === 0){
          point.verticalSpeedMps = 0;
          return;
        }
        let phaseName = FLIGHT_PHASE_CODE_NAMES[point.flightPhaseCode] || "";
        if(!phaseName){
          const launchAgeSec = point.elapsedSec - rawPoints[0].elapsedSec;
          phaseName = launchAgeSec < 2.2
            ? FLIGHT_PHASES.POWERED_FLIGHT
            : (index < apogee.index ? FLIGHT_PHASES.COASTING : FLIGHT_PHASES.DESCENT);
        }
        const baroSpeedMps = Number(verticalSpeeds[point.sourceIndex]);
        const options = {
          powered:phaseName === FLIGHT_PHASES.POWERED_FLIGHT,
          coastingAscent:phaseName === FLIGHT_PHASES.COASTING,
          established:index >= 4,
          currentAltitudeM:point.altitudeM,
          apogeeAltitudeM:apogee.altitudeM,
          hasFutureApogee:index < apogee.index
        };
        forReportSteps(point, rawPoints[index - 1], (dt)=>{
          speedMps = updateReportVerticalSpeedMps(speedMps, 0, baroSpeedMps, dt, options);
        });
        point.verticalSpeedMps = phaseName === FLIGHT_PHASES.LANDED ? 0 : speedMps;
      });
    }

    /* GPS path correction, switched off by REPORT_GPS_TRAJECTORY_ENABLED. */
    function measureReportGpsFixSpeeds(gps){
      const {fixes} = gps;
      let eastMps = 0;
      let northMps = 0;
      return fixes.map((_, fixIndex)=>{
        const left = fixes[Math.max(0, fixIndex - 1)];
        const right = fixes[Math.min(fixes.length - 1, fixIndex + 1)];
        const dtSec = right.elapsedSec - left.elapsedSec;
        let rawEastMps = 0;
        let rawNorthMps = 0;
        if(dtSec >= 0.18){
          rawEastMps = ((right.lon - left.lon) * gps.metersPerLon) / dtSec;
          rawNorthMps = ((right.lat - left.lat) * REPORT_METERS_PER_LAT_DEG) / dtSec;
        }
        const rawSpeedMps = Math.hypot(rawEastMps, rawNorthMps);
        if(!isFinite(rawSpeedMps) || rawSpeedMps > 160){
          rawEastMps = eastMps;
          rawNorthMps = northMps;
        }
        if(fixIndex === 0){
          eastMps = rawEastMps;
          northMps = rawNorthMps;
        }else{
          eastMps += (rawEastMps - eastMps) * 0.42;
          northMps += (rawNorthMps - northMps) * 0.42;
        }
        return Math.hypot(eastMps, northMps);
      });
    }
    function applyReportGpsSpeeds(rawPoints, gps){
      const speedsMps = measureReportGpsFixSpeeds(gps);
      let activeFixIndex = 0;
      rawPoints.forEach((point)=>{
        while(activeFixIndex + 1 < gps.fixes.length && gps.fixes[activeFixIndex + 1].index <= point.pointIndex){
          activeFixIndex++;
        }
        point.horizontalSpeedMps = speedsMps[activeFixIndex];
      });
    }
    // The first fix that clearly moved, and the farthest one, which gives the heading.
    function findReportGpsHeading(gps){
      const moves = gps.fixes.map((fix)=>{
        const eastM = (fix.lon - gps.baseLon) * gps.metersPerLon;
        const northM = (fix.lat - gps.baseLat) * REPORT_METERS_PER_LAT_DEG;
        return {fix, eastM, northM, distanceM:Math.hypot(eastM, northM)};
      });
      const firstMoved = moves.find((move)=>move.distanceM >= 2.5 && move.fix.index > 0);
      const farthest = moves.reduce((best, move)=>move.distanceM > best.distanceM ? move : best, moves[0]);
      return firstMoved && farthest.distanceM >= 5 ? {firstMoved, farthest} : null;
    }
    function integrateReportImuOffsets(rawPoints, axes){
      let quat = [1, 0, 0, 0];
      let velocityX = 0;
      let velocityY = 0;
      let positionX = 0;
      let positionY = 0;
      let filteredAccelX = 0;
      let filteredAccelY = 0;
      rawPoints[0].imuX = 0;
      rawPoints[0].imuY = 0;
      for(let index = 1; index < rawPoints.length; index++){
        const point = rawPoints[index];
        const dt = reportStepSec(point, rawPoints[index - 1]);
        quat = stepReportAttitude(quat, point, dt);

        const accelMagnitude = Math.hypot(point.ax, point.ay, point.az);
        const worldAccel = rotateReportVector(quat, [point.ax, point.ay, point.az]);
        let accelX = dotReportVectors(worldAccel, axes.x) * 9.80665;
        let accelY = dotReportVectors(worldAccel, axes.z) * 9.80665;
        if(!isFinite(accelMagnitude) || accelMagnitude < 0.12){
          accelX = 0;
          accelY = 0;
        }
        const horizontalAccelMagnitude = Math.hypot(accelX, accelY);
        if(horizontalAccelMagnitude > 60){
          const limitScale = 60 / horizontalAccelMagnitude;
          accelX *= limitScale;
          accelY *= limitScale;
        }
        const accelAlpha = 1 - Math.exp(-dt / 0.08);
        filteredAccelX += (accelX - filteredAccelX) * accelAlpha;
        filteredAccelY += (accelY - filteredAccelY) * accelAlpha;
        velocityX += filteredAccelX * dt;
        velocityY += filteredAccelY * dt;
        positionX += velocityX * dt;
        positionY += velocityY * dt;
        point.imuX = positionX;
        point.imuY = positionY;
      }
    }
    // Turns the IMU offsets to the GPS heading; an estimate longer than the GPS distance is shortened.
    function createReportImuEstimate(transitionPoint, imuDistanceM, farthest){
      const imuHeading = Math.atan2(transitionPoint.imuY, transitionPoint.imuX);
      const gpsHeading = Math.atan2(farthest.northM, farthest.eastM);
      const headingDelta = gpsHeading - imuHeading;
      const cosHeading = Math.cos(headingDelta);
      const sinHeading = Math.sin(headingDelta);
      const maximumEstimateM = Math.max(5, farthest.distanceM * 0.9);
      const scale = imuDistanceM > maximumEstimateM ? maximumEstimateM / imuDistanceM : 1;
      return (point)=>({
        eastM:((point.imuX * cosHeading) - (point.imuY * sinHeading)) * scale,
        northM:((point.imuX * sinHeading) + (point.imuY * cosHeading)) * scale
      });
    }
    // After the IMU part the path bends over to the GPS positions and then follows them.
    function bridgeReportPathToGps(rawPoints, transitionIndex, start, farthest){
      const transitionPoint = rawPoints[transitionIndex];
      const correctionEndIndex = Math.max(transitionIndex + 1, farthest.fix.index);
      const gpsBridgeEastM = farthest.eastM - transitionPoint.gpsEastM;
      const gpsBridgeNorthM = farthest.northM - transitionPoint.gpsNorthM;
      const fusedBridgeEastM = farthest.eastM - start.eastM;
      const fusedBridgeNorthM = farthest.northM - start.northM;
      const gpsBridgeDistanceM = Math.hypot(gpsBridgeEastM, gpsBridgeNorthM);
      const bridgeScale = gpsBridgeDistanceM > 1e-6
        ? Math.hypot(fusedBridgeEastM, fusedBridgeNorthM) / gpsBridgeDistanceM
        : 0;
      const bridgeHeadingDelta = Math.atan2(fusedBridgeNorthM, fusedBridgeEastM) -
        Math.atan2(gpsBridgeNorthM, gpsBridgeEastM);
      const bridgeCos = Math.cos(bridgeHeadingDelta);
      const bridgeSin = Math.sin(bridgeHeadingDelta);
      for(let index = transitionIndex + 1; index < rawPoints.length; index++){
        const point = rawPoints[index];
        if(index > correctionEndIndex){
          point.eastM = point.gpsEastM;
          point.northM = point.gpsNorthM;
          point.positionSource = "GPS";
          continue;
        }
        const gpsDeltaEastM = point.gpsEastM - transitionPoint.gpsEastM;
        const gpsDeltaNorthM = point.gpsNorthM - transitionPoint.gpsNorthM;
        point.eastM = start.eastM + bridgeScale * (
          (gpsDeltaEastM * bridgeCos) - (gpsDeltaNorthM * bridgeSin)
        );
        point.northM = start.northM + bridgeScale * (
          (gpsDeltaEastM * bridgeSin) + (gpsDeltaNorthM * bridgeCos)
        );
        point.positionSource = "IMU_GPS_BLEND";
      }
    }
    // Returns the time at which the GPS takes over, or null when the data does not allow the correction.
    function applyReportGpsTrajectory(rawPoints, gps){
      const heading = findReportGpsHeading(gps);
      if(!heading) return null;
      const up = normalizeReportVector(
        sumReportLaunchUp(rawPoints, 1.5, 8) || [rawPoints[0].ax, rawPoints[0].ay, rawPoints[0].az]
      );
      const axes = up ? buildReportLevelAxes(up) : null;
      if(!axes) return null;
      integrateReportImuOffsets(rawPoints, axes);

      const transitionIndex = Math.min(rawPoints.length - 1, heading.firstMoved.fix.index);
      const transitionPoint = rawPoints[transitionIndex];
      const imuDistanceM = Math.hypot(transitionPoint.imuX, transitionPoint.imuY);
      if(!isFinite(imuDistanceM) || imuDistanceM < 1) return null;
      const estimate = createReportImuEstimate(transitionPoint, imuDistanceM, heading.farthest);
      for(let index = 0; index <= transitionIndex; index++){
        Object.assign(rawPoints[index], estimate(rawPoints[index]), {
          positionSource:index === 0 ? "GPS_ANCHOR" : "IMU_ESTIMATE"
        });
      }
      bridgeReportPathToGps(rawPoints, transitionIndex, estimate(transitionPoint), heading.farthest);
      return transitionPoint.elapsedSec - rawPoints[0].elapsedSec;
    }

    /* Sensor trajectory: attitude and acceleration from the IMU, height from the barometer. Absolute heading is
     * intentionally omitted. Every report uses the same launch-relative model-rocket frame, with or without GPS. */
    function createReportLaunchFrame(rawPoints){
      const firstAccel = rawPoints.find((point)=>
        isFinite(point.ax) && isFinite(point.ay) && isFinite(point.az) &&
        Math.hypot(point.ax, point.ay, point.az) > 0.1
      );
      const up = normalizeReportVector(sumReportLaunchUp(rawPoints, 1.2, 25)
        || (firstAccel ? [firstAccel.ax, firstAccel.ay, firstAccel.az] : [0, 0, 1]));
      const axes = up ? buildReportLevelAxes(up) : null;
      return axes
        ? {up, x:axes.x, z:axes.z, elapsedSec:rawPoints[0].elapsedSec, altitudeM:rawPoints[0].altitudeM}
        : null;
    }
    // Recorded phase, or one derived from the launch age and the smoothed height change.
    function readReportPointPhase(motion, point, rawVerticalSpeed, dt, launchAgeSec, speedLimit){
      motion.heightTrendMps += (
        clampLocal(rawVerticalSpeed, -speedLimit, speedLimit) - motion.heightTrendMps
      ) * (1 - Math.exp(-dt / 0.24));
      const recordedPhase = FLIGHT_PHASE_CODE_NAMES[point.flightPhaseCode];
      if(recordedPhase) return recordedPhase;
      if(launchAgeSec < 2.2) return FLIGHT_PHASES.POWERED_FLIGHT;
      return motion.heightTrendMps >= -0.5 ? FLIGHT_PHASES.COASTING : FLIGHT_PHASES.DESCENT;
    }
    function updateReportAcceleration(motion, frame, point, phaseName, accelNormG, dt, accelUpLimit){
      let accelX = 0;
      let accelZ = 0;
      let accelUp = 0;
      if(phaseName !== FLIGHT_PHASES.PRE_FLIGHT &&
         phaseName !== FLIGHT_PHASES.LANDED &&
         isFinite(accelNormG) && accelNormG >= 0.03 && accelNormG <= 25){
        const worldSpecificForceG = rotateReportVector(motion.quat, [point.ax, point.ay, point.az]);
        // The level axes are orthogonal to the launch gravity vector, so their projections are already gravity-free.
        accelX = dotReportVectors(worldSpecificForceG, frame.x) * GYRO_IMU_GRAVITY_MPS2;
        accelZ = dotReportVectors(worldSpecificForceG, frame.z) * GYRO_IMU_GRAVITY_MPS2;
        accelUp = (dotReportVectors(worldSpecificForceG, frame.up) - 1) * GYRO_IMU_GRAVITY_MPS2;
      }
      const accelMagnitude = Math.hypot(accelX, accelZ);
      if(accelMagnitude > GYRO_FUSION_ACCEL_CLAMP_MPS2){
        const accelScale = GYRO_FUSION_ACCEL_CLAMP_MPS2 / accelMagnitude;
        accelX *= accelScale;
        accelZ *= accelScale;
      }
      const dynamics = GYRO_LOCAL_PHASE_DYNAMICS[phaseName] || GYRO_LOCAL_PHASE_DYNAMICS.COASTING;
      const accelAlpha = 1 - Math.exp(-dt / dynamics.accelTau);
      motion.accelX += (accelX - motion.accelX) * accelAlpha;
      motion.accelZ += (accelZ - motion.accelZ) * accelAlpha;
      motion.accelUp += (clampLocal(accelUp, -accelUpLimit, accelUpLimit) - motion.accelUp) * accelAlpha;
    }
    // Burnout: a later phase was recorded, or the measured force stayed low for 0.12 s.
    function updateReportBurnout(motion, phaseName, accelNormG, launchAgeSec, dt){
      if(
        phaseName === FLIGHT_PHASES.COASTING ||
        phaseName === FLIGHT_PHASES.DESCENT ||
        phaseName === FLIGHT_PHASES.LANDED
      ){
        motion.burnout = true;
      }else if(!motion.burnout && launchAgeSec >= 0.25){
        if(isFinite(accelNormG) && accelNormG < 1.15){
          motion.lowThrustSec += dt;
          if(motion.lowThrustSec >= 0.12) motion.burnout = true;
        }else{
          motion.lowThrustSec = 0;
        }
      }
    }
    // Moves the vehicle by one sample and returns the allowed distance from the launch point.
    function moveReportVehicle(motion, frame, apogee, step){
      const {point, index, phaseName, launchAgeSec, dt} = step;
      const heightM = Math.max(0, point.altitudeM - frame.altitudeM);
      const horizontalAcceptance = phaseName === FLIGHT_PHASES.POWERED_FLIGHT
        ? getModelRocketLaunchHorizontalAcceptance(launchAgeSec, heightM)
        : 1;
      if(phaseName === FLIGHT_PHASES.LANDED){
        motion.velocityX = 0;
        motion.velocityZ = 0;
        motion.verticalSpeedMps = 0;
      }else{
        motion.verticalSpeedMps = updateReportVerticalSpeedMps(
          motion.verticalSpeedMps,
          motion.accelUp,
          step.baroSpeedMps,
          dt,
          {
            powered:!motion.burnout && phaseName === FLIGHT_PHASES.POWERED_FLIGHT,
            coastingAscent:motion.burnout,
            established:launchAgeSec >= 0.45,
            currentAltitudeM:point.altitudeM,
            apogeeAltitudeM:apogee.altitudeM,
            hasFutureApogee:index < apogee.index
          }
        );
      }
      const rocketAxis = normalizeReportVector(rotateReportVector(motion.quat, frame.up)) || frame.up;
      const horizontalRangeLimitM = getModelRocketHorizontalRangeLimitM({
        phase:phaseName,
        altitudeM:heightM,
        apogeeAltitudeM:Math.max(0, apogee.altitudeM - frame.altitudeM),
        timeSinceApogeeSec:index > apogee.index ? Math.max(0, point.elapsedSec - apogee.elapsedSec) : 0,
        gpsRangeEnvelopeM:point.gpsRangeEnvelopeM,
        gpsAccuracyM:point.gpsAccuracyM
      });
      const moved = updateModelRocketHorizontalMotion(motion, {
        dtSec:dt,
        phase:phaseName,
        verticalSpeedMps:motion.verticalSpeedMps,
        axisX:dotReportVectors(rocketAxis, frame.x),
        axisZ:dotReportVectors(rocketAxis, frame.z),
        axisUp:dotReportVectors(rocketAxis, frame.up),
        accelX:motion.accelX,
        accelZ:motion.accelZ,
        horizontalAcceptance,
        horizontalRangeLimitM,
        horizontalRangeTargetM:point.gpsRangeEnvelopeM,
        rangeCorrectionAlpha:1 - Math.exp(-dt / 0.9),
        anchorX:0,
        anchorZ:0
      });
      motion.velocityX = moved.velocityX;
      motion.velocityZ = moved.velocityZ;
      motion.positionX = moved.positionX;
      motion.positionZ = moved.positionZ;
      return horizontalRangeLimitM;
    }
    // Writes the position and speeds into every point; false when no launch direction can be found.
    function integrateReportSensorTrajectory(rawPoints, verticalSpeeds, apogee){
      const frame = createReportLaunchFrame(rawPoints);
      if(!frame) return false;
      const motion = {
        quat:[1, 0, 0, 0],
        accelX:0, accelZ:0, accelUp:0,
        velocityX:0, velocityZ:0, positionX:0, positionZ:0,
        heightTrendMps:0, verticalSpeedMps:0,
        burnout:false, lowThrustSec:0
      };
      Object.assign(rawPoints[0], {
        eastM:0, northM:0, positionSource:"IMU_LOCAL", horizontalSpeedMps:0, verticalSpeedMps:0
      });
      const apogeePoint = Object.assign({elapsedSec:rawPoints[apogee.index].elapsedSec}, apogee);
      const limits = getReportSpeedLimits(apogee.altitudeM);
      for(let index = 1; index < rawPoints.length; index++){
        const point = rawPoints[index];
        const previous = rawPoints[index - 1];
        const launchAgeSec = Math.max(0, point.elapsedSec - frame.elapsedSec);
        const accelNormG = Math.hypot(point.ax, point.ay, point.az);
        const rawVerticalSpeed = (point.altitudeM - previous.altitudeM) / Math.max(0.001, point.elapsedSec - previous.elapsedSec);
        const baroSpeedMps = Number(verticalSpeeds[point.sourceIndex]);
        forReportSteps(point, previous, (dt)=>{
          motion.quat = stepReportAttitude(motion.quat, point, dt);
          const phaseName = readReportPointPhase(motion, point, rawVerticalSpeed, dt, launchAgeSec, limits.speed);
          updateReportAcceleration(motion, frame, point, phaseName, accelNormG, dt, limits.accel);
          updateReportBurnout(motion, phaseName, accelNormG, launchAgeSec, dt);
          if(phaseName === FLIGHT_PHASES.PRE_FLIGHT){
            motion.velocityX = 0;
            motion.velocityZ = 0;
            motion.verticalSpeedMps = 0;
            point.horizontalRangeLimitM = NaN;
          }else{
            point.horizontalRangeLimitM = moveReportVehicle(motion, frame, apogeePoint, {
              point, index, phaseName, launchAgeSec, dt, baroSpeedMps
            });
          }
        });
        point.eastM = motion.positionX;
        point.northM = motion.positionZ;
        point.positionSource = "IMU_LOCAL";
        point.horizontalSpeedMps = Math.hypot(motion.velocityX, motion.velocityZ);
        point.verticalSpeedMps = motion.verticalSpeedMps;
      }
      return true;
    }

    function reconstructReportTrajectory({
      sourceRows, verticalSpeeds, rawPoints, baseLat, baseLon
    }){
      const gps = readReportGps(rawPoints, baseLat, baseLon);
      const apogee = findReportApogee(rawPoints);
      smoothReportVerticalSpeeds(rawPoints, verticalSpeeds, apogee);
      setReportGpsOffsets(rawPoints, gps);
      let positionMode = "VERTICAL_ONLY";
      let imuAssistEndElapsedSec = null;
      if(REPORT_GPS_TRAJECTORY_ENABLED && gps.available && gps.fixes.length >= 2){
        applyReportGpsSpeeds(rawPoints, gps);
        if(GYRO_ABSOLUTE_TRAJECTORY_ENABLED && rawPoints.length > 20){
          imuAssistEndElapsedSec = applyReportGpsTrajectory(rawPoints, gps);
          if(imuAssistEndElapsedSec != null) positionMode = "IMU_GPS_FUSION";
        }
      }
      if(positionMode !== "IMU_GPS_FUSION" && rawPoints.length > 1 && integrateReportSensorTrajectory(rawPoints, verticalSpeeds, apogee)){
        positionMode = "IMU_LOCAL";
        imuAssistEndElapsedSec = null;
      }
      // Older BIN records do not contain an explicit scalar-speed field.
      // Combine the filtered horizontal inertial velocity with a vertical
      // complementary filter: acceleration supplies fast response, while the
      // short-window barometric slope removes integration drift. Differentiating the
      // reconstructed positions here would amplify trajectory corrections
      // and GPS jitter into non-physical speed spikes.
      const rawTrajectorySpeedMps = buildTrajectoryScalarSpeedSeries(
        rawPoints,
        verticalSpeeds
      );
      const trajectorySpeedMps = new Array(sourceRows.length).fill(NaN);
      rawPoints.forEach((point, index)=>{
        trajectorySpeedMps[point.sourceIndex] = rawTrajectorySpeedMps[index];
      });
      return {gpsAvailable:gps.available, positionMode, imuAssistEndElapsedSec, rawTrajectorySpeedMps, trajectorySpeedMps};
    }

    function drawReportTrajectoryImage({
      launchTimeIso, gpsAvailable, positionMode, stageSeparationEvent, ejectionEvent,
      trajectoryStartElapsedSec, stageSeparationTPlusSec, ejectionTPlusSec, points, width,
      height, ctx
    }){
      let minE = Infinity, maxE = -Infinity;
      let minN = Infinity, maxN = -Infinity;
      let minA = Infinity, maxA = -Infinity;
      let apogeeIndex = 0;
      points.forEach((point, index)=>{
        minE = Math.min(minE, point.eastM); maxE = Math.max(maxE, point.eastM);
        minN = Math.min(minN, point.northM); maxN = Math.max(maxN, point.northM);
        if(point.altitudeM > maxA){ maxA = point.altitudeM; apogeeIndex = index; }
        minA = Math.min(minA, point.altitudeM);
      });
      const centerE = (minE + maxE) * 0.5;
      const centerN = (minN + maxN) * 0.5;
      const baseA = Math.min(0, minA);
      const horizontalSpan = Math.max(2, maxE - minE, maxN - minN);
      const altitudeSpan = Math.max(1, maxA - baseA);
      // The grid is a reference ground plane, not the measured range bounds.
      // Keeping it tight to a nearly vertical trajectory makes the pad look
      // like a tiny postage stamp when all axes use the correct metric scale.
      // Expand only the grid footprint; trajectory coordinates and projection
      // scale remain physically unchanged.
      const groundHalf = Math.max(
        horizontalSpan * 0.68,
        altitudeSpan * 0.38
      );
      let covarianceEE = 0;
      let covarianceNN = 0;
      let covarianceEN = 0;
      points.forEach((point)=>{
        const de = point.eastM - centerE;
        const dn = point.northM - centerN;
        covarianceEE += de * de;
        covarianceNN += dn * dn;
        covarianceEN += de * dn;
      });
      const principalHeading = 0.5 * Math.atan2(
        2 * covarianceEN,
        covarianceEE - covarianceNN
      );
      // Keep the dominant horizontal motion almost perpendicular to the view.
      // A small depth offset preserves the 3D shape without hiding the path.
      const yaw = -principalHeading - (11 * DEG_TO_RAD);
      const cosYaw = Math.cos(yaw);
      const sinYaw = Math.sin(yaw);
      const metricProjectionScale = getMetricTrajectoryProjectionScale(
        horizontalSpan,
        altitudeSpan
      );
      const horizontalScale = metricProjectionScale;
      const altitudeScale = metricProjectionScale;
      const project = (eastM, northM, altitudeM)=>{
        const dx = eastM - centerE;
        const dy = northM - centerN;
        const rotatedX = (dx * cosYaw) - (dy * sinYaw);
        const depth = (dx * sinYaw) + (dy * cosYaw);
        return {
          x:(width * 0.5) + (rotatedX * horizontalScale),
          y:730 - ((altitudeM - baseA) * altitudeScale) - (depth * horizontalScale * 0.20)
        };
      };

      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, 0, width, height);
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, "#eef6ff");
      bg.addColorStop(0.56, "#f8fafc");
      bg.addColorStop(1, "#eef2f7");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = "#0f172a";
      ctx.font = "700 34px Arial, sans-serif";
      ctx.fillText("3D FLIGHT TRAJECTORY", 58, 64);
      ctx.fillStyle = "#64748b";
      ctx.font = "500 18px Arial, sans-serif";
      ctx.fillText(
        positionMode === "IMU_LOCAL"
          ? "MODEL-CONSTRAINED LOCAL TRAJECTORY / GPS SHAPE EXCLUDED · RANGE GUARDED"
          : (positionMode === "IMU_GPS_FUSION"
            ? "IMU-ASSISTED EAST / NORTH + GPS / BAROMETRIC ALTITUDE"
            : (gpsAvailable ? "GPS EAST / NORTH / BAROMETRIC ALTITUDE" : "GPS UNAVAILABLE / VERTICAL PROFILE")),
        60,
        94
      );
      const flightTimeText = String(launchTimeIso || "").trim();
      if(flightTimeText){
        ctx.textAlign = "right";
        ctx.fillText("LAUNCH  " + flightTimeText, width - 60, 94);
        ctx.textAlign = "left";
      }

      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(100,116,139,0.28)";
      for(let i = 0; i <= 8; i++){
        const u = -groundHalf + ((groundHalf * 2 * i) / 8);
        const a0 = project(centerE - groundHalf, centerN + u, baseA);
        const a1 = project(centerE + groundHalf, centerN + u, baseA);
        const b0 = project(centerE + u, centerN - groundHalf, baseA);
        const b1 = project(centerE + u, centerN + groundHalf, baseA);
        ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(b0.x, b0.y); ctx.lineTo(b1.x, b1.y); ctx.stroke();
      }

      const launchPoint = points[0];
      const origin = project(launchPoint.eastM, launchPoint.northM, baseA);
      const axisLength = groundHalf * 0.72;
      const eastAxis = project(launchPoint.eastM + axisLength, launchPoint.northM, baseA);
      const northAxis = project(launchPoint.eastM, launchPoint.northM + axisLength, baseA);
      const altAxis = project(launchPoint.eastM, launchPoint.northM, maxA);
      const drawAxis = (end, color, label)=>{
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(origin.x, origin.y); ctx.lineTo(end.x, end.y); ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = "700 17px Arial, sans-serif";
        ctx.fillText(label, end.x + 8, end.y - 8);
      };
      drawAxis(eastAxis, "#0ea5e9", positionMode === "IMU_LOCAL" ? "LOCAL X" : "E");
      drawAxis(northAxis, "#10b981", positionMode === "IMU_LOCAL" ? "LOCAL Z" : "N");
      drawAxis(altAxis, "#f59e0b", "ALT");

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(255,255,255,0.94)";
      ctx.lineWidth = 11;
      ctx.shadowColor = "rgba(15,23,42,0.28)";
      ctx.shadowBlur = 9;
      ctx.beginPath();
      points.forEach((point, index)=>{
        const projected = project(point.eastM, point.northM, point.altitudeM);
        if(index === 0) ctx.moveTo(projected.x, projected.y);
        else ctx.lineTo(projected.x, projected.y);
      });
      ctx.stroke();
      ctx.shadowBlur = 3;
      for(let index = 1; index < points.length; index++){
        const prev = project(points[index - 1].eastM, points[index - 1].northM, points[index - 1].altitudeM);
        const current = project(points[index].eastM, points[index].northM, points[index].altitudeM);
        const altitudeRatio = Math.max(0, Math.min(1, (points[index].altitudeM - minA) / Math.max(1e-6, maxA - minA)));
        const hue = 205 - (165 * altitudeRatio);
        ctx.strokeStyle = "hsl(" + hue.toFixed(1) + " 88% 48%)";
        ctx.lineWidth = 6;
        if(points[index].positionSource === "IMU_LOCAL") ctx.setLineDash([]);
        else if(points[index].positionSource === "IMU_ESTIMATE") ctx.setLineDash([10, 7]);
        else if(points[index].positionSource === "IMU_GPS_BLEND") ctx.setLineDash([4, 4]);
        else ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(current.x, current.y); ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();

      const drawMarker = (point, color, label, alignRight, labelOffsetY)=>{
        const p = project(point.eastM, point.northM, point.altitudeM);
        ctx.fillStyle = "#ffffff";
        ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 5;
        ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "#0f172a";
        ctx.font = "700 16px Arial, sans-serif";
        ctx.textAlign = alignRight ? "right" : "left";
        ctx.fillText(label, p.x + (alignRight ? -14 : 14), p.y + (isFinite(labelOffsetY) ? labelOffsetY : -14));
        ctx.textAlign = "left";
      };
      drawMarker(points[0], "#10b981", "LAUNCH", false);
      const apogeeTPlusSec = Math.max(
        0,
        points[apogeeIndex].elapsedSec - trajectoryStartElapsedSec
      );
      const endPoint = points[points.length - 1];
      drawMarker(
        points[apogeeIndex],
        "#f59e0b",
        "APOGEE  " + maxA.toFixed(1) + " m · T+" + apogeeTPlusSec.toFixed(3) + " s",
        false
      );
      drawMarker(
        endPoint,
        "#ef4444",
        "END  " + endPoint.altitudeM.toFixed(1) + " m",
        true
      );
      if(stageSeparationEvent && isFinite(stageSeparationTPlusSec)){
        const inferredSuffix = stageSeparationEvent.inferred ? " · EST" : "";
        const projected = project(
          stageSeparationEvent.point.eastM,
          stageSeparationEvent.point.northM,
          stageSeparationEvent.point.altitudeM
        );
        drawMarker(
          stageSeparationEvent.point,
          "#2563eb",
          (isSingleStageMission() ? "DROGUE EJECTION  T+" : "STAGE SEP  T+") + stageSeparationTPlusSec.toFixed(3) + " s · " +
            stageSeparationEvent.point.altitudeM.toFixed(1) + " m" + inferredSuffix,
          projected.x > width * 0.72,
          -18
        );
      }
      if(ejectionEvent && isFinite(ejectionTPlusSec)){
        const projected = project(
          ejectionEvent.point.eastM,
          ejectionEvent.point.northM,
          ejectionEvent.point.altitudeM
        );
        drawMarker(
          ejectionEvent.point,
          "#7c3aed",
          (isSingleStageMission() ? "MAIN EJECTION  T+" : "EJECTION  T+") + ejectionTPlusSec.toFixed(3) + " s · " +
            ejectionEvent.point.altitudeM.toFixed(1) + " m",
          projected.x > width * 0.72,
          28
        );
      }

      ctx.fillStyle = "#334155";
      ctx.font = "600 17px Arial, sans-serif";
      ctx.fillText((positionMode === "IMU_LOCAL" ? "X span  " : "E span  ") + (maxE - minE).toFixed(1) + " m", 60, 820);
      ctx.fillText((positionMode === "IMU_LOCAL" ? "Z span  " : "N span  ") + (maxN - minN).toFixed(1) + " m", 260, 820);
      ctx.fillText("ALT max  " + maxA.toFixed(1) + " m", 460, 820);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 15px Arial, sans-serif";
      ctx.fillText(
        positionMode === "IMU_LOCAL"
          ? "Local X/Z use model dynamics; GPS constrains range only, never path shape or heading. Axes share one metric scale."
          : (positionMode === "IMU_GPS_FUSION"
            ? "Dashed: IMU estimate · dotted: IMU/GPS blend · solid: GPS. Axes are independently scaled."
            : "GPS fixes are time-interpolated. Axes are scaled for readability. Source: TRAJECTORY_3D sheet."),
        60,
        855
      );
    }

    function buildFlightTelemetryChartImages(timeValuesSec, chartDefinitions, launchTimeIso){
      if(typeof document === "undefined") return [];
      const times = Array.isArray(timeValuesSec)
        ? timeValuesSec.map((value)=>Number(value))
        : [];
      const definitions = Array.isArray(chartDefinitions) ? chartDefinitions : [];
      if(times.length < 2 || !definitions.length) return [];

      const width = 1400;
      const height = 900;
      const plot = {left:118, top:174, right:1332, bottom:744};
      const plotWidth = plot.right - plot.left;
      const plotHeight = plot.bottom - plot.top;
      const finiteTimes = times.filter((value)=>isFinite(value));
      if(finiteTimes.length < 2) return [];
      const xMin = Math.min(...finiteTimes);
      let xMax = Math.max(...finiteTimes);
      if(!(xMax > xMin)) xMax = xMin + 1;
      const xSpan = xMax - xMin;

      const hexToRgba = (hex, alpha)=>{
        const normalized = String(hex || "#3b82f6").replace(/^#/, "");
        const value = parseInt(normalized.length === 3
          ? normalized.split("").map((char)=>char + char).join("")
          : normalized, 16);
        const red = (value >> 16) & 255;
        const green = (value >> 8) & 255;
        const blue = value & 255;
        return "rgba(" + red + "," + green + "," + blue + "," + alpha + ")";
      };
      const sampleNumber = (value)=>
        value === "" || value == null ? NaN : Number(value);
      const formatTick = (value, span)=>{
        const magnitude = Math.abs(span);
        const digits = magnitude < 2 ? 2 : (magnitude < 20 ? 1 : 0);
        return Number(value).toFixed(digits).replace(/\.0+$/, "");
      };
      const niceAxis = (minimum, maximum)=>{
        let minValue = Number(minimum);
        let maxValue = Number(maximum);
        if(!isFinite(minValue) || !isFinite(maxValue)) return {min:0, max:1, step:0.2};
        if(maxValue < minValue){ const swap = minValue; minValue = maxValue; maxValue = swap; }
        if(maxValue === minValue){
          const padding = Math.max(1, Math.abs(maxValue) * 0.12);
          minValue -= padding;
          maxValue += padding;
        }
        const rawStep = (maxValue - minValue) / 6;
        const power = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, rawStep))));
        const fraction = rawStep / power;
        const niceFraction = fraction <= 1 ? 1 : (fraction <= 2 ? 2 : (fraction <= 5 ? 5 : 10));
        const step = niceFraction * power;
        return {
          min:Math.floor(minValue / step) * step,
          max:Math.ceil(maxValue / step) * step,
          step
        };
      };
      const buildSegments = (values, transformValue)=>{
        const stride = Math.max(1, Math.ceil(times.length / 1800));
        const segments = [];
        let segment = [];
        for(let index = 0; index < times.length; index++){
          if(index !== times.length - 1 && index % stride !== 0) continue;
          const time = times[index];
          const rawValue = sampleNumber(values[index]);
          const value = transformValue ? transformValue(rawValue) : rawValue;
          if(!isFinite(time) || !isFinite(value)){
            if(segment.length > 1) segments.push(segment);
            segment = [];
            continue;
          }
          segment.push({time, value});
        }
        if(segment.length > 1) segments.push(segment);
        return segments;
      };

      return definitions.map((definition, definitionIndex)=>{
        const sourceSeries = Array.isArray(definition && definition.series)
          ? definition.series.filter((series)=>series && Array.isArray(series.values))
          : [];
        if(!sourceSeries.length) return null;
        const normalizeSeries = !!definition.normalizeSeries;
        const series = sourceSeries.map((entry)=>{
          const finiteValues = entry.values.map(sampleNumber).filter((value)=>isFinite(value));
          const sourceMin = finiteValues.length ? Math.min(...finiteValues) : 0;
          const sourceMax = finiteValues.length ? Math.max(...finiteValues) : 1;
          const sourceSpan = Math.max(1e-9, sourceMax - sourceMin);
          return Object.assign({}, entry, {sourceMin, sourceMax, sourceSpan});
        });
        const renderedValues = [];
        series.forEach((entry)=>{
          entry.values.forEach((rawValue)=>{
            const value = sampleNumber(rawValue);
            if(!isFinite(value)) return;
            renderedValues.push(normalizeSeries
              ? ((value - entry.sourceMin) / entry.sourceSpan) * 100
              : value);
          });
        });
        if(!renderedValues.length) return null;
        const requestedMin = Number(definition.yMin);
        const requestedMax = Number(definition.yMax);
        const axis = normalizeSeries
          ? {min:0, max:100, step:20}
          : niceAxis(
            isFinite(requestedMin) ? requestedMin : Math.min(...renderedValues),
            isFinite(requestedMax) ? requestedMax : Math.max(...renderedValues)
          );
        const ySpan = Math.max(1e-9, axis.max - axis.min);
        const mapX = (time)=>plot.left + (((time - xMin) / xSpan) * plotWidth);
        const mapY = (value)=>plot.bottom - (((value - axis.min) / ySpan) * plotHeight);

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if(!ctx) return null;

        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(0, 0, width, height);
        const background = ctx.createLinearGradient(0, 0, 0, height);
        background.addColorStop(0, "#eef6ff");
        background.addColorStop(0.58, "#f8fafc");
        background.addColorStop(1, "#eef2f7");
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, width, height);

        ctx.fillStyle = "#0f172a";
        ctx.font = "700 34px Arial, sans-serif";
        ctx.fillText(String(definition.title || ("FLIGHT CHART " + (definitionIndex + 1))), 58, 64);
        ctx.fillStyle = "#64748b";
        ctx.font = "500 18px Arial, sans-serif";
        ctx.fillText(String(definition.subtitle || "FLIGHT TELEMETRY · TIME SERIES"), 60, 94);
        const launchText = String(launchTimeIso || "").trim();
        if(launchText){
          ctx.textAlign = "right";
          ctx.fillText("LAUNCH  " + launchText, width - 60, 94);
          ctx.textAlign = "left";
        }

        ctx.fillStyle = "rgba(255,255,255,0.62)";
        ctx.fillRect(plot.left, plot.top, plotWidth, plotHeight);
        ctx.strokeStyle = "rgba(148,163,184,0.44)";
        ctx.lineWidth = 1;
        ctx.strokeRect(plot.left, plot.top, plotWidth, plotHeight);

        ctx.font = "500 15px Arial, sans-serif";
        ctx.textBaseline = "middle";
        for(let tick = 0; tick <= 6; tick++){
          const value = axis.min + ((axis.max - axis.min) * tick / 6);
          const y = mapY(value);
          ctx.strokeStyle = "rgba(148,163,184,0.28)";
          ctx.beginPath(); ctx.moveTo(plot.left, y); ctx.lineTo(plot.right, y); ctx.stroke();
          ctx.fillStyle = "#64748b";
          ctx.textAlign = "right";
          ctx.fillText(formatTick(value, ySpan), plot.left - 14, y);
        }
        for(let tick = 0; tick <= 8; tick++){
          const time = xMin + (xSpan * tick / 8);
          const x = mapX(time);
          ctx.strokeStyle = "rgba(148,163,184,0.18)";
          ctx.beginPath(); ctx.moveTo(x, plot.top); ctx.lineTo(x, plot.bottom); ctx.stroke();
          ctx.fillStyle = "#64748b";
          ctx.textAlign = "center";
          ctx.fillText(formatTick(time, xSpan), x, plot.bottom + 28);
        }
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = "#475569";
        ctx.font = "600 16px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("FLIGHT TIME (s)", (plot.left + plot.right) * 0.5, plot.bottom + 60);
        ctx.save();
        ctx.translate(34, (plot.top + plot.bottom) * 0.5);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(definition.axisYTitle || "VALUE"), 0, 0);
        ctx.restore();
        ctx.textAlign = "left";

        // Each line is drawn twice on the same path: a white halo first, then the series color.
        const strokeSegments = (segments)=>segments.forEach((segment)=>{
          ctx.beginPath();
          segment.forEach((point, index)=>{
            const x = mapX(point.time), y = mapY(point.value);
            if(index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
          ctx.stroke();
        });
        series.forEach((entry)=>{
          const transformValue = normalizeSeries
            ? (value)=>((value - entry.sourceMin) / entry.sourceSpan) * 100
            : null;
          const segments = buildSegments(entry.values, transformValue);
          const color = String(entry.color || "#3b82f6");
          if(series.length === 1){
            const baseline = mapY(axis.min <= 0 && axis.max >= 0 ? 0 : axis.min);
            const fill = ctx.createLinearGradient(0, plot.top, 0, plot.bottom);
            fill.addColorStop(0, hexToRgba(color, 0.28));
            fill.addColorStop(1, hexToRgba(color, 0.02));
            ctx.fillStyle = fill;
            segments.forEach((segment)=>{
              ctx.beginPath();
              ctx.moveTo(mapX(segment[0].time), baseline);
              segment.forEach((point)=>ctx.lineTo(mapX(point.time), mapY(point.value)));
              ctx.lineTo(mapX(segment[segment.length - 1].time), baseline);
              ctx.closePath();
              ctx.fill();
            });
          }
          ctx.save();
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.strokeStyle = "rgba(255,255,255,0.92)";
          ctx.lineWidth = series.length === 1 ? 10 : 8;
          ctx.shadowColor = "rgba(15,23,42,0.20)";
          ctx.shadowBlur = 7;
          strokeSegments(segments);
          ctx.shadowBlur = 0;
          ctx.strokeStyle = color;
          ctx.lineWidth = series.length === 1 ? 5.5 : 4.5;
          if(entry.dashed) ctx.setLineDash([12, 8]);
          strokeSegments(segments);
          ctx.restore();
        });

        ctx.font = "600 16px Arial, sans-serif";
        ctx.fillStyle = "#334155";
        if(series.length === 1){
          const entry = series[0];
          const unit = String(definition.summaryUnit || "");
          ctx.fillText("MAX  " + formatTick(entry.sourceMax, entry.sourceSpan) + unit, 60, 824);
          ctx.fillText("MIN  " + formatTick(entry.sourceMin, entry.sourceSpan) + unit, 270, 824);
          ctx.fillText("DURATION  " + xSpan.toFixed(1) + " s", 480, 824);
        }else{
          let legendX = 60;
          series.forEach((entry)=>{
            ctx.strokeStyle = String(entry.color || "#3b82f6");
            ctx.lineWidth = 5;
            ctx.beginPath(); ctx.moveTo(legendX, 820); ctx.lineTo(legendX + 32, 820); ctx.stroke();
            ctx.fillStyle = "#334155";
            const label = String(entry.label || "SERIES");
            ctx.fillText(label, legendX + 42, 826);
            legendX += 62 + ctx.measureText(label).width;
          });
        }
        ctx.fillStyle = "#94a3b8";
        ctx.font = "500 15px Arial, sans-serif";
        ctx.fillText(
          normalizeSeries
            ? "Each series is normalized independently to 0–100 for shape comparison. Source values remain unchanged in FLIGHT_RECORD."
            : String(definition.note || "Source: FLIGHT_RECORD · Missing samples are shown as gaps."),
          60,
          860
        );

        return {
          name:String(definition.title || ("Flight Chart " + (definitionIndex + 1))),
          pngBytes:canvasPngBytes(canvas)
        };
      }).filter((entry)=>entry && entry.pngBytes instanceof Uint8Array && entry.pngBytes.length > 0);
    }
    function formatEngNumber(value, digits){
      if(!isFinite(value)) return "0";
      const fixed = Number(value).toFixed(digits);
      return fixed.replace(/\.?0+$/,"");
    }
    function buildEngText(rows, meta, options){
      const valueDigits = normalizeDecimalDigits(options && options.valueDigits, 3);
      const rawName = (meta.name || "ALTIS_MOTOR").trim() || "ALTIS_MOTOR";
      const rawVendor = (meta.vendor || "ALTIS").trim() || "ALTIS";
      const name = rawName.replace(/\s+/g, "_");
      const vendor = rawVendor.replace(/\s+/g, "_");
      const header = [
        name,
        formatEngNumber(meta.diameterMm, 0),
        formatEngNumber(meta.lengthMm, 0),
        formatEngNumber(meta.delaySec, valueDigits),
        formatEngNumber(meta.propMassKg, valueDigits),
        formatEngNumber(meta.totalMassKg, valueDigits),
        vendor
      ].join(" ");
      const lines = [header];
      for(const row of rows){
        lines.push(formatEngNumber(row[0], 4) + " " + formatEngNumber(row[1], valueDigits));
      }
      return lines.join("\n") + "\n";
    }

    // Command routing is implemented in scripts/flash7-command.js.

    function updateNumValue(el, numText, unitText) {
      if (!el) return;
      let numSpan = el.querySelector('.num');
      let unitSpan = el.querySelector('.unit');
      if (numSpan) {
        numSpan.textContent = numText;
        if (unitSpan && unitText != null) unitSpan.textContent = unitText;
      } else {
        let html = `<span class="num">${numText}</span>`;
        if (unitText != null) html += `<span class="unit">${unitText}</span>`;
        el.innerHTML = html;
      }
    }

    function resetReportExported(){
      reportExportedOnce = false;
    }
    function markReportExported(){
      reportExportedOnce = true;
      updateExportGuardUi();
    }

    // A number for a spreadsheet cell, or an empty cell when there is no usable value.
    function numberOrBlank(value, digits){
      if(value == null || !isFinite(Number(value))) return "";
      return digits == null ? Number(value) : Number(Number(value).toFixed(digits));
    }
    function rowFiniteOrNaN(value){
      if(value == null) return NaN;
      const n = Number(value);
      return isFinite(n) ? n : NaN;
    }
    function reportGpsCells(row){
      return [numberOrBlank(row.gps_lat, 7), numberOrBlank(row.gps_lon, 7), numberOrBlank(row.gps_alt, 2)];
    }
    function reportMotionCells(row){
      return ["ax", "ay", "az", "gx", "gy", "gz"].map((key)=>numberOrBlank(row[key], 3));
    }
    function calcReportAxisUnit(min, max, targetTicks){
      if(!isFinite(min) || !isFinite(max)) return null;
      const range = max - min;
      if(!(range > 0)) return null;
      const rough = range / targetTicks;
      const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
      const n = rough / pow10;
      return (n <= 1 ? 1 : (n <= 2 ? 2 : (n <= 5 ? 5 : 10))) * pow10;
    }
    // Minimum, maximum and average of one report column.
    function createReportRange(){
      return {
        min:Infinity,
        max:-Infinity,
        sum:0,
        count:0,
        add(value){
          if(!isFinite(value)) return;
          if(value < this.min) this.min = value;
          if(value > this.max) this.max = value;
          this.sum += value;
          this.count += 1;
        },
        average(){ return this.count > 0 ? this.sum / this.count : null; },
        maximum(){ return isFinite(this.max) ? this.max : null; }
      };
    }
    function reportRangeAxis(range){
      const unit = calcReportAxisUnit(range.min, range.max, 6);
      if(!isFinite(range.min) || !isFinite(range.max)) return {unit, min:null, max:null};
      const step = unit || 1;
      return {
        unit,
        min:(range.min >= 0) ? 0 : Math.floor(range.min / step) * step,
        max:Math.ceil(range.max / step) * step
      };
    }
    // Follows the time column so that the axis labels can be spaced evenly.
    function createReportTimeAxis(){
      let last = null;
      let deltaSum = 0;
      let deltaCount = 0;
      return {
        max:null,
        add(sec){
          const delta = last != null ? sec - last : 0;
          if(isFinite(delta) && delta > 0){
            deltaSum += delta;
            deltaCount += 1;
          }
          last = sec;
          if(this.max == null || sec > this.max) this.max = sec;
        },
        tickSkip(labelIntervalSec){
          const average = deltaCount > 0 ? deltaSum / deltaCount : null;
          return (average && isFinite(average) && average > 0)
            ? Math.max(1, Math.round(labelIntervalSec / average))
            : 1;
        }
      };
    }
    function labelReportTimeAxis(rows, labelColumn, tickSkip, labelIntervalSec){
      let lastLabelX = null;
      for(let i = 1; i < rows.length; i++){
        const x = Number(rows[i][0]);
        const onTick = ((i - 1) % tickSkip) === 0 || i === (rows.length - 1);
        const tooClose = lastLabelX != null && Math.abs(x - lastLabelX) < (labelIntervalSec * 0.5);
        if(!isFinite(x) || !onTick || tooClose){
          rows[i][labelColumn] = "";
          continue;
        }
        rows[i][labelColumn] = Number(x.toFixed(1));
        lastLabelX = x;
      }
    }

    function buildReportAltitudeSeries(rows){
      let gpsAltitudeBase = null;
      const timeMs = rows.map((row, index)=>{
        if(row && row.elapsed != null && isFinite(Number(row.elapsed))) return Number(row.elapsed);
        const parsedMs = Date.parse(row && row.time);
        return isFinite(parsedMs) ? parsedMs : (index * 10);
      });
      const rawAltitudeM = rows.map((row)=>{
        const directAltitudeM = rowFiniteOrNaN(row && row.alt_m);
        if(isFinite(directAltitudeM)) return directAltitudeM;
        const gpsAltitudeM = rowFiniteOrNaN(row && row.gps_alt);
        if(!isFinite(gpsAltitudeM)) return NaN;
        if(gpsAltitudeBase == null) gpsAltitudeBase = gpsAltitudeM;
        return gpsAltitudeM - gpsAltitudeBase;
      });
      const altitudeM = buildPressureRobustAltitudeSeries(timeMs, rawAltitudeM);
      const speedOver = (windowMs)=>deriveAltitudeSpeedSeries(timeMs, altitudeM, windowMs).map((rateMps)=>{
        const rate = Number(rateMps);
        return isFinite(rate) ? rate : NaN;
      });
      return {rawAltitudeM, altitudeM, speedMps:speedOver(2400), fastSpeedMps:speedOver(600)};
    }

    function buildReportDescentSeries(rows, altitudeM, speedMps){
      let apogeeIndex = -1;
      let apogeeAltitudeM = -Infinity;
      altitudeM.forEach((value, index)=>{
        const altitude = Number(value);
        if(isFinite(altitude) && altitude > apogeeAltitudeM){
          apogeeAltitudeM = altitude;
          apogeeIndex = index;
        }
      });
      const afterApogee = (index)=>apogeeIndex >= 0 && index >= apogeeIndex;
      const descentWhere = (isDescent)=>speedMps.map((value, index)=>{
        const speed = Number(value);
        return isFinite(speed) && speed < 0 && isDescent(index) ? Math.abs(speed) : NaN;
      });
      const fastest = (values)=>values.reduce((maxValue, value)=>isFinite(value) ? Math.max(maxValue, value) : maxValue, 0);
      let descentSpeedMps = descentWhere((index)=>{
        const phaseCode = flightPhaseCodeFromExportRow(rows[index]);
        return phaseCode === 3 || (phaseCode < 0 && afterApogee(index));
      });
      let terminalSpeedMps = fastest(descentSpeedMps);
      if(!(terminalSpeedMps > 0)){
        descentSpeedMps = descentWhere(afterApogee);
        terminalSpeedMps = fastest(descentSpeedMps);
      }
      return {descentSpeedMps, terminalSpeedMps};
    }

    function buildReportActualSpeedSeries(rows, trajectory3d, usingReplayExport){
      return rows.map((row, index)=>{
        const recordedSpeedSource = String(row && row.actual_speed_source || "").trim().toUpperCase();
        const isTrusted = !usingReplayExport ||
          recordedSpeedSource === "IMPORTED" ||
          recordedSpeedSource === "SENSOR" ||
          recordedSpeedSource === "GPS";
        return selectReportScalarSpeedMps(
          isTrusted ? rowFiniteOrNaN(row && (row.actual_speed_mps ?? row.speed_mps)) : NaN,
          rowFiniteOrNaN(
            trajectory3d && Array.isArray(trajectory3d.actualSpeedMps)
              ? trajectory3d.actualSpeedMps[index]
              : NaN
          ),
          isTrusted
        );
      });
    }

    function buildAvionicsRawRow(row, cells){
      const phaseCode = flightPhaseCodeFromExportRow(row);
      const [ax, ay, az] = [row.ax, row.ay, row.az].map(rowFiniteOrNaN);
      const recordedAccelG = numberOrBlank(row.flight_accel_raw_g, 3);
      const transition = numberOrBlank(row.flight_transition_reason);
      const backupExecuted = numberOrBlank(row.backup_executed);
      return [
        row.time || "",
        dataOriginLabel(row.origin || currentDataOrigin),
        cells.pressure,
        ...reportGpsCells(row),
        numberOrBlank(cells.rawAltitudeM, 2),
        numberOrBlank(cells.altitudeM, 2),
        numberOrBlank(cells.speedMps, 2),
        numberOrBlank(cells.descentSpeedMps, 2),
        numberOrBlank(cells.terminalSpeedMps, 2),
        ...reportMotionCells(row),
        (row.lt ?? ""),
        numberOrBlank(row.elapsed, 0),
        (row.ct ?? ""),
        (row.sp ?? ""),
        (row.s ?? 0),
        (row.ic ?? 0),
        (row.r ?? 0),
        (row.st ?? 0),
        (row.td ?? 0),
        row.flight_phase || (phaseCode >= 0 ? FLIGHT_PHASE_CODE_NAMES[phaseCode] : ""),
        numberOrBlank(row.deployment_state),
        numberOrBlank(row.deployment_flags),
        recordedAccelG === "" ? numberOrBlank(Math.sqrt((ax * ax) + (ay * ay) + (az * az)), 3) : recordedAccelG,
        numberOrBlank(row.flight_accel_filtered_g, 3),
        numberOrBlank(row.flight_fast_vertical_speed_mps, 2),
        numberOrBlank(row.flight_display_vertical_speed_mps, 2),
        numberOrBlank(row.apogee_m, 2),
        numberOrBlank(row.coast_hold_ms),
        numberOrBlank(row.descent_hold_ms),
        transition === "" ? "" : (FLIGHT_TRANSITION_REASON_NAMES[transition] || ("REASON_" + transition)),
        numberOrBlank(row.flight_transition_at_ms),
        backupExecuted === "" ? (((Number(row.deployment_flags) || 0) & (1 << 2)) ? 1 : 0) : backupExecuted,
        ...(cells.power || [])
      ];
    }

    // The same six charts are drawn as pictures and described for the workbook.
    function buildAvionicsReportCharts(rows, axes, launchTimeIso){
      const altitude = {label:"ALTITUDE", color:"10B981", column:2};
      const speed = {label:"SPEED", color:"3B82F6", column:4};
      const acceleration = {label:"ACCELERATION", color:"F59E0B", column:3};
      const charts = [
        {title:"ALTITUDE PROFILE", subtitle:"PRESSURE-ROBUST BAROMETRIC ALTITUDE · FLIGHT TIME", axisYTitle:"ALTITUDE (m)", axis:axes.altitude, summaryUnit:" m", series:[altitude]},
        {title:"VEHICLE SPEED", subtitle:"MODEL-CONSTRAINED BARO + IMU SPEED", axisYTitle:"SPEED (m/s)", axis:axes.speed, summaryUnit:" m/s", series:[speed]},
        {title:"FLIGHT ACCELERATION", subtitle:"NET ACCELERATION · GRAVITY-REMOVED MAGNITUDE", axisYTitle:"NET ACCELERATION (g)", axis:axes.acceleration, summaryUnit:" g", series:[acceleration]},
        {title:"FLIGHT DYNAMICS", subtitle:"ALTITUDE / SPEED / ACCELERATION", axisYTitle:"VALUE", imageAxisYTitle:"NORMALIZED PROFILE (%)", axis:null, series:[altitude, speed, acceleration]},
        {title:"DESCENT PERFORMANCE", subtitle:"DESCENT SPEED / TERMINAL SPEED", axisYTitle:"DOWNWARD SPEED (m/s)", axis:axes.descent, series:[
          {label:"DESCENT SPEED", color:"0EA5E9", column:5},
          {label:"TERMINAL SPEED", color:"EF4444", column:6, dashed:true}
        ]},
        {title:"GYROSCOPE", subtitle:"ANGULAR VELOCITY · X / Y / Z", axisYTitle:"ANGULAR VELOCITY (dps)", axis:axes.gyro, series:[
          {label:"GYRO X", color:"EF4444", column:8},
          {label:"GYRO Y", color:"22C55E", column:9},
          {label:"GYRO Z", color:"3B82F6", column:10}
        ]}
      ];
      const dataRows = rows.slice(1);
      const images = buildFlightTelemetryChartImages(dataRows.map((row)=>row[0]), charts.map((chart)=>{
        const image = {
          title:chart.title,
          subtitle:chart.subtitle,
          axisYTitle:chart.imageAxisYTitle || chart.axisYTitle,
          series:chart.series.map((item)=>Object.assign(
            {label:item.label, color:"#" + item.color.toLowerCase(), values:dataRows.map((row)=>row[item.column])},
            item.dashed ? {dashed:true} : null
          ))
        };
        if(chart.summaryUnit) image.summaryUnit = chart.summaryUnit;
        if(chart.axis){
          image.yMin = chart.axis.min;
          image.yMax = chart.axis.max;
        }else{
          image.normalizeSeries = true;
        }
        return image;
      }), launchTimeIso);
      const sheetCharts = {};
      charts.forEach((chart, index)=>{
        sheetCharts["chart" + (index + 1)] = {
          title:chart.title,
          subtitle:chart.subtitle,
          axisYTitle:chart.axisYTitle,
          majorUnit:chart.axis ? chart.axis.unit : null,
          yMin:chart.axis ? chart.axis.min : null,
          yMax:chart.axis ? chart.axis.max : null,
          series:chart.series.map((item)=>{
            const col = String.fromCharCode(65 + item.column);
            return {col, nameCell:"FLIGHT_RECORD!$" + col + "$1", color:item.color};
          })
        };
      });
      return {images, sheetCharts};
    }

    function formatReportEventTPlus(value){
      return value != null && isFinite(Number(value))
        ? ("T+" + Number(value).toFixed(3) + "초")
        : "기록 없음";
    }
    function reportTestCountText(){
      return (el.missionTestCount && el.missionTestCount.value) ? el.missionTestCount.value.trim() : "-";
    }

    const REPORT_MIME = Object.freeze({
      xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      zip:"application/zip"
    });
    function formatReportDate(date, daySeparator, gap, timeSeparator){
      const pad = (value)=>String(value).padStart(2, "0");
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(pad).join(daySeparator) + gap +
        [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(timeSeparator);
    }
    function safeReportName(value){
      return String(value || "UNKNOWN").trim().replace(/\s+/g,"_").replace(/[^a-zA-Z0-9._-]/g,"");
    }
    // Rounds to the storage digits; missing values become the given text.
    function createReportMetric(digits, missingText){
      return (value)=>roundFixedNumber(value, digits) ?? missingText;
    }
    function finishReportExport({bytes, type, filename, logText, toastText}){
      downloadBlobAsFile(new Blob([bytes], {type}), filename);
      markReportExported();
      addLogLine(logText, "INFO");
      showToast(toastText, "success");
    }

    // The received data grows as long as the page is open: simulations, tests on the ground and flights one after another.
    // A flight begins with its countdown, or with ignition or lift-off when nothing was counted down. The time on the pad
    // before it belongs to it. A board that restarts in the air does not begin a new one.
    function splitRecordedFlights(rows){
      const flights = [];
      let flight = null, previousState = 0, previousPhase = -1;
      rows.forEach((row, index)=>{
        const state = Number(row.st) || 0, phase = flightPhaseCodeFromExportRow(row);
        const begins = (state === 1 && previousState !== 1) ||
          (state === 2 && previousState !== 1 && previousState !== 2) ||
          (phase === 1 && previousPhase === 0 && (flight?.landed || (!flight?.flown && state === 0 && previousState === 0)));
        if(!flight || row.source !== flight.source || (flight.launched && begins)){
          const padStart = flight && row.source === flight.source ? flight.lastActive + 1 : index;
          flight = {source:row.source, start:padStart, end:padStart, lastActive:index - 1, launched:false, flown:false, landed:false};
          flights.push(flight);
        }
        if(phase >= 1 && phase <= 3) flight.flown = true;
        if(flight.flown || state === 3) flight.launched = true;
        if(phase === 4) flight.landed = true;
        if(phase >= 1 || state > 0) flight.lastActive = index;
        flight.end = index + 1;
        previousState = state;
        previousPhase = phase;
      });
      return flights;
    }
    function selectRowsOfSource(rows, source){
      const own = rows.filter((row)=>row.source === source);
      return own.length ? own : rows.slice();
    }
    // The newest flight of the board, or of the simulation while that is running. The other one only when there is no such flight.
    function selectReportFlight(rows){
      const current = flightRecordSource();
      const flights = splitRecordedFlights(rows).filter((flight)=>flight.launched).reverse();
      const flight = flights.find((item)=>item.source === current) || flights[0];
      return {
        rows:flight ? rows.slice(flight.start, flight.end) : selectRowsOfSource(rows, current),
        flightCount:flights.filter((item)=>item.source === flight.source).length
      };
    }

    // Rows, flight window, dates and file name shared by both reports; null (with a notice) when nothing can be saved.
    function readReportExportSource(){
      const now = new Date();
      const usingReplay = !!(isReplayScreenActive && replayState && Array.isArray(replayState.samples) && replayState.samples.length > 0);
      const collectedRows = usingReplay ? buildReplayExportRows() : logData;
      if(!collectedRows.length){
        showToast("저장할 데이터가 없습니다\n보드를 연결하거나 비행 기록을 먼저 불러오세요.", "warn");
        return null;
      }
      // A motor test takes the rows of the source that the ignition on the screen came from.
      const measuredRows = selectRowsOfSource(collectedRows, (ignitionAnalysis.hasData && ignitionAnalysis.source) || flightRecordSource());
      const isFlight = isFlightModeUi() ||
        (usingReplay && (replayState.dataMode || inferReplayDataMode(replayState.samples)) === "flight") ||
        measuredRows.some((row)=>flightPhaseCodeFromExportRow(row) >= 1);
      const {rows:sourceRows, flightCount} = isFlight ? selectReportFlight(collectedRows) : {rows:measuredRows, flightCount:0};
      const flightWindow = isFlight ? selectFlightRecordWindow(sourceRows) : null;
      const rows = isFlight ? flightWindow.rows : sourceRows;
      if(!rows.length){
        showToast("보고서를 만들 수 없습니다\n데이터에서 비행이 시작된 시점을 찾지 못했습니다.", "warn", {key:"flight-export-window"});
        return null;
      }
      if(flightCount > 1){
        showToast("발사 기록이 " + flightCount + "개 있습니다\n가장 최근 기록으로 보고서를 만듭니다.", "notice", {key:"flight-export-newest"});
      }
      if(isFlight && !flightWindow.landed){
        showToast("착지 기록이 없습니다\n마지막으로 받은 데이터까지 보고서에 넣습니다.", "notice", {key:"flight-export-incomplete"});
      }

      const startMs = Date.parse(rows[0].time);
      const endMs = Date.parse(rows[rows.length - 1].time);
      const hasCalendarTime = isFinite(startMs);
      const launchTimeMs = isFlight && flightWindow.launchTimeMs != null && isFinite(Number(flightWindow.launchTimeMs))
        ? Number(flightWindow.launchTimeMs)
        : startMs;
      const isRecorded = isFlight || usingReplay;
      const date = isRecorded && hasCalendarTime ? new Date(launchTimeMs) : now;
      const testLabel = safeReportName((el.missionTestCount && el.missionTestCount.value) || "NA");
      const subject = isFlight
        ? "FLIGHT_AVIONICS"
        : "DAQ_" + safeReportName(selectedMotorName || (el.missionName && el.missionName.value) || "NO_MOTOR");
      const dateSuffix = isRecorded && !hasCalendarTime ? "NO_DATE" : formatReportDate(date, "", "_", "");
      const digits = getStorageExportDigits();
      return {
        now, usingReplay, isFlight, sourceRows, flightWindow, rows,
        startMs, endMs, hasCalendarTime, launchTimeMs, date,
        testLabel, filenameBase:"ALTIS_FLASH_" + subject + "_T" + testLabel + "_" + dateSuffix + "_data",
        digits,
        metric:createReportMetric(digits, ""),
        metricText:createReportMetric(digits, "-")
      };
    }

    // Altitude, speeds, trajectory and events calculated from the recorded flight.
    function collectAvionicsReportFlight(source){
      const {rows, flightWindow} = source;
      const eventRows = buildStoredFlightEventRows(source.sourceRows, flightWindow);
      const launchElapsedSec = flightWindow.launchElapsedMs != null && isFinite(Number(flightWindow.launchElapsedMs))
        ? (Number(flightWindow.launchElapsedMs) / 1000)
        : null;
      const launchTimeIso = source.hasCalendarTime && isFinite(source.launchTimeMs)
        ? new Date(source.launchTimeMs).toISOString()
        : "";
      const altitude = buildReportAltitudeSeries(rows);
      const {descentSpeedMps, terminalSpeedMps} = buildReportDescentSeries(rows, altitude.altitudeM, altitude.speedMps);
      const trajectory3d = buildFlightTrajectory3dArtifact(
        rows,
        altitude.altitudeM,
        launchTimeIso,
        launchElapsedSec,
        altitude.fastSpeedMps
      );
      const actualSpeedMps = buildReportActualSpeedSeries(rows, trajectory3d, source.usingReplay);
      return {
        eventRows, launchElapsedSec, launchTimeIso,
        altitudeM:altitude.altitudeM, rawAltitudeM:altitude.rawAltitudeM,
        descentSpeedMps, terminalSpeedMps, trajectory3d, actualSpeedMps
      };
    }
    // Seconds since the launch; recordings without a launch time count from their first row.
    function createReportFlightClock(source, launchElapsedSec){
      const first = source.rows[0];
      const firstElapsedSec = first && isFinite(Number(first.elapsed)) ? (Number(first.elapsed) / 1000) : null;
      const startSec = launchElapsedSec ?? firstElapsedSec;
      return (row)=>{
        if(row.elapsed != null && isFinite(Number(row.elapsed))){
          return startSec != null ? (Number(row.elapsed) / 1000) - startSec : NaN;
        }
        return (Date.parse(row.time) - source.launchTimeMs) / 1000;
      };
    }
    // ARAEA-I only. The charts address the other columns by their letter, so these stand behind them.
    const ARAEA_POWER_COLUMNS = Object.freeze(["BATTERY_V", "RSSI_DBM"]);
    const ARAEA_FLIGHT_COLUMNS = Object.freeze(["ALTITUDE_FT", "MACH", ...ARAEA_POWER_COLUMNS]);
    const metersToFeet = (meters)=>meters == null ? null : meters / .3048;
    // Height of the launch point above sea level by GPS, for the speed of sound: the last position before the flight.
    function findReportLaunchSiteAltitudeM(source){
      const known = (row)=>row && row.gps_alt != null && Number(row.gps_fix ?? 1) !== 0 && isFinite(Number(row.gps_alt));
      const before = source.sourceRows.slice(0, source.flightWindow.startIndex + 1).filter(known);
      const row = before[before.length - 1] || source.rows.find(known);
      return row ? Number(row.gps_alt) : 0;
    }
    function buildAvionicsFlightHeader(singleStage){
      return [
        t("hdrElapsedS"), t("hdrFlightPhase"), t("hdrAltitudeM"), "FLIGHT_ACCEL_G", "SPEED_MPS",
        "DESCENT_SPEED_MPS", "TERMINAL_SPEED_MPS", "time_axis",
        "GYRO_X_DPS", "GYRO_Y_DPS", "GYRO_Z_DPS",
        ...(singleStage ? ARAEA_FLIGHT_COLUMNS : [])
      ];
    }
    // Column order of buildAvionicsRawRow.
    function buildAvionicsRawHeader(singleStage){
      return [
        t("hdrTimeIso"), "ORIGIN", "BARO_PRESSURE_MPA",
        t("hdrGpsLat"), t("hdrGpsLon"), t("hdrGpsAlt"),
        "BARO_ALTITUDE_RAW_M", "ALTITUDE_CORRECTED_M",
        "SPEED_MPS", "DESCENT_SPEED_MPS", "TERMINAL_SPEED_MPS",
        t("hdrAccelX"), t("hdrAccelY"), t("hdrAccelZ"),
        t("hdrGyroX"), t("hdrGyroY"), t("hdrGyroZ"),
        t("hdrLoopMs"), t("hdrElapsedMs"), t("hdrCpuUs"),
        "ARM_PHYSICAL", "ARM_EFFECTIVE", t("hdrIgnOk"), t("hdrRelay"),
        t("hdrState"), t("hdrTdMs"), "FLIGHT_PHASE", "DEPLOYMENT_STATE", "DEPLOYMENT_FLAGS",
        "FLIGHT_ACCEL_RAW_G", "COAST_ACCEL_FILTERED_G",
        "FAST_VERTICAL_SPEED_MPS", "DISPLAY_VERTICAL_SPEED_MPS",
        "RECENT_APOGEE_M", "COAST_HOLD_MS", "DESCENT_HOLD_MS",
        "TRANSITION_REASON", "TRANSITION_AT_MS", "BACKUP_EXECUTED",
        ...(singleStage ? ARAEA_POWER_COLUMNS : [])
      ];
    }
    // The flight and raw sheets, with the value ranges and the time axis of their charts.
    function buildAvionicsReportTables(source, flight, singleStage){
      const flightRows = [buildAvionicsFlightHeader(singleStage)];
      const rawRows = [buildAvionicsRawHeader(singleStage)];
      const ranges = {
        altitude:createReportRange(), speed:createReportRange(),
        acceleration:createReportRange(), gyro:createReportRange(),
        mach:createReportRange(), battery:createReportRange(), rssi:createReportRange()
      };
      const launchSite = singleStage ? {pad:{altM:findReportLaunchSiteAltitudeM(source)}} : null;
      const timeAxis = createReportTimeAxis();
      const flightTimeSec = createReportFlightClock(source, flight.launchElapsedSec);
      source.rows.forEach((row, index)=>{
        const flightSec = flightTimeSec(row);
        const altitudeM = flight.altitudeM[index];
        const speedMps = flight.actualSpeedMps[index];
        const descentSpeedMps = flight.descentSpeedMps[index];
        const terminalSpeedMps = isFinite(descentSpeedMps) && flight.terminalSpeedMps > 0 ? flight.terminalSpeedMps : NaN;
        const accelG = calcAscentAccelG(rowFiniteOrNaN(row.ax), rowFiniteOrNaN(row.ay), rowFiniteOrNaN(row.az));
        const gyro = [row.gx, row.gy, row.gz].map(rowFiniteOrNaN);
        if(isFinite(flightSec)) timeAxis.add(flightSec);
        ranges.altitude.add(altitudeM);
        ranges.speed.add(speedMps);
        ranges.acceleration.add(accelG);
        gyro.forEach((value)=>ranges.gyro.add(value));
        let power = null, derived = null;
        if(singleStage){
          const mach = isFinite(speedMps) ? calculateFlightMach(launchSite, speedMps, isFinite(altitudeM) ? altitudeM : 0) : NaN;
          const batteryV = row.battery_v > 0 ? Number(row.battery_v) : NaN, rssiDbm = rowFiniteOrNaN(row.rssi_dbm);
          ranges.mach.add(mach);
          ranges.battery.add(batteryV);
          ranges.rssi.add(rssiDbm);
          power = [numberOrBlank(batteryV, 2), numberOrBlank(rssiDbm, 1)];
          derived = [numberOrBlank(metersToFeet(altitudeM), 1), numberOrBlank(mach, 3)];
        }
        flightRows.push([
          numberOrBlank(flightSec, 3),
          flightPhaseTextFromExportRow(row, currentLang),
          numberOrBlank(altitudeM, 2),
          numberOrBlank(accelG, 3),
          numberOrBlank(speedMps, 2),
          numberOrBlank(descentSpeedMps, 2),
          numberOrBlank(terminalSpeedMps, 2),
          "",
          ...gyro.map((value)=>numberOrBlank(value, 3)),
          ...(singleStage ? [...derived, ...power] : [])
        ]);
        rawRows.push(buildAvionicsRawRow(row, {
          pressure:source.metric(rowFiniteOrNaN(row.p)),
          rawAltitudeM:flight.rawAltitudeM[index],
          altitudeM, speedMps, descentSpeedMps, terminalSpeedMps, power
        }));
      });
      return {flightRows, rawRows, ranges, timeAxis};
    }
    function buildAvionicsReportAxes(ranges, terminalSpeedMps){
      const gyro = reportRangeAxis(ranges.gyro);
      // A flat line still needs some height to be drawn in.
      if(isFinite(ranges.gyro.min) && ranges.gyro.max === ranges.gyro.min){
        gyro.min = Math.min(0, ranges.gyro.min - 1);
        gyro.max = Math.max(0, ranges.gyro.max + 1);
      }
      return {
        altitude:reportRangeAxis(ranges.altitude),
        speed:reportRangeAxis(ranges.speed),
        acceleration:reportRangeAxis(ranges.acceleration),
        descent:reportRangeAxis({min:0, max:terminalSpeedMps}),
        gyro
      };
    }
    function buildAvionicsChartConfig(rowCount, charts, xTickSkip, trajectoryImage){
      if(rowCount < 3) return null;
      return Object.assign({
        sheetName:"FLIGHT_RECORD",
        drawingSheetName:"INFO",
        drawingColumns:1,
        cardStyle:"flightCard",
        renderChartsAsImages:true,
        chartImages:charts.images,
        trajectoryFirst:true,
        startRow:2,
        endRow:rowCount,
        axisTitleX:"FLIGHT TIME (s)",
        hideXGridlines:true,
        xNumFmt:"0.0",
        xTickSkip,
        xLabelCol:"H",
        trajectoryImage
      }, charts.sheetCharts);
    }
    function describeReportTrajectory(trajectory3d){
      if(trajectory3d.positionMode === "IMU_LOCAL") return {
        path:"자이로·가속도 로컬 추정 + 기압 고도 · GPS는 거리 범위 검증에만 사용",
        start:"발사 자세 기준 로컬 X/Z · GPS 경로/절대 방위 미사용"
      };
      if(trajectory3d.positionMode === "IMU_GPS_FUSION") return {
        path:"초기 IMU 추정 + GPS 결합 + 기압 고도",
        start:"IMU 추정 후 T+" + Number(trajectory3d.imuAssistEndElapsedSec || 0).toFixed(3) + "초부터 GPS에 점진 수렴"
      };
      return {
        path:trajectory3d.gpsAvailable ? "GPS + 고도" : "GPS 없음 · 수직 고도 프로파일",
        start:"GPS 좌표 사용"
      };
    }
    // The recovery limits of the IREC DTEG (PDR2 p.90) against the recorded flight of ARAEA-I. The board reports its own
    // outputs only, so what the two RRC3+ did has to come from their records.
    const RECOVERY_CHECK = Object.freeze({
      speedOverSec:3,      // the descent speed is the mean over this time (assumption)
      apogeeWithinSec:2,   // the rule gives no number for "at or near apogee" (assumption)
      sampleGapSec:1.5,    // over a longer gap in the data nothing is measured (assumption)
      touchdownM:3         // height above the landing place that counts as touchdown (assumption)
    });
    // Altitude at a flight time, and the mean descent speed up to it. null where the data leaves a gap.
    function createReportAltitudeReader(source, flight){
      const clock = createReportFlightClock(source, flight.launchElapsedSec);
      const points = source.rows.map((row, index)=>({sec:clock(row), altM:flight.altitudeM[index]}))
        .filter((point)=>isFinite(point.sec) && isFinite(point.altM));
      const altitudeAt = (sec)=>{
        const next = sec == null ? -1 : points.findIndex((point)=>point.sec >= sec);
        if(next < 0) return null;
        const after = points[next], before = points[Math.max(0, next - 1)], gapSec = after.sec - before.sec;
        if(after.sec === sec || !(gapSec > 0)) return after.sec === sec ? after.altM : null;
        return gapSec > RECOVERY_CHECK.sampleGapSec ? null : before.altM + (after.altM - before.altM) * (sec - before.sec) / gapSec;
      };
      const descentBefore = (sec, overSec)=>{
        const end = altitudeAt(sec), start = sec == null ? null : altitudeAt(sec - overSec);
        return start == null || end == null ? null : (start - end) / overSec;
      };
      return {points, altitudeAt, descentBefore};
    }
    function reportHeightText(heightM){
      return heightM.toFixed(2) + " m (" + Math.round(metersToFeet(heightM)).toLocaleString("en-US") + " ft)";
    }
    function buildRecoveryCriteria(source, flight){
      const {rows, flightWindow} = source, {trajectory3d} = flight;
      const {points, altitudeAt, descentBefore} = createReportAltitudeReader(source, flight);
      const failed = (bit)=>rows.some((row)=>(Number(row.deployment_flags) || 0) & (1 << bit));
      const drogueFailed = failed(3), mainFailed = failed(6);
      const drogueSec = drogueFailed ? null : trajectory3d.stageSeparationTPlusSec;
      const mainSec = mainFailed ? null : trajectory3d.ejectionTPlusSec;
      const apogee = points.reduce((top, point)=>!top || point.altM > top.altM ? point : top, null);
      const falling = apogee ? points.filter((point)=>point.sec > apogee.sec) : [];
      const mainM = altitudeAt(mainSec), mainMaxM = FLIGHT_RECORD.mainMaxAltitudeM;
      const isHighFlight = !!apogee && apogee.altM > mainMaxM;
      // Both RRC3+ open the Main when the rocket passes the highest allowed height. The board does so further down.
      const passing = isHighFlight && !(mainM > mainMaxM) ? falling.find((point)=>point.altM <= mainMaxM) : null;
      const openingSec = isHighFlight && !(mainM > mainMaxM) ? (passing ? passing.sec : null) : mainSec;
      const drogueMps = drogueSec != null && openingSec - drogueSec < RECOVERY_CHECK.speedOverSec ? null : descentBefore(openingSec, RECOVERY_CHECK.speedOverSec);
      const groundM = flightWindow.landed && points.length ? points[points.length - 1].altM : NaN;
      const touchdown = falling.find((point)=>point.altM <= groundM + RECOVERY_CHECK.touchdownM);
      const landingMps = touchdown ? descentBefore(touchdown.sec, RECOVERY_CHECK.speedOverSec) : null;
      const sinceApogeeSec = apogee && drogueSec != null ? drogueSec - apogee.sec : null;

      const shown = (value, unit)=>value == null ? "-" : value.toFixed(2) + unit;
      const verdict = (value, isMet)=>value == null ? "확인 불가" : (isMet ? "충족" : "미충족");
      const outputText = (name, sec, isFailed)=>name + " " + (isFailed ? "출력 실패" : (sec == null ? "기록 없음" : "출력 있음"));
      return [
        ["항목 (IREC DTEG)", "기준", "측정값", "판정", "참고"],
        ["2단계 회수 (6.1.1)", "정점이 " + mainMaxM + " m를 넘으면 Drogue와 Main 사용",
          outputText("Drogue", drogueSec, drogueFailed) + " · " + outputText("Main", mainSec, mainFailed),
          !apogee ? "확인 불가" : !isHighFlight ? "해당 없음" : verdict(drogueSec == null ? null : mainSec, true),
          "기체 보드의 출력 기준입니다. RRC3+ 두 대의 사출은 각 장치의 기록으로 확인하세요."],
        ["Drogue 전개 시점 (6.3.1)", "정점 또는 그 부근",
          sinceApogeeSec == null ? "-" : "정점 " + (sinceApogeeSec < 0 ? "" : "+") + shown(sinceApogeeSec, "초"),
          verdict(sinceApogeeSec, Math.abs(sinceApogeeSec) <= RECOVERY_CHECK.apogeeWithinSec),
          "규정에 수치가 없어 이 앱은 정점 앞뒤 " + RECOVERY_CHECK.apogeeWithinSec + "초로 판정합니다."],
        ["Drogue 하강 속도 (6.3.3)", "Main 전개 시점에 " + FLIGHT_RECORD.drogueMinMps + "~" + FLIGHT_RECORD.drogueMaxMps + " m/s",
          shown(drogueMps, " m/s"), verdict(drogueMps, drogueMps >= FLIGHT_RECORD.drogueMinMps && drogueMps <= FLIGHT_RECORD.drogueMaxMps),
          (passing ? "RRC3+의 Main 전개 고도 " + mainMaxM + " m에 닿기 전 " : "Main 출력 전 ") + RECOVERY_CHECK.speedOverSec + "초 평균입니다."],
        ["Main 전개 고도 (6.4.1)", mainMaxM + " m (1,500 ft) 이하", mainM == null ? "-" : reportHeightText(mainM), verdict(mainM, mainM <= mainMaxM),
          "발사 지점 기준 높이이며 기체 보드의 출력 기준입니다. RRC3+의 전개 고도는 각 장치의 기록으로 확인하세요."],
        ["착지 속도 (6.4.3)", FLIGHT_RECORD.mainMaxMps + " m/s 미만", shown(landingMps, " m/s"), verdict(landingMps, landingMps < FLIGHT_RECORD.mainMaxMps),
          flightWindow.landed ? "땅에 닿기 전 " + RECOVERY_CHECK.speedOverSec + "초 평균입니다." : "착지 기록이 없습니다."]
      ];
    }
    function countRecoveryVerdicts(recoveryRows){
      const verdicts = recoveryRows.slice(1).map((row)=>row[3]);
      return [...new Set(verdicts)].map((verdict)=>verdict + " " + verdicts.filter((other)=>other === verdict).length).join(" · ");
    }
    // Mean and lowest value of a measurement that not every board or connection delivers.
    function describeReportRange(range, unit, digits){
      return range.count ? "평균 " + range.average().toFixed(digits) + unit + " · 최저 " + range.min.toFixed(digits) + unit : "기록 없음";
    }
    function buildAvionicsInfoRows(source, flight, summary){
      const {trajectory3d, launchTimeIso} = flight;
      const trajectoryText = describeReportTrajectory(trajectory3d);
      const separationLabel = summary.singleStage
        ? DROGUE_EJECTION_LABEL + " 시점 (CH" + ARAEA_PYRO.drogue + "): "
        : "단분리 시점 (서보 CH1): ";
      const ejectionLabel = summary.singleStage
        ? MAIN_EJECTION_LABEL + " 시점 (CH" + ARAEA_PYRO.main + "): "
        : "사출 시점 (서보 CH2): ";
      return [{cells:["FLIGHT RECORD"], style:2}].concat([
        "운용 모드: AVIONICS",
        "실험 회차: " + reportTestCountText(),
        "기록 범위: T+0 → " + (source.flightWindow.landed ? "LANDED" : "LAST SAMPLE"),
        "시작 판정: " + source.flightWindow.startReason,
        "포함 샘플: " + source.rows.length,
        "최대 고도 (m): " + source.metricText(summary.maxAltitudeM),
        ...(summary.singleStage ? ["최대 고도 (ft): " + source.metricText(metersToFeet(summary.maxAltitudeM))] : []),
        "최대 실제 속도 (m/s): " + source.metricText(summary.maxSpeedMps),
        ...(summary.singleStage ? [
          "최대 마하수 (표준 대기 기준): " + source.metricText(summary.maxMach),
          "배터리 전압: " + summary.batteryText,
          "수신 세기: " + summary.rssiText
        ] : []),
        "속도 계산: 저장된 센서 속도 우선 · 없으면 IMU/기압 기반 모델 로켓 동역학 추정",
        "종단 속도 (최대 하강 속력, m/s): " + source.metricText(flight.terminalSpeedMps),
        "3D 비행 궤적: " + trajectoryText.path,
        "초기 수평 궤적: " + trajectoryText.start,
        "궤적 기울기 판정: 발사 자세 대비 3° 초과부터 횡가속도 반영",
        "궤적 동기화: 기압 고도를 시간축 기준으로 사용 · GPS는 좌표 형상이 아닌 수평 이동거리 범위만 검증",
        separationLabel + formatReportEventTPlus(trajectory3d.stageSeparationTPlusSec),
        ejectionLabel + formatReportEventTPlus(trajectory3d.ejectionTPlusSec),
        ...(summary.recoveryRows ? ["회수 기준 (RECOVERY 시트): " + countRecoveryVerdicts(summary.recoveryRows)] : []),
        "이벤트 원본: BIN/텔레메트리 저장 레코드",
        "발사 시각 (우선 감지 T+0): " + (launchTimeIso || "절대 날짜 미기록 · T+ 기준")
      ].map((text)=>({cells:[text], style:3})));
    }
    const DOCX_EVENT_MAX = 40;
    function buildAvionicsDocxReport(source, flight, summary, chartImages){
      const {singleStage} = summary;
      const {trajectory3d, eventRows} = flight;
      const metricCell = (value, unit, note)=>value == null ? "" : (source.metricText(value) + unit + (singleStage ? note : ""));
      const events = eventRows.slice(1), leftOut = events.length - DOCX_EVENT_MAX;
      // The last event is the landing, so a long list is shortened before it.
      if(leftOut > 0) events.splice(DOCX_EVENT_MAX - 1, leftOut, ["", "", "", "이벤트 " + leftOut + "개는 엑셀 보고서의 EVENT 시트에 있습니다"]);
      const docxEventRows = [["Sequence (T+)", "이벤트", "비고"], ...events.map((row)=>[row[1] || "", row[2] || "", row[3] || ""])];
      while(docxEventRows.length < 7) docxEventRows.push(["", "", ""]);
      const {altitudeAt, descentBefore} = createReportAltitudeReader(source, flight);
      const speedText = (mps)=>(mps < 0 ? "상승 중 " : "") + Math.abs(mps).toFixed(2) + " m/s (출력 전 1초 평균)";
      const ejectionTable = (tPlusSec)=>{
        const heightM = altitudeAt(tPlusSec), descentMps = descentBefore(tPlusSec, 1);
        return [
          ["항목", "결과"],
          ["시점", formatReportEventTPlus(tPlusSec)],
          ["고도", !singleStage ? "" : heightM == null ? "기록 없음" : reportHeightText(heightM)],
          singleStage ? ["하강 속도", descentMps == null ? "기록 없음" : speedText(descentMps)] : ["상승속도", ""]
        ];
      };
      return {
        title:"ALTIS FLASH FLIGHT T" + source.testLabel + (singleStage ? " REPORT" : " FIRST STAGE REPORT"),
        subtitle:singleStage ? "모델 로켓 비행 데이터 보고서" : "모델 로켓 1단부 비행 데이터 보고서",
        separationName:singleStage ? DROGUE_EJECTION_LABEL : "",
        ejectionName:singleStage ? MAIN_EJECTION_LABEL : "",
        dateText:formatReportDate(source.date, "-", " ", ":"),
        sourceText:"Avionics Flash Memory Flight Record (bin / telemetry)",
        createdDate:source.date,
        overviewRows:[
          ["항목", "결과"],
          ["최고고도", metricCell(summary.maxAltitudeM, " m", " (" + Math.round(metersToFeet(summary.maxAltitudeM)).toLocaleString("en-US") + " ft)")],
          ["최고속도", metricCell(summary.maxSpeedMps, " m/s", " (Mach " + (summary.maxMach || 0).toFixed(2) + ")")],
          ["최대가속도", metricCell(summary.maxAccelerationG, " G", "")],
          ["총 비행시간", metricCell(summary.durationSec, " s", "")],
          ...(singleStage ? [["배터리 전압", summary.batteryText], ["수신 세기", summary.rssiText]] : []),
          ["데이터 기록", source.flightWindow.landed ? "정상" : "마지막 수신 데이터까지"],
          ["이벤트 기록", eventRows.length > 1 ? "정상" : "기록 없음"]
        ],
        chartImages:[chartImages[0], chartImages[2]]
          .filter((entry)=>entry && entry.pngBytes instanceof Uint8Array && entry.pngBytes.length > 0),
        eventRows:docxEventRows,
        stageRows:ejectionTable(trajectory3d.stageSeparationTPlusSec),
        ejectionRows:ejectionTable(trajectory3d.ejectionTPlusSec),
        recoveryRows:summary.recoveryRows
      };
    }
    function exportAvionicsReport(source, format){
      const flight = collectAvionicsReportFlight(source), singleStage = isSingleStageMission();
      const {flightRows, rawRows, ranges, timeAxis} = buildAvionicsReportTables(source, flight, singleStage);
      const axes = buildAvionicsReportAxes(ranges, flight.terminalSpeedMps);
      const labelIntervalSec = Math.max(5, (timeAxis.max || 0) / 10);
      const xTickSkip = timeAxis.tickSkip(labelIntervalSec);
      labelReportTimeAxis(flightRows, 7, xTickSkip, labelIntervalSec);
      const charts = buildAvionicsReportCharts(flightRows, axes, flight.launchTimeIso);
      const summary = {
        singleStage,
        maxMach:ranges.mach.maximum(),
        batteryText:describeReportRange(ranges.battery, " V", 2),
        rssiText:describeReportRange(ranges.rssi, " dBm", 1),
        recoveryRows:singleStage ? buildRecoveryCriteria(source, flight) : null,
        maxAltitudeM:ranges.altitude.maximum() ?? 0,
        maxSpeedMps:ranges.speed.maximum() ?? 0,
        maxAccelerationG:isFinite(ranges.acceleration.max) ? Math.max(0, ranges.acceleration.max) : null,
        durationSec:timeAxis.max != null && isFinite(timeAxis.max) ? Math.max(0, timeAxis.max) : null
      };
      if(format === "docx"){
        const filename = source.filenameBase + ".docx";
        finishReportExport({
          bytes:buildDocxBytes(buildAvionicsDocxReport(source, flight, summary, charts.images)),
          type:REPORT_MIME.docx,
          filename,
          logText:"Flight DOCX export: " + filename,
          toastText:"비행 보고서를 Word 파일로 저장했습니다"
        });
        return;
      }
      const filename = source.filenameBase + ".xlsx";
      finishReportExport({
        bytes:buildXlsxBytes([
          {name:"INFO", rows:buildAvionicsInfoRows(source, flight, summary)},
          {name:"FLIGHT_RECORD", rows:flightRows},
          {name:"TRAJECTORY_3D", rows:flight.trajectory3d.rows},
          {name:"EVENT", rows:flight.eventRows},
          ...(summary.recoveryRows ? [{name:"RECOVERY", rows:summary.recoveryRows}] : []),
          {name:"RAW", rows:rawRows}
        ], buildAvionicsChartConfig(flightRows.length, charts, xTickSkip, flight.trajectory3d.pngBytes)),
        type:REPORT_MIME.xlsx,
        filename,
        logText:"Flight XLSX export: " + filename,
        toastText:"비행 데이터를 엑셀 파일로 저장했습니다"
      });
    }

    // The detected burn; a replay without one counts as a burn from its first to its last row.
    function readReportIgnitionWindow(source){
      const analysis = source.usingReplay ? analyzeRecordedIgnition(source.rows) : ignitionAnalysis;
      const detected = analysis.windowStartMs != null && analysis.windowEndMs != null &&
        analysis.thresholdMs != null && analysis.lastAboveMs != null;
      // The rows count from the first sample. In a recording the analysis has used that clock already.
      const originMs = source.usingReplay ? 0 : Number(firstSampleMs) || 0;
      const startElapsedMs = Math.max(0, analysis.windowStartMs - originMs);
      const endElapsedMs = Math.max(0, analysis.windowEndMs - originMs);
      return {
        // A recording without a detected ignition, such as a table with the thrust only, counts as a whole.
        found:detected || source.usingReplay,
        delaySec:roundFixedNumber(analysis.delaySec, source.digits),
        durationSec:roundFixedNumber(analysis.durationSec, source.digits),
        contains:(row)=>detected
          ? row.elapsed != null && Number(row.elapsed) >= startElapsedMs && Number(row.elapsed) <= endElapsedMs
          : source.usingReplay
      };
    }
    function readReportMotor(now){
      const number = (input)=>parseFloat(input && input.value);
      const kilograms = (input)=>{
        const grams = number(input);
        return isFinite(grams) ? (grams / 1000) : null;
      };
      return {
        name:(selectedMotorName || (el.missionName && el.missionName.value) || "").trim(),
        diameterMm:number(el.missionMotorDia),
        lengthMm:number(el.missionMotorLen),
        delaySec:number(el.missionIgnDelay),
        propMassKg:kilograms(el.missionGrainMass),
        totalMassKg:kilograms(el.missionTotalMass),
        vendor:(el.missionVendor && el.missionVendor.value) ? el.missionVendor.value.trim() : "",
        timeIso:now.toISOString()
      };
    }
    function buildDaqRawHeader(){
      return [
        t("hdrTimeIso"), "ORIGIN", t("hdrThrust"), t("hdrThrustN"), t("hdrPressure"),
        t("hdrGpsLat"), t("hdrGpsLon"), t("hdrGpsAlt"),
        t("hdrAltitudeM"), t("hdrSpeedMps"),
        t("hdrAccelX"), t("hdrAccelY"), t("hdrAccelZ"),
        t("hdrGyroX"), t("hdrGyroY"), t("hdrGyroZ"),
        t("hdrLoopMs"), t("hdrElapsedMs"), t("hdrHxHz"), t("hdrCpuUs"), t("hdrSwitch"), t("hdrIgnOk"), t("hdrRelay"),
        t("hdrIgs"), t("hdrState"), t("hdrTdMs"), t("hdrRelTime"), t("hdrIgnWindowFlag")
      ];
    }
    // Column order of buildDaqRawHeader.
    function buildDaqRawRow(row, metricCells, relativeSec, inWindow){
      return [
        row.time || "",
        dataOriginLabel(row.origin || currentDataOrigin),
        ...metricCells,
        ...reportGpsCells(row),
        numberOrBlank(row.alt_m, 2),
        numberOrBlank(row.speed_mps, 2),
        ...reportMotionCells(row),
        (row.lt ?? ""),
        numberOrBlank(row.elapsed, 0),
        (row.hz ?? ""),
        (row.ct ?? ""),
        (row.s ?? 0),
        (row.ic ?? 0),
        (row.r ?? 0),
        (row.gs ?? 0),
        (row.st ?? 0),
        (row.td ?? 0),
        numberOrBlank(relativeSec, 3),
        inWindow ? 1 : 0
      ];
    }
    // Thrust curve for the .eng file: seconds since its first row, by recording clock or else by calendar time.
    function createReportEngCurve(){
      let baseSec = null;
      let baseMs = null;
      const rows = [];
      return {
        rows,
        add(elapsedSec, ms, thrustN){
          if(elapsedSec != null){
            if(baseSec == null) baseSec = elapsedSec;
            rows.push([elapsedSec - baseSec, thrustN]);
          }else if(isFinite(ms)){
            if(baseMs == null) baseMs = ms;
            rows.push([(ms - baseMs) / 1000, thrustN]);
          }
        }
      };
    }
    function collectDaqReport(source, ignition){
      const KGF_TO_N = 9.80665;
      const firstRowMs = Date.parse(source.rows[0].time);
      const ranges = {thrust:createReportRange(), thrustN:createReportRange(), pressure:createReportRange()};
      const timeAxis = createReportTimeAxis();
      const engCurve = createReportEngCurve();
      const windowRows = [];
      const rawRows = [buildDaqRawHeader()];
      let windowStartSec = null;
      let testTime = null;
      for(const row of source.rows){
        const ms = Date.parse(row.time);
        const elapsedSec = (row.elapsed != null && isFinite(Number(row.elapsed))) ? Number(row.elapsed) / 1000 : null;
        const inWindow = ignition.contains(row);
        const thrustKgf = rowFiniteOrNaN(row.t);
        const thrustN = thrustKgf * KGF_TO_N;
        const pressure = rowFiniteOrNaN(row.p);
        const metricCells = [source.metric(thrustKgf), source.metric(thrustN), source.metric(pressure)];
        if(inWindow){
          testTime ??= row.time || null;
          ranges.thrust.add(thrustKgf);
          ranges.thrustN.add(thrustN);
          ranges.pressure.add(pressure);
          if(elapsedSec != null && windowStartSec == null) windowStartSec = elapsedSec;
          const windowSec = elapsedSec != null ? elapsedSec - windowStartSec : null;
          if(windowSec != null) timeAxis.add(windowSec);
          const timeCell = numberOrBlank(windowSec, 3);
          windowRows.push([timeCell, ...metricCells, timeCell === "" ? "" : numberOrBlank(timeCell, 1)]);
        }
        rawRows.push(buildDaqRawRow(row, metricCells, elapsedSec ?? ((ms - firstRowMs) / 1000), inWindow));
        if((inWindow || !ignition.found) && isFinite(thrustKgf)) engCurve.add(elapsedSec, ms, thrustN);
      }
      testTime ??= source.usingReplay ? null : source.now.toISOString();
      return {ranges, timeAxis, windowRows, rawRows, engRows:engCurve.rows, testTime};
    }
    function buildDaqSummaryRows(source, ignition, daq){
      const {thrust, thrustN, pressure} = daq.ranges;
      return [
        [t("hdrTimeIso"), t("hdrMessage"), t("hdrIgnWindow"), t("hdrIgnDelay"), t("hdrBurn"), t("hdrThreshold"), t("hdrAvgThrust"), t("hdrMaxThrust"), t("hdrAvgThrustN"), t("hdrMaxThrustN"), t("hdrAvgPressure"), t("hdrMaxPressure")],
        [
          daq.testTime ?? "",
          ignition.found ? t("ignWindowDetected") : t("ignWindowNone"),
          ignition.found ? 1 : 0,
          ignition.delaySec ?? "",
          ignition.durationSec ?? "",
          source.metric(IGN_PRESSURE_BURN_THRESHOLD_MPA),
          ...[thrust, thrustN, pressure].flatMap((range)=>[source.metric(range.average()), source.metric(range.maximum())])
        ],
        [],
        [t("hdrElapsedS"), t("hdrThrust"), t("hdrThrustN"), t("hdrPressure"), "time_axis"],
        ...(daq.windowRows.length ? daq.windowRows : [["", "", "", "", ""]])
      ];
    }
    function buildDaqChartConfig(daq, rowCount){
      const thrustAxis = reportRangeAxis(daq.ranges.thrust);
      const thrustNAxis = reportRangeAxis(daq.ranges.thrustN);
      const pressureAxis = reportRangeAxis(daq.ranges.pressure);
      return {
        sheetName:"IGN_SUMMARY",
        startRow:5,
        endRow:rowCount,
        titleThrust:t("chartTitleThrust"),
        titlePressure:t("chartTitlePressure"),
        titleThrustN:t("chartTitleThrustN"),
        seriesNameThrust:"IGN_SUMMARY!$B$4",
        seriesNameThrustN:"IGN_SUMMARY!$C$4",
        seriesNamePressure:"IGN_SUMMARY!$D$4",
        axisTitleThrust:t("hdrThrust"),
        axisTitleThrustN:t("hdrThrustN"),
        axisTitlePressure:t("hdrPressure"),
        axisTitleX:"time",
        majorUnitThrust:thrustAxis.unit,
        majorUnitThrustN:thrustNAxis.unit,
        majorUnitPressure:pressureAxis.unit,
        xNumFmt:"0.0",
        xTickSkip:daq.timeAxis.tickSkip(0.5),
        yMinThrust:thrustAxis.min,
        yMaxThrust:thrustAxis.max,
        yMinThrustN:thrustNAxis.min,
        yMaxThrustN:thrustNAxis.max,
        yMinPressure:pressureAxis.min,
        yMaxPressure:pressureAxis.max,
        xLabelCol:"E"
      };
    }
    function buildDaqInfoRows(source, ignition, daq, motorName){
      const {thrust, pressure} = daq.ranges;
      return [{cells:["INFO SUMMARY"], style:2}].concat([
        "모터 이름: " + (motorName || "-"),
        "실험 회차: " + reportTestCountText(),
        "실험 총 평가: -",
        "최대 추력 (kgf): " + source.metricText(thrust.maximum()),
        "평균 추력 (kgf): " + source.metricText(thrust.average()),
        "최대 압력 (MPa): " + source.metricText(pressure.maximum()),
        "평균 압력 (MPa): " + source.metricText(pressure.average()),
        "점화 지연 (s): " + source.metricText(ignition.delaySec),
        "연소 시간 (s): " + source.metricText(ignition.durationSec),
        "시험 날짜: " + (daq.testTime ?? "기록 없음")
      ].map((text)=>({cells:[text], style:3})));
    }
    function exportDaqReport(source){
      const ignition = readReportIgnitionWindow(source);
      const motor = readReportMotor(source.now);
      const daq = collectDaqReport(source, ignition);
      const summaryRows = buildDaqSummaryRows(source, ignition, daq);
      // The log of this page says nothing about a recording.
      const log = source.usingReplay
        ? source.rows[0].report_log || []
        : eventLog.map((entry)=>[entry.time || "", entry.tag || "", entry.message || ""]);
      const eventRows = [[t("hdrTimeIso"), t("hdrTag"), t("hdrMessage")], ...log];
      const xlsxBytes = buildXlsxBytes([
        {name:"INFO", rows:buildDaqInfoRows(source, ignition, daq, motor.name)},
        {name:"IGN_SUMMARY", rows:summaryRows},
        {name:"EVENT", rows:eventRows},
        {name:"RAW", rows:daq.rawRows}
      ], buildDaqChartConfig(daq, summaryRows.length));
      const filename = source.filenameBase + ".zip";
      finishReportExport({
        bytes:buildZip([
          {name:source.filenameBase + ".xlsx", dataBytes:xlsxBytes},
          {name:source.filenameBase + ".eng", data:buildEngText(daq.engRows, motor, {valueDigits:source.digits})}
        ]),
        type:REPORT_MIME.zip,
        filename,
        logText:t("xlsxExportLog", {filename}),
        toastText:t("xlsxExportToast")
      });
    }

    function exportFlightReport(requestedReportFormat){
      const source = readReportExportSource();
      if(!source) return;
      if(source.isFlight){
        exportAvionicsReport(source, requestedReportFormat);
      }else if(requestedReportFormat === "docx"){
        showToast("Word 보고서를 만들 수 없습니다\nFlight 모드의 비행 데이터가 필요합니다.", "notice", {key:"docx-flight-only"});
      }else{
        exportDaqReport(source);
      }
    }
