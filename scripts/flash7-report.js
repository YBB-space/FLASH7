/* FLASH7 export state and close-guard runtime. */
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
      const rawCode = Number(row.flight_phase_code);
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
        const primaryAlarmDetected = missionAlarmSignalsPrimaryDeployment({mission_alarm_events:storedEvents});
        const secondaryAlarmDetected = missionAlarmSignalsSecondaryDeployment({mission_alarm_events:storedEvents});
        const primaryStateEntered = isFinite(deploymentState) && deploymentState >= 2 &&
          (!isFinite(previousDeploymentState) || previousDeploymentState < 2);
        const secondaryStateEntered = isFinite(deploymentState) && deploymentState >= 3 &&
          (!isFinite(previousDeploymentState) || previousDeploymentState < 3);
        const secondaryFlagEntered = (deploymentFlags & (1 << 5)) !== 0 &&
          (previousDeploymentFlags & (1 << 5)) === 0;
        if(primaryStateEntered || primaryAlarmDetected){
          const primaryFailed = (deploymentFlags & (1 << 3)) !== 0;
          const inferredFromSecondary = !primaryDeploymentLogged && !primaryAlarmDetected &&
            secondaryAlarmDetected && deploymentState >= 3 &&
            (!isFinite(previousDeploymentState) || previousDeploymentState < 2);
          const primaryEventRow = inferredFromSecondary ? shiftEventRow(row, -1000) : row;
          append(
            primaryEventRow,
            "STAGE_SEPARATION",
            primaryFailed
              ? "단분리 명령 실패 (서보 CH1)"
              : (inferredFromSecondary
                ? "단분리 실행 (서보 CH1 85° · CH2 시점에서 1초 역산)"
                : "단분리 실행 (서보 CH1 85°)"),
            "stage-separation-ch1"
          );
          primaryDeploymentLogged = true;
        }
        if(secondaryStateEntered || secondaryFlagEntered || secondaryAlarmDetected){
          const secondaryFailed = (deploymentFlags & (1 << 6)) !== 0;
          append(
            row,
            "SECONDARY_DEPLOYMENT",
            secondaryFailed ? "사출 명령 실패 (서보 CH2)" : "사출 실행 (서보 CH2 85°)",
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
    function shouldWarnBeforeClose(){
      return !!(!uiSettings || uiSettings.refreshGuard !== false);
    }
    function blockUiRefreshShortcut(ev){
      if(uiSettings && uiSettings.refreshGuard === false) return;
      if(!ev) return;
      const key = String(ev.key || "").toLowerCase();
      const refreshKey = key === "f5" || ((ev.ctrlKey || ev.metaKey) && key === "r");
      if(!refreshKey) return;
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
      const powered = !!settings.powered;
      const coastingAscent = !!settings.coastingAscent && previous > 0;
      const established = !!settings.established;
      const accel = clampLocal(Number(verticalAccelMps2) || 0, -30, 30);
      let candidate = previous + (accel * dt);
      const barometric = Number(barometricSpeedMps);
      if(isFinite(barometric)){
        let target = clampLocal(barometric, -120, 120);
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
          // A model rocket cannot retain more vertical kinetic energy than its
          // remaining climb can absorb. The margin covers aerodynamic drag,
          // pressure lag, and thrust that is still active.
          const remainingHeightM = Math.max(0, apogeeAltitudeM - currentAltitudeM);
          const energyFactor = 1.30;
          const energyMarginMps = 4.0;
          const energyLimitMps =
            (Math.sqrt(2 * GYRO_IMU_GRAVITY_MPS2 * remainingHeightM) * energyFactor) +
            energyMarginMps;
          target = Math.min(target, energyLimitMps);
        }
        const correctionAlpha = 1 - Math.exp(-dt / 0.32);
        candidate += (target - candidate) * correctionAlpha;
        if(established){
          const leadLimitMps = powered ? 5 : 3;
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
      const riseRateMps2 = coastingAscent ? 0 : (powered ? 45 : 28);
      const fallRateMps2 = powered ? 45 : 35;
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
        const alarmPayload = {mission_alarm_events:point.missionAlarmEvents};
        const primaryAlarmDetected = missionAlarmSignalsPrimaryDeployment(alarmPayload);
        const secondaryAlarmDetected = missionAlarmSignalsSecondaryDeployment(alarmPayload);
        const primaryStateEntered = isFinite(deploymentState) && deploymentState >= 2 &&
          (!isFinite(previousDeploymentState) || previousDeploymentState < 2);
        const secondaryStateEntered = isFinite(deploymentState) && deploymentState >= 3 &&
          (!isFinite(previousDeploymentState) || previousDeploymentState < 3);
        const secondaryFlagEntered = (deploymentFlags & (1 << 5)) !== 0 &&
          (previousDeploymentFlags & (1 << 5)) === 0;
        const secondaryDetected = secondaryStateEntered || secondaryFlagEntered || secondaryAlarmDetected;
        if(!stageSeparationEvent && (primaryAlarmDetected || (primaryStateEntered && !secondaryDetected))){
          stageSeparationEvent = {index, point, inferred:false};
        }
        if(!ejectionEvent && secondaryDetected){
          ejectionEvent = {index, point};
        }
        previousDeploymentState = deploymentState;
        previousDeploymentFlags = deploymentFlags;
      });
      if(!stageSeparationEvent && ejectionEvent){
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
        if(stageSeparationEvent && pointIndex === stageSeparationEvent.index) eventLabels.push("STAGE_SEPARATION_CH1");
        if(ejectionEvent && pointIndex === ejectionEvent.index) eventLabels.push("EJECTION_CH2");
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
        const lat = Number(row.gps_lat);
        const lon = Number(row.gps_lon);
        const gpsFix = Number(row.gps_fix);
        const gpsFixValid = !isFinite(gpsFix) || gpsFix !== 0;
        const validGps = gpsFixValid && isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        const rowTimeMs = Date.parse(row.time);
        if(!isFinite(startTimeMs) && isFinite(rowTimeMs)) startTimeMs = rowTimeMs;
        const elapsedSec = row.elapsed != null && isFinite(Number(row.elapsed))
          ? Number(row.elapsed) / 1000
          : (isFinite(rowTimeMs) && isFinite(startTimeMs) ? (rowTimeMs - startTimeMs) / 1000 : index * 0.01);
        const gpsAgeMs = Number(row.gps_age_ms);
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
          gpsAgeMs:isFinite(gpsAgeMs) ? gpsAgeMs : NaN,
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

    function reconstructReportTrajectory({
      sourceRows, verticalSpeeds, rawPoints, baseLat, baseLon
    }){
      const normalize3 = (vector)=>{
        const magnitude = Math.hypot(vector[0], vector[1], vector[2]);
        return magnitude > 1e-9
          ? [vector[0] / magnitude, vector[1] / magnitude, vector[2] / magnitude]
          : null;
      };
      const dot3 = (a, b)=>(a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2]);
      const cross3 = (a, b)=>[
        (a[1] * b[2]) - (a[2] * b[1]),
        (a[2] * b[0]) - (a[0] * b[2]),
        (a[0] * b[1]) - (a[1] * b[0])
      ];
      const rotateByQuat = (quat, vector)=>{
        const w = quat[0], x = quat[1], y = quat[2], z = quat[3];
        const tx = 2 * ((y * vector[2]) - (z * vector[1]));
        const ty = 2 * ((z * vector[0]) - (x * vector[2]));
        const tz = 2 * ((x * vector[1]) - (y * vector[0]));
        return [
          vector[0] + (w * tx) + (y * tz) - (z * ty),
          vector[1] + (w * ty) + (z * tx) - (x * tz),
          vector[2] + (w * tz) + (x * ty) - (y * tx)
        ];
      };

      const gpsFixes = [];
      let previousGpsPoint = null;
      let lastGpsFixElapsedSec = -Infinity;
      rawPoints.forEach((point, index)=>{
        if(!isFinite(point.lat) || !isFinite(point.lon)) return;
        const previous = gpsFixes.length ? gpsFixes[gpsFixes.length - 1] : null;
        const coordinateChanged = !previous ||
          Math.abs(point.lat - previous.lat) > 1e-10 ||
          Math.abs(point.lon - previous.lon) > 1e-10;
        const ageReset = previousGpsPoint &&
          isFinite(previousGpsPoint.gpsAgeMs) && isFinite(point.gpsAgeMs) &&
          (previousGpsPoint.gpsAgeMs - point.gpsAgeMs) >= 3;
        const fixTimeSeparated = (point.gpsMeasurementElapsedSec - lastGpsFixElapsedSec) >= 0.04;
        previousGpsPoint = point;
        if(!coordinateChanged && !(ageReset && fixTimeSeparated)) return;
        gpsFixes.push({
          index,
          lat:point.lat,
          lon:point.lon,
          elapsedSec:point.gpsMeasurementElapsedSec
        });
        lastGpsFixElapsedSec = point.gpsMeasurementElapsedSec;
      });
      let previousSyncedFixIndex = 0;
      gpsFixes.forEach((fix)=>{
        let syncedIndex = previousSyncedFixIndex;
        let bestDistance = Infinity;
        for(let index = previousSyncedFixIndex; index < rawPoints.length; index++){
          const distance = Math.abs(rawPoints[index].elapsedSec - fix.elapsedSec);
          if(distance <= bestDistance){
            bestDistance = distance;
            syncedIndex = index;
            continue;
          }
          break;
        }
        fix.index = syncedIndex;
        previousSyncedFixIndex = syncedIndex;
      });
      if(gpsFixes.length){
        baseLat = gpsFixes[0].lat;
        baseLon = gpsFixes[0].lon;
        for(let index = 0; index <= gpsFixes[0].index; index++){
          rawPoints[index].lat = gpsFixes[0].lat;
          rawPoints[index].lon = gpsFixes[0].lon;
        }
        for(let fixIndex = 1; fixIndex < gpsFixes.length; fixIndex++){
          const previous = gpsFixes[fixIndex - 1];
          const current = gpsFixes[fixIndex];
          const timeSpan = current.elapsedSec - previous.elapsedSec;
          const indexSpan = Math.max(1, current.index - previous.index);
          for(let pointIndex = previous.index; pointIndex <= current.index; pointIndex++){
            const point = rawPoints[pointIndex];
            const timeRatio = timeSpan > 0
              ? (point.elapsedSec - previous.elapsedSec) / timeSpan
              : (pointIndex - previous.index) / indexSpan;
            const ratio = Math.max(0, Math.min(1, timeRatio));
            point.lat = previous.lat + ((current.lat - previous.lat) * ratio);
            point.lon = previous.lon + ((current.lon - previous.lon) * ratio);
          }
        }
        const lastFix = gpsFixes[gpsFixes.length - 1];
        for(let index = lastFix.index; index < rawPoints.length; index++){
          rawPoints[index].lat = lastFix.lat;
          rawPoints[index].lon = lastFix.lon;
        }
      }

      const gpsAvailable = isFinite(baseLat) && isFinite(baseLon);
      // GPS east/north coordinates never define the path shape or heading:
      // typical 1 Hz fixes and multipath jumps create false loops when
      // interpolated across a short flight. Only the accepted scalar distance
      // envelope is used later as a sanity observation for local IMU range.
      const useGpsForTrajectory = false;
      const metersPerLon = gpsAvailable ? 111320 * Math.cos(baseLat * DEG_TO_RAD) : 1;
      let sharedApogeePointIndex = 0;
      let sharedApogeeAltitudeM = -Infinity;
      rawPoints.forEach((point, index)=>{
        if(point.altitudeM > sharedApogeeAltitudeM){
          sharedApogeeAltitudeM = point.altitudeM;
          sharedApogeePointIndex = index;
        }
      });
      let sharedVerticalSpeedMps = 0;
      rawPoints.forEach((point, index)=>{
        if(index === 0){
          point.verticalSpeedMps = 0;
          return;
        }
        const previous = rawPoints[index - 1];
        const dt = Math.max(0.001, Math.min(0.05, point.elapsedSec - previous.elapsedSec));
        const sourceVerticalSpeedMps = Number(verticalSpeeds[point.sourceIndex]);
        let phaseName = FLIGHT_PHASE_CODE_NAMES[point.flightPhaseCode] || "";
        if(!phaseName){
          const launchAgeSec = point.elapsedSec - rawPoints[0].elapsedSec;
          phaseName = launchAgeSec < 2.2
            ? FLIGHT_PHASES.POWERED_FLIGHT
            : (index < sharedApogeePointIndex
              ? FLIGHT_PHASES.COASTING
              : FLIGHT_PHASES.DESCENT);
        }
        sharedVerticalSpeedMps = updateReportVerticalSpeedMps(
          sharedVerticalSpeedMps,
          0,
          sourceVerticalSpeedMps,
          dt,
          {
            powered:phaseName === FLIGHT_PHASES.POWERED_FLIGHT,
            coastingAscent:phaseName === FLIGHT_PHASES.COASTING,
            established:index >= 4,
            currentAltitudeM:point.altitudeM,
            apogeeAltitudeM:sharedApogeeAltitudeM,
            hasFutureApogee:index < sharedApogeePointIndex
          }
        );
        point.verticalSpeedMps = phaseName === FLIGHT_PHASES.LANDED
          ? 0
          : sharedVerticalSpeedMps;
      });
      rawPoints.forEach((point)=>{
        point.gpsEastM = gpsAvailable && isFinite(point.lon)
          ? (point.lon - baseLon) * metersPerLon
          : 0;
        point.gpsNorthM = gpsAvailable && isFinite(point.lat)
          ? (point.lat - baseLat) * 111320
          : 0;
        point.eastM = 0;
        point.northM = 0;
        point.positionSource = "VERTICAL_ONLY";
      });
      let gpsRangeEnvelopeM = NaN;
      rawPoints.forEach((point)=>{
        const gpsRangeM = gpsAvailable
          ? Math.hypot(point.gpsEastM, point.gpsNorthM)
          : NaN;
        if(isFinite(gpsRangeM)){
          gpsRangeEnvelopeM = isFinite(gpsRangeEnvelopeM)
            ? Math.max(gpsRangeEnvelopeM, gpsRangeM)
            : gpsRangeM;
        }
        point.gpsRangeM = gpsRangeM;
        point.gpsRangeEnvelopeM = gpsRangeEnvelopeM;
        point.horizontalRangeLimitM = NaN;
      });
      if(useGpsForTrajectory && gpsAvailable && gpsFixes.length >= 2){
        const fixVelocity = new Array(gpsFixes.length).fill(null);
        let filteredVelocityEastMps = 0;
        let filteredVelocityNorthMps = 0;
        let velocityReady = false;
        for(let fixIndex = 0; fixIndex < gpsFixes.length; fixIndex++){
          const leftIndex = Math.max(0, fixIndex - 1);
          const rightIndex = Math.min(gpsFixes.length - 1, fixIndex + 1);
          const left = gpsFixes[leftIndex];
          const right = gpsFixes[rightIndex];
          const dtSec = right.elapsedSec - left.elapsedSec;
          let velocityEastMps = 0;
          let velocityNorthMps = 0;
          if(dtSec >= 0.18){
            velocityEastMps = ((right.lon - left.lon) * metersPerLon) / dtSec;
            velocityNorthMps = ((right.lat - left.lat) * 111320) / dtSec;
          }
          const rawSpeedMps = Math.hypot(velocityEastMps, velocityNorthMps);
          if(!isFinite(rawSpeedMps) || rawSpeedMps > 160){
            velocityEastMps = velocityReady ? filteredVelocityEastMps : 0;
            velocityNorthMps = velocityReady ? filteredVelocityNorthMps : 0;
          }
          if(!velocityReady){
            filteredVelocityEastMps = velocityEastMps;
            filteredVelocityNorthMps = velocityNorthMps;
            velocityReady = true;
          }else{
            filteredVelocityEastMps += (velocityEastMps - filteredVelocityEastMps) * 0.42;
            filteredVelocityNorthMps += (velocityNorthMps - filteredVelocityNorthMps) * 0.42;
          }
          fixVelocity[fixIndex] = {
            eastMps:filteredVelocityEastMps,
            northMps:filteredVelocityNorthMps
          };
        }
        let activeFixIndex = 0;
        rawPoints.forEach((point)=>{
          while(
            activeFixIndex + 1 < gpsFixes.length &&
            gpsFixes[activeFixIndex + 1].index <= point.pointIndex
          ){
            activeFixIndex++;
          }
          const velocity = fixVelocity[activeFixIndex];
          point.horizontalSpeedMps = velocity
            ? Math.hypot(velocity.eastMps, velocity.northMps)
            : 0;
        });
      }
      let positionMode = "VERTICAL_ONLY";
      let imuAssistEndElapsedSec = null;
      if(
        useGpsForTrajectory &&
        GYRO_ABSOLUTE_TRAJECTORY_ENABLED &&
        gpsAvailable &&
        rawPoints.length > 20 &&
        gpsFixes.length > 1
      ){
        const gpsFixMetric = (fix)=>({
          fix,
          eastM:(fix.lon - baseLon) * metersPerLon,
          northM:(fix.lat - baseLat) * 111320
        });
        const fixMetrics = gpsFixes.map(gpsFixMetric);
        const firstMoved = fixMetrics.find((entry)=>
          Math.hypot(entry.eastM, entry.northM) >= 2.5 && entry.fix.index > 0
        );
        const headingReference = fixMetrics.reduce((best, entry)=>
          Math.hypot(entry.eastM, entry.northM) > Math.hypot(best.eastM, best.northM)
            ? entry
            : best
        , fixMetrics[0]);
        const headingDistanceM = Math.hypot(headingReference.eastM, headingReference.northM);

        if(firstMoved && headingDistanceM >= 5){
          const launchElapsedSec = rawPoints[0].elapsedSec;
          const upSum = [0, 0, 0];
          let upSamples = 0;
          rawPoints.forEach((point)=>{
            if((point.elapsedSec - launchElapsedSec) > 0.25) return;
            const magnitude = Math.hypot(point.ax, point.ay, point.az);
            if(!isFinite(magnitude) || magnitude < 1.5 || magnitude > 8) return;
            upSum[0] += point.ax / magnitude;
            upSum[1] += point.ay / magnitude;
            upSum[2] += point.az / magnitude;
            upSamples++;
          });
          const up = normalize3(upSamples ? upSum : [rawPoints[0].ax, rawPoints[0].ay, rawPoints[0].az]);
          if(up){
            const seed = Math.abs(up[0]) < 0.85 ? [1, 0, 0] : [0, 0, 1];
            const seedDotUp = dot3(seed, up);
            const horizontalX = normalize3([
              seed[0] - (up[0] * seedDotUp),
              seed[1] - (up[1] * seedDotUp),
              seed[2] - (up[2] * seedDotUp)
            ]);
            const horizontalY = horizontalX ? normalize3(cross3(up, horizontalX)) : null;
            if(horizontalX && horizontalY){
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
                const previous = rawPoints[index - 1];
                const dt = Math.max(0.001, Math.min(0.05, point.elapsedSec - previous.elapsedSec));
                const gx = isFinite(point.gx) ? point.gx * DEG_TO_RAD : 0;
                const gy = isFinite(point.gy) ? point.gy * DEG_TO_RAD : 0;
                const gz = isFinite(point.gz) ? point.gz * DEG_TO_RAD : 0;
                const qw = quat[0], qx = quat[1], qy = quat[2], qz = quat[3];
                quat = [
                  qw + (0.5 * ((-qx * gx) - (qy * gy) - (qz * gz)) * dt),
                  qx + (0.5 * (( qw * gx) + (qy * gz) - (qz * gy)) * dt),
                  qy + (0.5 * (( qw * gy) - (qx * gz) + (qz * gx)) * dt),
                  qz + (0.5 * (( qw * gz) + (qx * gy) - (qy * gx)) * dt)
                ];
                const quatMagnitude = Math.hypot(quat[0], quat[1], quat[2], quat[3]);
                if(quatMagnitude > 1e-9) quat = quat.map((value)=>value / quatMagnitude);

                const accelMagnitude = Math.hypot(point.ax, point.ay, point.az);
                const worldAccel = rotateByQuat(quat, [point.ax, point.ay, point.az]);
                let accelX = dot3(worldAccel, horizontalX) * 9.80665;
                let accelY = dot3(worldAccel, horizontalY) * 9.80665;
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

              const transitionIndex = Math.min(rawPoints.length - 1, firstMoved.fix.index);
              const transitionPoint = rawPoints[transitionIndex];
              const imuEndDistance = Math.hypot(transitionPoint.imuX, transitionPoint.imuY);
              if(isFinite(imuEndDistance) && imuEndDistance >= 1){
                const imuHeading = Math.atan2(transitionPoint.imuY, transitionPoint.imuX);
                const gpsHeading = Math.atan2(headingReference.northM, headingReference.eastM);
                const headingDelta = gpsHeading - imuHeading;
                const cosHeading = Math.cos(headingDelta);
                const sinHeading = Math.sin(headingDelta);
                const maximumEstimateM = Math.max(5, headingDistanceM * 0.9);
                const estimateScale = imuEndDistance > maximumEstimateM
                  ? maximumEstimateM / imuEndDistance
                  : 1;
                const rotateEstimate = (point)=>({
                  eastM:((point.imuX * cosHeading) - (point.imuY * sinHeading)) * estimateScale,
                  northM:((point.imuX * sinHeading) + (point.imuY * cosHeading)) * estimateScale
                });
                for(let index = 0; index <= transitionIndex; index++){
                  const estimate = rotateEstimate(rawPoints[index]);
                  rawPoints[index].eastM = estimate.eastM;
                  rawPoints[index].northM = estimate.northM;
                  rawPoints[index].positionSource = index === 0 ? "GPS_ANCHOR" : "IMU_ESTIMATE";
                }
                const estimateAtTransition = rotateEstimate(transitionPoint);
                const correctionEndIndex = Math.max(transitionIndex + 1, headingReference.fix.index);
                const gpsBridgeEastM = headingReference.eastM - transitionPoint.gpsEastM;
                const gpsBridgeNorthM = headingReference.northM - transitionPoint.gpsNorthM;
                const fusedBridgeEastM = headingReference.eastM - estimateAtTransition.eastM;
                const fusedBridgeNorthM = headingReference.northM - estimateAtTransition.northM;
                const gpsBridgeDistanceM = Math.hypot(gpsBridgeEastM, gpsBridgeNorthM);
                const fusedBridgeDistanceM = Math.hypot(fusedBridgeEastM, fusedBridgeNorthM);
                const bridgeScale = gpsBridgeDistanceM > 1e-6
                  ? fusedBridgeDistanceM / gpsBridgeDistanceM
                  : 0;
                const bridgeHeadingDelta = Math.atan2(fusedBridgeNorthM, fusedBridgeEastM) -
                  Math.atan2(gpsBridgeNorthM, gpsBridgeEastM);
                const bridgeCos = Math.cos(bridgeHeadingDelta);
                const bridgeSin = Math.sin(bridgeHeadingDelta);
                for(let index = transitionIndex + 1; index < rawPoints.length; index++){
                  const point = rawPoints[index];
                  if(index <= correctionEndIndex){
                    const gpsDeltaEastM = point.gpsEastM - transitionPoint.gpsEastM;
                    const gpsDeltaNorthM = point.gpsNorthM - transitionPoint.gpsNorthM;
                    point.eastM = estimateAtTransition.eastM + bridgeScale * (
                      (gpsDeltaEastM * bridgeCos) - (gpsDeltaNorthM * bridgeSin)
                    );
                    point.northM = estimateAtTransition.northM + bridgeScale * (
                      (gpsDeltaEastM * bridgeSin) + (gpsDeltaNorthM * bridgeCos)
                    );
                    point.positionSource = "IMU_GPS_BLEND";
                  }else{
                    point.eastM = point.gpsEastM;
                    point.northM = point.gpsNorthM;
                    point.positionSource = "GPS";
                  }
                }
                positionMode = "IMU_GPS_FUSION";
                imuAssistEndElapsedSec = transitionPoint.elapsedSec - launchElapsedSec;
              }
            }
          }
        }
      }

      // Absolute heading is intentionally omitted. Every report uses the same
      // launch-relative model-rocket frame regardless of GPS availability.
      if(rawPoints.length > 1){
        const launchElapsedSec = rawPoints[0].elapsedSec;
        const launchAltitudeM = rawPoints[0].altitudeM;
        const upSum = [0, 0, 0];
        let upSamples = 0;
        rawPoints.forEach((point)=>{
          if((point.elapsedSec - launchElapsedSec) > 0.25) return;
          const magnitude = Math.hypot(point.ax, point.ay, point.az);
          if(!isFinite(magnitude) || magnitude < 1.2 || magnitude > 25) return;
          upSum[0] += point.ax / magnitude;
          upSum[1] += point.ay / magnitude;
          upSum[2] += point.az / magnitude;
          upSamples++;
        });
        const firstAccel = rawPoints.find((point)=>
          isFinite(point.ax) && isFinite(point.ay) && isFinite(point.az) &&
          Math.hypot(point.ax, point.ay, point.az) > 0.1
        );
        const up = normalize3(upSamples
          ? upSum
          : (firstAccel ? [firstAccel.ax, firstAccel.ay, firstAccel.az] : [0, 0, 1]));
        if(up){
          const seed = Math.abs(up[0]) < 0.85 ? [1, 0, 0] : [0, 0, 1];
          const seedDotUp = dot3(seed, up);
          const horizontalX = normalize3([
            seed[0] - (up[0] * seedDotUp),
            seed[1] - (up[1] * seedDotUp),
            seed[2] - (up[2] * seedDotUp)
          ]);
          const horizontalZ = horizontalX ? normalize3(cross3(up, horizontalX)) : null;
          if(horizontalX && horizontalZ){
            let quat = [1, 0, 0, 0];
            let velocityX = 0;
            let velocityZ = 0;
            let positionX = 0;
            let positionZ = 0;
            let filteredAccelX = 0;
            let filteredAccelZ = 0;
            let filteredVerticalSpeed = 0;
            let filteredVerticalAccelMps2 = 0;
            let fusedVerticalSpeedMps = 0;
            let speedEstimatorBurnout = false;
            let lowThrustHoldSec = 0;
            let apogeePointIndex = 0;
            let apogeeAltitudeM = -Infinity;
            rawPoints.forEach((candidatePoint, candidateIndex)=>{
              if(candidatePoint.altitudeM > apogeeAltitudeM){
                apogeeAltitudeM = candidatePoint.altitudeM;
                apogeePointIndex = candidateIndex;
              }
            });
            rawPoints[0].eastM = 0;
            rawPoints[0].northM = 0;
            rawPoints[0].positionSource = "IMU_LOCAL";
            rawPoints[0].horizontalSpeedMps = 0;
            rawPoints[0].verticalSpeedMps = 0;
            for(let index = 1; index < rawPoints.length; index++){
              const point = rawPoints[index];
              const previous = rawPoints[index - 1];
              const dt = Math.max(0.001, Math.min(0.05, point.elapsedSec - previous.elapsedSec));
              const gx = isFinite(point.gx) ? point.gx * DEG_TO_RAD : 0;
              const gy = isFinite(point.gy) ? point.gy * DEG_TO_RAD : 0;
              const gz = isFinite(point.gz) ? point.gz * DEG_TO_RAD : 0;
              const qw = quat[0], qx = quat[1], qy = quat[2], qz = quat[3];
              quat = [
                qw + (0.5 * ((-qx * gx) - (qy * gy) - (qz * gz)) * dt),
                qx + (0.5 * (( qw * gx) + (qy * gz) - (qz * gy)) * dt),
                qy + (0.5 * (( qw * gy) - (qx * gz) + (qz * gx)) * dt),
                qz + (0.5 * (( qw * gz) + (qx * gy) - (qy * gx)) * dt)
              ];
              const quatMagnitude = Math.hypot(quat[0], quat[1], quat[2], quat[3]);
              if(quatMagnitude > 1e-9) quat = quat.map((value)=>value / quatMagnitude);

              let phaseName = FLIGHT_PHASE_CODE_NAMES[point.flightPhaseCode] || "";
              const rawVerticalSpeed = (point.altitudeM - previous.altitudeM) / dt;
              filteredVerticalSpeed += (
                clampLocal(rawVerticalSpeed, -120, 120) - filteredVerticalSpeed
              ) * (1 - Math.exp(-dt / 0.24));
              if(!phaseName){
                if((point.elapsedSec - launchElapsedSec) < 2.2) phaseName = FLIGHT_PHASES.POWERED_FLIGHT;
                else phaseName = filteredVerticalSpeed >= -0.5 ? FLIGHT_PHASES.COASTING : FLIGHT_PHASES.DESCENT;
              }
              const dynamics = GYRO_LOCAL_PHASE_DYNAMICS[phaseName] ||
                GYRO_LOCAL_PHASE_DYNAMICS.COASTING;
              const launchAgeSec = Math.max(0, point.elapsedSec - launchElapsedSec);

              let accelX = 0;
              let accelZ = 0;
              let verticalAccelMps2 = 0;
              const accelNormG = Math.hypot(point.ax, point.ay, point.az);
              if(phaseName !== FLIGHT_PHASES.PRE_FLIGHT &&
                 phaseName !== FLIGHT_PHASES.LANDED &&
                 isFinite(accelNormG) && accelNormG >= 0.03 && accelNormG <= 25){
                const worldSpecificForceG = rotateByQuat(
                  quat,
                  [point.ax, point.ay, point.az]
                );
                // horizontalX/Z are orthogonal to the launch gravity vector,
                // so their projections are already gravity-free.
                accelX = dot3(worldSpecificForceG, horizontalX) * GYRO_IMU_GRAVITY_MPS2;
                accelZ = dot3(worldSpecificForceG, horizontalZ) * GYRO_IMU_GRAVITY_MPS2;
                verticalAccelMps2 = (
                  dot3(worldSpecificForceG, up) - 1
                ) * GYRO_IMU_GRAVITY_MPS2;
              }
              const accelMagnitude = Math.hypot(accelX, accelZ);
              if(accelMagnitude > GYRO_FUSION_ACCEL_CLAMP_MPS2){
                const accelScale = GYRO_FUSION_ACCEL_CLAMP_MPS2 / accelMagnitude;
                accelX *= accelScale;
                accelZ *= accelScale;
              }
              const accelAlpha = 1 - Math.exp(-dt / dynamics.accelTau);
              filteredAccelX += (accelX - filteredAccelX) * accelAlpha;
              filteredAccelZ += (accelZ - filteredAccelZ) * accelAlpha;
              verticalAccelMps2 = clampLocal(
                verticalAccelMps2,
                -Math.min(30, GYRO_FUSION_ACCEL_CLAMP_MPS2),
                Math.min(30, GYRO_FUSION_ACCEL_CLAMP_MPS2)
              );
              filteredVerticalAccelMps2 += (
                verticalAccelMps2 - filteredVerticalAccelMps2
              ) * accelAlpha;
              if(
                phaseName === FLIGHT_PHASES.COASTING ||
                phaseName === FLIGHT_PHASES.DESCENT ||
                phaseName === FLIGHT_PHASES.LANDED
              ){
                speedEstimatorBurnout = true;
              }else if(!speedEstimatorBurnout && launchAgeSec >= 0.25){
                if(isFinite(accelNormG) && accelNormG < 1.15){
                  lowThrustHoldSec += dt;
                  if(lowThrustHoldSec >= 0.12) speedEstimatorBurnout = true;
                }else{
                  lowThrustHoldSec = 0;
                }
              }

              let horizontalRangeLimitM = NaN;
              if(phaseName === FLIGHT_PHASES.PRE_FLIGHT){
                velocityX = 0;
                velocityZ = 0;
                fusedVerticalSpeedMps = 0;
              }else{
                let horizontalAcceptance = 1;
                if(phaseName === FLIGHT_PHASES.POWERED_FLIGHT){
                  const poweredAgeSec = Math.max(0, point.elapsedSec - launchElapsedSec);
                  horizontalAcceptance = getModelRocketLaunchHorizontalAcceptance(
                    poweredAgeSec,
                    Math.max(0, point.altitudeM - launchAltitudeM)
                  );
                }
                if(phaseName === FLIGHT_PHASES.LANDED){
                  velocityX = 0;
                  velocityZ = 0;
                  fusedVerticalSpeedMps = 0;
                }else{
                  const barometricVerticalSpeedMps = Number(
                    verticalSpeeds[point.sourceIndex]
                  );
                  fusedVerticalSpeedMps = updateReportVerticalSpeedMps(
                    fusedVerticalSpeedMps,
                    filteredVerticalAccelMps2,
                    barometricVerticalSpeedMps,
                    dt,
                    {
                      powered:!speedEstimatorBurnout &&
                        phaseName === FLIGHT_PHASES.POWERED_FLIGHT,
                      coastingAscent:speedEstimatorBurnout,
                      established:launchAgeSec >= 0.45,
                      currentAltitudeM:point.altitudeM,
                      apogeeAltitudeM,
                      hasFutureApogee:index < apogeePointIndex
                    }
                  );
                }

                const rocketAxisWorld = normalize3(rotateByQuat(quat, up)) || up;
                const timeSinceApogeeSec = index > apogeePointIndex
                  ? Math.max(
                    0,
                    point.elapsedSec - rawPoints[apogeePointIndex].elapsedSec
                  )
                  : 0;
                horizontalRangeLimitM = getModelRocketHorizontalRangeLimitM({
                  phase:phaseName,
                  altitudeM:Math.max(0, point.altitudeM - launchAltitudeM),
                  apogeeAltitudeM:Math.max(0, apogeeAltitudeM - launchAltitudeM),
                  timeSinceApogeeSec,
                  gpsRangeEnvelopeM:point.gpsRangeEnvelopeM,
                  gpsAccuracyM:point.gpsAccuracyM
                });
                const horizontalMotion = updateModelRocketHorizontalMotion(
                  {velocityX, velocityZ, positionX, positionZ},
                  {
                    dtSec:dt,
                    phase:phaseName,
                    verticalSpeedMps:fusedVerticalSpeedMps,
                    axisX:dot3(rocketAxisWorld, horizontalX),
                    axisZ:dot3(rocketAxisWorld, horizontalZ),
                    axisUp:dot3(rocketAxisWorld, up),
                    accelX:filteredAccelX,
                    accelZ:filteredAccelZ,
                    horizontalAcceptance,
                    horizontalRangeLimitM,
                    horizontalRangeTargetM:point.gpsRangeEnvelopeM,
                    rangeCorrectionAlpha:1 - Math.exp(-dt / 0.9),
                    anchorX:0,
                    anchorZ:0
                  }
                );
                velocityX = horizontalMotion.velocityX;
                velocityZ = horizontalMotion.velocityZ;
                positionX = horizontalMotion.positionX;
                positionZ = horizontalMotion.positionZ;
              }
              point.eastM = positionX;
              point.northM = positionZ;
              point.positionSource = "IMU_LOCAL";
              point.horizontalSpeedMps = Math.hypot(velocityX, velocityZ);
              point.verticalSpeedMps = fusedVerticalSpeedMps;
              point.horizontalRangeLimitM = horizontalRangeLimitM;
            }
            positionMode = "IMU_LOCAL";
            imuAssistEndElapsedSec = null;
          }
        }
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
      return {gpsAvailable, positionMode, imuAssistEndElapsedSec, rawTrajectorySpeedMps, trajectorySpeedMps};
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
          "STAGE SEP  T+" + stageSeparationTPlusSec.toFixed(3) + " s · " +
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
          "EJECTION  T+" + ejectionTPlusSec.toFixed(3) + " s · " +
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

        series.forEach((entry, seriesIndex)=>{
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
          segments.forEach((segment)=>{
            ctx.beginPath();
            segment.forEach((point, index)=>{
              const x = mapX(point.time), y = mapY(point.value);
              if(index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            });
            ctx.stroke();
          });
          ctx.shadowBlur = 0;
          ctx.strokeStyle = color;
          ctx.lineWidth = series.length === 1 ? 5.5 : 4.5;
          if(entry.dashed) ctx.setLineDash([12, 8]);
          segments.forEach((segment)=>{
            ctx.beginPath();
            segment.forEach((point, index)=>{
              const x = mapX(point.time), y = mapY(point.value);
              if(index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            });
            ctx.stroke();
          });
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

    function markReportExported(){
      reportExportedRevision = logDataRevision;
      reportExportedOnce = true;
      updateExportGuardUi();
    }

    function exportFlightReport(requestedReportFormat){
      const now = new Date();
      const pad = (n)=>String(n).padStart(2,"0");
      const fileDateSuffix = (date)=>
        date.getFullYear().toString()+
        pad(date.getMonth()+1)+pad(date.getDate())+"_"+pad(date.getHours())+pad(date.getMinutes())+pad(date.getSeconds());
      const safeName = (s)=>String(s || "UNKNOWN").trim().replace(/\s+/g,"_").replace(/[^a-zA-Z0-9._-]/g,"");
      const usingReplayExport = !!(isReplayScreenActive && replayState && Array.isArray(replayState.samples) && replayState.samples.length > 0);
      const sourceExportRows = usingReplayExport ? buildReplayExportRows() : (Array.isArray(logData) ? logData.slice() : []);
      if(!sourceExportRows.length){
        showToast("저장할 데이터가 없습니다\n보드를 연결하거나 비행 기록을 먼저 불러오세요.", "warn");
        return;
      }
      const replayExportMode = usingReplayExport
        ? (replayState.dataMode || inferReplayDataMode(replayState.samples))
        : null;
      const hasRecordedFlightPhase = sourceExportRows.some(row=>flightPhaseCodeFromExportRow(row) >= 1);
      const flightExportMode = isFlightModeUi() || replayExportMode === "flight" || hasRecordedFlightPhase;
      const motorLabel = safeName(selectedMotorName || (el.missionName && el.missionName.value) || "NO_MOTOR");
      const testLabel = safeName((el.missionTestCount && el.missionTestCount.value) || "NA");
      const exportDigits = getStorageExportDigits();
      const exportMetric = (value)=>{
        const rounded = roundFixedNumber(value, exportDigits);
        return rounded == null ? "" : rounded;
      };
      const exportMetricText = (value)=>{
        const rounded = roundFixedNumber(value, exportDigits);
        return rounded == null ? "-" : rounded;
      };
      const flightRecordWindow = flightExportMode ? selectFlightRecordWindow(sourceExportRows) : null;
      const exportRows = flightExportMode ? flightRecordWindow.rows : sourceExportRows;
      if(flightExportMode && !exportRows.length){
        showToast("보고서를 만들 수 없습니다\n데이터에서 비행이 시작된 시점을 찾지 못했습니다.", "warn", {key:"flight-export-window"});
        return;
      }
      if(flightExportMode && !flightRecordWindow.landed){
        showToast("착지 기록이 없습니다\n마지막으로 받은 데이터까지 보고서에 넣습니다.", "notice", {key:"flight-export-incomplete"});
      }
      const exportStartMs = Date.parse(exportRows[0].time);
      const exportEndMs = Date.parse(exportRows[exportRows.length - 1].time);
      const detectedLaunchTimeMs = flightExportMode &&
        flightRecordWindow.launchTimeMs != null &&
        isFinite(Number(flightRecordWindow.launchTimeMs))
        ? Number(flightRecordWindow.launchTimeMs)
        : exportStartMs;
      const hasRecordedCalendarTime = isFinite(exportStartMs);
      const reportReferenceDate = flightExportMode && hasRecordedCalendarTime
        ? new Date(detectedLaunchTimeMs)
        : now;
      const fnameSuffix = flightExportMode && !hasRecordedCalendarTime
        ? "NO_DATE"
        : fileDateSuffix(reportReferenceDate);
      const filenamePrefix = flightExportMode ? "ALTIS_FLASH_FLIGHT_" : "ALTIS_FLASH_DAQ_";
      const filenameSubject = flightExportMode ? "AVIONICS" : motorLabel;
      const filenameBase = filenamePrefix + filenameSubject + "_T" + testLabel + "_" + fnameSuffix + "_data";
      const filenameXlsx = filenameBase + ".xlsx";
      const filenameDocx = filenameBase + ".docx";
      const filenameEng = filenameBase + ".eng";
      const filenameZip = filenameBase + ".zip";

      const hasIgnitionWindowLive =
        ignitionAnalysis &&
        ignitionAnalysis.windowStartMs!=null &&
        ignitionAnalysis.windowEndMs!=null &&
        ignitionAnalysis.thresholdMs!=null &&
        ignitionAnalysis.lastAboveMs!=null;
      const hasIgnitionWindow = hasIgnitionWindowLive || usingReplayExport;

      const windowStartMs = hasIgnitionWindowLive
        ? ignitionAnalysis.windowStartMs
        : (isFinite(exportStartMs) ? exportStartMs : null);
      const windowEndMs = hasIgnitionWindowLive
        ? ignitionAnalysis.windowEndMs
        : (isFinite(exportEndMs) ? exportEndMs : null);
      const windowStartElapsedMs = (hasIgnitionWindowLive && isFinite(Number(firstSampleMs)))
        ? Math.max(0, Number(windowStartMs) - Number(firstSampleMs))
        : null;
      const windowEndElapsedMs = (hasIgnitionWindowLive && isFinite(Number(firstSampleMs)))
        ? Math.max(0, Number(windowEndMs) - Number(firstSampleMs))
        : null;
      const rowInIgnitionWindow = (row, parsedMs)=>{
        if(!hasIgnitionWindow) return false;
        if(hasIgnitionWindowLive){
          const elapsed = Number(row && row.elapsed);
          if(
            isFinite(elapsed) &&
            windowStartElapsedMs != null &&
            windowEndElapsedMs != null &&
            isFinite(windowStartElapsedMs) &&
            isFinite(windowEndElapsedMs)
          ){
            return elapsed >= windowStartElapsedMs && elapsed <= windowEndElapsedMs;
          }
        }
        return isFinite(parsedMs) && parsedMs>=windowStartMs && parsedMs<=windowEndMs;
      };

      const delayRounded = roundFixedNumber(ignitionAnalysis.delaySec, exportDigits);
      const durRounded = roundFixedNumber(ignitionAnalysis.durationSec, exportDigits);

      const missionMotor = (selectedMotorName || (el.missionName && el.missionName.value) || "").trim();
      const missionDiameterMm = parseFloat(el.missionMotorDia && el.missionMotorDia.value);
      const missionLengthMm = parseFloat(el.missionMotorLen && el.missionMotorLen.value);
      const missionDelaySec = parseFloat(el.missionIgnDelay && el.missionIgnDelay.value);
      const missionGrainMassG = parseFloat(el.missionGrainMass && el.missionGrainMass.value);
      const missionTotalMassG = parseFloat(el.missionTotalMass && el.missionTotalMass.value);
      const missionVendor = (el.missionVendor && el.missionVendor.value) ? el.missionVendor.value.trim() : "";
      const calcNiceUnit = (min, max, targetTicks)=>{
        if(!isFinite(min) || !isFinite(max)) return null;
        const range = max - min;
        if(!(range > 0)) return null;
        const rough = range / targetTicks;
        const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
        const n = rough / pow10;
        let step;
        if(n <= 1) step = 1;
        else if(n <= 2) step = 2;
        else if(n <= 5) step = 5;
        else step = 10;
        return step * pow10;
      };
      const axisMinMax = (min, max, step)=>{
        if(!isFinite(min) || !isFinite(max) || !isFinite(step) || !(step > 0)) return {min:null, max:null};
        const low = (min >= 0) ? 0 : Math.floor(min / step) * step;
        const high = Math.ceil(max / step) * step;
        return {min:low, max:high};
      };

      let thrustMin = Infinity;
      let thrustMax = -Infinity;
      let thrustSum = 0;
      let thrustCount = 0;
      let thrustNMin = Infinity;
      let thrustNMax = -Infinity;
      let thrustNSum = 0;
      let thrustNCount = 0;
      let pressureMin = Infinity;
      let pressureMax = -Infinity;
      let pressureSum = 0;
      let pressureCount = 0;
      let baseElapsedSec = null;
      let xMaxSec = null;
      let xDeltaSum = 0;
      let xDeltaCount = 0;
      let lastXVal = null;

      const KGF_TO_N = 9.80665;
      const t0ms = Date.parse(exportRows[0].time);
      const rowRelSeconds = (row, parsedMs)=>{
        if(row && row.elapsed != null && isFinite(Number(row.elapsed))){
          return Number(row.elapsed) / 1000;
        }
        if(t0ms!=null && isFinite(parsedMs)) return (parsedMs - t0ms) / 1000;
        return "";
      };
      const rowFiniteOrNaN = (value)=>{
        if(value == null) return NaN;
        const n = Number(value);
        return isFinite(n) ? n : NaN;
      };
      const engRows = [];
      let engBaseSec = null;
      let engBaseMs = null;

      const summaryRows = [
        [t("hdrTimeIso"), t("hdrMessage"), t("hdrIgnWindow"), t("hdrIgnDelay"), t("hdrBurn"), t("hdrThreshold"), t("hdrAvgThrust"), t("hdrMaxThrust"), t("hdrAvgThrustN"), t("hdrMaxThrustN"), t("hdrAvgPressure"), t("hdrMaxPressure")],
        [
          now.toISOString(),
          hasIgnitionWindow ? t("ignWindowDetected") : t("ignWindowNone"),
          hasIgnitionWindow ? 1 : 0,
          delayRounded != null ? delayRounded : "",
          durRounded != null ? durRounded : "",
          exportMetric(IGN_PRESSURE_BURN_THRESHOLD_MPA),
          "",
          "",
          "",
          "",
          "",
          ""
        ],
        [],
        [t("hdrElapsedMs"), t("hdrThrust"), t("hdrThrustN"), t("hdrPressure"), "time_axis"]
      ];

      const eventRows = [[t("hdrTimeIso"), t("hdrTag"), t("hdrMessage")]];
      for(const e of eventLog){
        eventRows.push([e.time || "", e.tag || "", e.message || ""]);
      }

      const rawRows = [[
        t("hdrTimeIso"), "ORIGIN", t("hdrThrust"), t("hdrThrustN"), t("hdrPressure"),
        t("hdrGpsLat"), t("hdrGpsLon"), t("hdrGpsAlt"),
        t("hdrAltitudeM"), t("hdrSpeedMps"),
        t("hdrAccelX"), t("hdrAccelY"), t("hdrAccelZ"),
        t("hdrGyroX"), t("hdrGyroY"), t("hdrGyroZ"),
        t("hdrLoopMs"), t("hdrElapsedMs"), t("hdrHxHz"), t("hdrCpuUs"), t("hdrSwitch"), t("hdrIgnOk"), t("hdrRelay"),
        t("hdrIgs"), t("hdrState"), t("hdrTdMs"), t("hdrRelTime"), t("hdrIgnWindowFlag")
      ]];

      if(flightExportMode){
        exportAvionicsReport();
        return;
      }

      if(requestedReportFormat === "docx"){
        showToast("Word 보고서를 만들 수 없습니다\nFlight 모드의 비행 데이터가 필요합니다.", "notice", {key:"docx-flight-only"});
        return;
      }
      exportDaqReport();

      function exportAvionicsReport(){
        let altMin = Infinity;
        let altMax = -Infinity;
        let speedMin = Infinity;
        let speedMax = -Infinity;
        let ascentAccelMin = Infinity;
        let ascentAccelMax = -Infinity;
        let gyroMin = Infinity;
        let gyroMax = -Infinity;
        let maxAltitude = null;
        let maxSpeed = null;
        let xMaxSec = null;
        let xDeltaSum = 0;
        let xDeltaCount = 0;
        let lastXVal = null;
        const flightRows = [[
          t("hdrElapsedMs"), t("hdrFlightPhase"), t("hdrAltitudeM"), "FLIGHT_ACCEL_G", "SPEED_MPS",
          "DESCENT_SPEED_MPS", "TERMINAL_SPEED_MPS", "time_axis",
          "GYRO_X_DPS", "GYRO_Y_DPS", "GYRO_Z_DPS"
        ]];
        const flightEventRows = buildStoredFlightEventRows(sourceExportRows, flightRecordWindow);
        const flightRawRows = [[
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
          "TRANSITION_REASON", "TRANSITION_AT_MS", "BACKUP_EXECUTED"
        ]];

        let reportGpsAltBase = null;
        const reportTimeMsValues = exportRows.map((row, index)=>{
          if(row && row.elapsed != null && isFinite(Number(row.elapsed))){
            return Number(row.elapsed);
          }
          const parsedMs = Date.parse(row && row.time);
          return isFinite(parsedMs) ? parsedMs : (index * 10);
        });
        const reportRawAltitudeMValues = exportRows.map((row)=>{
          const directAltitudeM = rowFiniteOrNaN(row && row.alt_m);
          if(isFinite(directAltitudeM)) return directAltitudeM;
          const gpsAltitudeM = rowFiniteOrNaN(row && row.gps_alt);
          if(!isFinite(gpsAltitudeM)) return NaN;
          if(reportGpsAltBase == null) reportGpsAltBase = gpsAltitudeM;
          return gpsAltitudeM - reportGpsAltBase;
        });
        const reportAltitudeMValues = buildPressureRobustAltitudeSeries(
          reportTimeMsValues,
          reportRawAltitudeMValues
        );
        const reportAltitudeRateMps = deriveAltitudeSpeedSeries(
          reportTimeMsValues,
          reportAltitudeMValues,
          2400
        );
        const reportAltitudeSpeedMps = reportAltitudeRateMps.map((rateMps)=>{
          const rate = Number(rateMps);
          return isFinite(rate) ? rate : NaN;
        });
        const reportFastAltitudeSpeedMps = deriveAltitudeSpeedSeries(
          reportTimeMsValues,
          reportAltitudeMValues,
          600
        ).map((rateMps)=>{
          const rate = Number(rateMps);
          return isFinite(rate) ? rate : NaN;
        });
        let reportApogeeIndex = -1;
        let reportApogeeAltitudeM = -Infinity;
        reportAltitudeMValues.forEach((altitudeM, index)=>{
          const altitude = Number(altitudeM);
          if(isFinite(altitude) && altitude > reportApogeeAltitudeM){
            reportApogeeAltitudeM = altitude;
            reportApogeeIndex = index;
          }
        });
        let reportDescentSpeedMps = reportAltitudeSpeedMps.map((speedMps, index)=>{
          const speed = Number(speedMps);
          if(!isFinite(speed) || speed >= 0) return NaN;
          const phaseCode = flightPhaseCodeFromExportRow(exportRows[index]);
          const phaseConfirmsDescent = phaseCode === 3;
          const phaseUnavailable = phaseCode < 0;
          const afterApogee = reportApogeeIndex >= 0 && index >= reportApogeeIndex;
          return (phaseConfirmsDescent || (phaseUnavailable && afterApogee)) ? Math.abs(speed) : NaN;
        });
        let terminalSpeedMps = reportDescentSpeedMps.reduce((maxValue, speedMps)=>{
          const speed = Number(speedMps);
          return isFinite(speed) ? Math.max(maxValue, speed) : maxValue;
        }, 0);
        if(!(terminalSpeedMps > 0)){
          reportDescentSpeedMps = reportAltitudeSpeedMps.map((speedMps, index)=>{
            const speed = Number(speedMps);
            const afterApogee = reportApogeeIndex >= 0 && index >= reportApogeeIndex;
            return isFinite(speed) && speed < 0 && afterApogee ? Math.abs(speed) : NaN;
          });
          terminalSpeedMps = reportAltitudeSpeedMps.reduce((maxValue, speedMps, index)=>{
            const speed = Number(speedMps);
            const afterApogee = reportApogeeIndex >= 0 && index >= reportApogeeIndex;
            return isFinite(speed) && speed < 0 && afterApogee
              ? Math.max(maxValue, Math.abs(speed))
              : maxValue;
          }, 0);
        }
        const reportTerminalSpeedMps = reportDescentSpeedMps.map((speedMps)=>
          isFinite(Number(speedMps)) && terminalSpeedMps > 0 ? terminalSpeedMps : NaN
        );
        const launchElapsedSec = flightRecordWindow.launchElapsedMs != null &&
          isFinite(Number(flightRecordWindow.launchElapsedMs))
          ? (Number(flightRecordWindow.launchElapsedMs) / 1000)
          : null;
        const firstExportElapsedSec = exportRows[0] && isFinite(Number(exportRows[0].elapsed))
          ? (Number(exportRows[0].elapsed) / 1000)
          : null;
        const launchTimeIso = hasRecordedCalendarTime && isFinite(detectedLaunchTimeMs)
          ? new Date(detectedLaunchTimeMs).toISOString()
          : "";
        const trajectory3d = buildFlightTrajectory3dArtifact(
          exportRows,
          reportAltitudeMValues,
          launchTimeIso,
          launchElapsedSec,
          reportFastAltitudeSpeedMps
        );
        const reportActualSpeedMps = exportRows.map((row, index)=>{
          const recordedSpeedSource = String(
            row && row.actual_speed_source || ""
          ).trim().toUpperCase();
          const recordedSpeedIsTrusted =
            !usingReplayExport ||
            recordedSpeedSource === "IMPORTED" ||
            recordedSpeedSource === "SENSOR" ||
            recordedSpeedSource === "GPS";
          const recordedSpeedMps = recordedSpeedIsTrusted
            ? rowFiniteOrNaN(row && (row.actual_speed_mps ?? row.speed_mps))
            : NaN;
          const trajectorySpeedMps = rowFiniteOrNaN(
            trajectory3d && Array.isArray(trajectory3d.actualSpeedMps)
              ? trajectory3d.actualSpeedMps[index]
              : NaN
          );
          return selectReportScalarSpeedMps(
            recordedSpeedMps,
            trajectorySpeedMps,
            recordedSpeedIsTrusted
          );
        });

        for(let rowIndex = 0; rowIndex < exportRows.length; rowIndex++){
          const row = exportRows[rowIndex];
          const ms = Date.parse(row.time);
          const altVal = reportAltitudeMValues[rowIndex];
          const speedVal = reportActualSpeedMps[rowIndex];
          const descentSpeedVal = reportDescentSpeedMps[rowIndex];
          const terminalSpeedVal = reportTerminalSpeedMps[rowIndex];
          const axVal = rowFiniteOrNaN(row.ax);
          const ayVal = rowFiniteOrNaN(row.ay);
          const azVal = rowFiniteOrNaN(row.az);
          const gxVal = rowFiniteOrNaN(row.gx);
          const gyVal = rowFiniteOrNaN(row.gy);
          const gzVal = rowFiniteOrNaN(row.gz);
          const ascentAccelVal = calcAscentAccelG(axVal, ayVal, azVal);
          const pVal = rowFiniteOrNaN(row.p);

          let xVal = "";
          if(row.elapsed != null && isFinite(Number(row.elapsed))){
            const elapsedSec = Number(row.elapsed) / 1000;
            xVal = launchElapsedSec != null
              ? (elapsedSec - launchElapsedSec)
              : (firstExportElapsedSec != null ? (elapsedSec - firstExportElapsedSec) : "");
          }else if(isFinite(ms) && isFinite(detectedLaunchTimeMs)){
            xVal = (ms - detectedLaunchTimeMs) / 1000;
          }
          if(xVal !== "" && isFinite(xVal)){
            if(lastXVal != null){
              const d = xVal - lastXVal;
              if(isFinite(d) && d > 0){
                xDeltaSum += d;
                xDeltaCount += 1;
              }
            }
            lastXVal = xVal;
            if(xMaxSec == null || xVal > xMaxSec) xMaxSec = xVal;
          }else{
            xVal = "";
          }
          const xNum = (xVal !== "" ? Number(xVal.toFixed(3)) : "");
          const xLabel = "";

          if(isFinite(altVal)){
            if(altVal < altMin) altMin = altVal;
            if(altVal > altMax) altMax = altVal;
            if(maxAltitude == null || altVal > maxAltitude) maxAltitude = altVal;
          }
          if(isFinite(speedVal)){
            if(speedVal < speedMin) speedMin = speedVal;
            if(speedVal > speedMax) speedMax = speedVal;
            if(maxSpeed == null || speedVal > maxSpeed) maxSpeed = speedVal;
          }
          if(isFinite(ascentAccelVal)){
            if(ascentAccelVal < ascentAccelMin) ascentAccelMin = ascentAccelVal;
            if(ascentAccelVal > ascentAccelMax) ascentAccelMax = ascentAccelVal;
          }
          [gxVal, gyVal, gzVal].forEach((gyroValue)=>{
            if(!isFinite(gyroValue)) return;
            if(gyroValue < gyroMin) gyroMin = gyroValue;
            if(gyroValue > gyroMax) gyroMax = gyroValue;
          });

          flightRows.push([
            xNum,
            flightPhaseTextFromExportRow(row, currentLang),
            (isFinite(altVal) ? Number(altVal.toFixed(2)) : ""),
            (isFinite(ascentAccelVal) ? Number(ascentAccelVal.toFixed(3)) : ""),
            (isFinite(speedVal) ? Number(speedVal.toFixed(2)) : ""),
            (isFinite(descentSpeedVal) ? Number(descentSpeedVal.toFixed(2)) : ""),
            (isFinite(terminalSpeedVal) ? Number(terminalSpeedVal.toFixed(2)) : ""),
            xLabel,
            (isFinite(gxVal) ? Number(gxVal.toFixed(3)) : ""),
            (isFinite(gyVal) ? Number(gyVal.toFixed(3)) : ""),
            (isFinite(gzVal) ? Number(gzVal.toFixed(3)) : "")
          ]);

          flightRawRows.push([
            row.time || "",
            dataOriginLabel(row.origin || currentDataOrigin),
            exportMetric(pVal),
            (row.gps_lat != null && isFinite(Number(row.gps_lat))) ? Number(Number(row.gps_lat).toFixed(7)) : "",
            (row.gps_lon != null && isFinite(Number(row.gps_lon))) ? Number(Number(row.gps_lon).toFixed(7)) : "",
            (row.gps_alt != null && isFinite(Number(row.gps_alt))) ? Number(Number(row.gps_alt).toFixed(2)) : "",
            isFinite(reportRawAltitudeMValues[rowIndex])
              ? Number(reportRawAltitudeMValues[rowIndex].toFixed(2))
              : "",
            isFinite(altVal) ? Number(altVal.toFixed(2)) : "",
            isFinite(speedVal) ? Number(speedVal.toFixed(2)) : "",
            isFinite(descentSpeedVal) ? Number(descentSpeedVal.toFixed(2)) : "",
            isFinite(terminalSpeedVal) ? Number(terminalSpeedVal.toFixed(2)) : "",
            (row.ax != null && isFinite(Number(row.ax))) ? Number(Number(row.ax).toFixed(3)) : "",
            (row.ay != null && isFinite(Number(row.ay))) ? Number(Number(row.ay).toFixed(3)) : "",
            (row.az != null && isFinite(Number(row.az))) ? Number(Number(row.az).toFixed(3)) : "",
            (row.gx != null && isFinite(Number(row.gx))) ? Number(Number(row.gx).toFixed(3)) : "",
            (row.gy != null && isFinite(Number(row.gy))) ? Number(Number(row.gy).toFixed(3)) : "",
            (row.gz != null && isFinite(Number(row.gz))) ? Number(Number(row.gz).toFixed(3)) : "",
            (row.lt ?? ""),
            (row.elapsed != null && isFinite(Number(row.elapsed)) ? Number(Number(row.elapsed).toFixed(0)) : ""),
            (row.ct ?? ""),
            (row.sp ?? ""),
            (row.s  ?? 0),
            (row.ic ?? 0),
            (row.r  ?? 0),
            (row.st ?? 0),
            (row.td ?? 0),
            row.flight_phase || (flightPhaseCodeFromExportRow(row) >= 0
              ? FLIGHT_PHASE_CODE_NAMES[flightPhaseCodeFromExportRow(row)]
              : ""),
            (row.deployment_state != null && isFinite(Number(row.deployment_state)))
              ? Number(row.deployment_state)
              : "",
            (row.deployment_flags != null && isFinite(Number(row.deployment_flags)))
              ? Number(row.deployment_flags)
              : "",
            (row.flight_accel_raw_g != null && isFinite(Number(row.flight_accel_raw_g)))
              ? Number(Number(row.flight_accel_raw_g).toFixed(3))
              : (isFinite(axVal) && isFinite(ayVal) && isFinite(azVal)
                ? Number(Math.sqrt((axVal * axVal) + (ayVal * ayVal) + (azVal * azVal)).toFixed(3))
                : ""),
            (row.flight_accel_filtered_g != null && isFinite(Number(row.flight_accel_filtered_g)))
              ? Number(Number(row.flight_accel_filtered_g).toFixed(3))
              : "",
            (row.flight_fast_vertical_speed_mps != null && isFinite(Number(row.flight_fast_vertical_speed_mps)))
              ? Number(Number(row.flight_fast_vertical_speed_mps).toFixed(2))
              : "",
            (row.flight_display_vertical_speed_mps != null && isFinite(Number(row.flight_display_vertical_speed_mps)))
              ? Number(Number(row.flight_display_vertical_speed_mps).toFixed(2))
              : "",
            (row.apogee_m != null && isFinite(Number(row.apogee_m)))
              ? Number(Number(row.apogee_m).toFixed(2))
              : "",
            (row.coast_hold_ms != null && isFinite(Number(row.coast_hold_ms)))
              ? Number(row.coast_hold_ms)
              : "",
            (row.descent_hold_ms != null && isFinite(Number(row.descent_hold_ms)))
              ? Number(row.descent_hold_ms)
              : "",
            (row.flight_transition_reason != null && isFinite(Number(row.flight_transition_reason)))
              ? (FLIGHT_TRANSITION_REASON_NAMES[Number(row.flight_transition_reason)] ||
                ("REASON_" + Number(row.flight_transition_reason)))
              : "",
            (row.flight_transition_at_ms != null && isFinite(Number(row.flight_transition_at_ms)))
              ? Number(row.flight_transition_at_ms)
              : "",
            (row.backup_executed != null && isFinite(Number(row.backup_executed)))
              ? Number(row.backup_executed)
              : (((Number(row.deployment_flags) || 0) & (1 << 2)) ? 1 : 0)
          ]);
        }

        const altUnit = calcNiceUnit(altMin, altMax, 6);
        const speedUnit = calcNiceUnit(speedMin, speedMax, 6);
        const ascentAccelUnit = calcNiceUnit(ascentAccelMin, ascentAccelMax, 6);
        const gyroUnit = calcNiceUnit(gyroMin, gyroMax, 6);
        const terminalSpeedUnit = calcNiceUnit(0, terminalSpeedMps, 6);
        const altAxis = axisMinMax(altMin, altMax, altUnit || 1);
        const speedAxis = axisMinMax(speedMin, speedMax, speedUnit || 1);
        const ascentAccelAxis = axisMinMax(ascentAccelMin, ascentAccelMax, ascentAccelUnit || 1);
        const gyroAxis = (isFinite(gyroMin) && isFinite(gyroMax) && gyroMax === gyroMin)
          ? {min:Math.min(0, gyroMin - 1), max:Math.max(0, gyroMax + 1)}
          : axisMinMax(gyroMin, gyroMax, gyroUnit || 1);
        const terminalSpeedAxis = axisMinMax(0, terminalSpeedMps, terminalSpeedUnit || 1);
        const xMajorUnit = 0.5;
        const minLabelIntervalSec = 5.0;
        const xLabelIntervalSec = (xMaxSec != null && isFinite(xMaxSec) && xMaxSec > 0)
          ? Math.max(minLabelIntervalSec, xMaxSec / 10)
          : minLabelIntervalSec;
        const avgDelta = (xDeltaCount > 0) ? (xDeltaSum / xDeltaCount) : null;
        const xTickSkip = (avgDelta && isFinite(avgDelta) && avgDelta > 0)
          ? Math.max(1, Math.round(xLabelIntervalSec / avgDelta))
          : 1;
        let lastLabelX = null;
        for(let i = 1; i < flightRows.length; i++){
          const x = Number(flightRows[i][0]);
          if(!isFinite(x)){
            flightRows[i][7] = "";
            continue;
          }
          const shouldShow = ((i - 1) % xTickSkip) === 0 || i === (flightRows.length - 1);
          if(!shouldShow){
            flightRows[i][7] = "";
            continue;
          }
          if(lastLabelX != null && Math.abs(x - lastLabelX) < (xLabelIntervalSec * 0.5)){
            flightRows[i][7] = "";
            continue;
          }
          flightRows[i][7] = Number(x.toFixed(1));
          lastLabelX = x;
        }
        const xMax = (xMaxSec != null && isFinite(xMaxSec)) ? Math.max(xMajorUnit, Math.ceil(xMaxSec / xMajorUnit) * xMajorUnit) : null;
        const flightChartTimesSec = flightRows.slice(1).map((row)=>row[0]);
        const flightTelemetryChartImages = buildFlightTelemetryChartImages(
          flightChartTimesSec,
          [
            {
              title:"ALTITUDE PROFILE",
              subtitle:"PRESSURE-ROBUST BAROMETRIC ALTITUDE · FLIGHT TIME",
              axisYTitle:"ALTITUDE (m)",
              yMin:altAxis.min,
              yMax:altAxis.max,
              summaryUnit:" m",
              series:[{label:"ALTITUDE", color:"#10b981", values:flightRows.slice(1).map((row)=>row[2])}]
            },
            {
              title:"VEHICLE SPEED",
              subtitle:"MODEL-CONSTRAINED BARO + IMU SPEED",
              axisYTitle:"SPEED (m/s)",
              yMin:speedAxis.min,
              yMax:speedAxis.max,
              summaryUnit:" m/s",
              series:[{label:"SPEED", color:"#3b82f6", values:flightRows.slice(1).map((row)=>row[4])}]
            },
            {
              title:"FLIGHT ACCELERATION",
              subtitle:"NET ACCELERATION · GRAVITY-REMOVED MAGNITUDE",
              axisYTitle:"NET ACCELERATION (g)",
              yMin:ascentAccelAxis.min,
              yMax:ascentAccelAxis.max,
              summaryUnit:" g",
              series:[{label:"ACCELERATION", color:"#f59e0b", values:flightRows.slice(1).map((row)=>row[3])}]
            },
            {
              title:"FLIGHT DYNAMICS",
              subtitle:"ALTITUDE / SPEED / ACCELERATION",
              axisYTitle:"NORMALIZED PROFILE (%)",
              normalizeSeries:true,
              series:[
                {label:"ALTITUDE", color:"#10b981", values:flightRows.slice(1).map((row)=>row[2])},
                {label:"SPEED", color:"#3b82f6", values:flightRows.slice(1).map((row)=>row[4])},
                {label:"ACCELERATION", color:"#f59e0b", values:flightRows.slice(1).map((row)=>row[3])}
              ]
            },
            {
              title:"DESCENT PERFORMANCE",
              subtitle:"DESCENT SPEED / TERMINAL SPEED",
              axisYTitle:"DOWNWARD SPEED (m/s)",
              yMin:Math.max(0, terminalSpeedAxis.min),
              yMax:terminalSpeedAxis.max,
              series:[
                {label:"DESCENT SPEED", color:"#0ea5e9", values:flightRows.slice(1).map((row)=>row[5])},
                {label:"TERMINAL SPEED", color:"#ef4444", dashed:true, values:flightRows.slice(1).map((row)=>row[6])}
              ]
            },
            {
              title:"GYROSCOPE",
              subtitle:"ANGULAR VELOCITY · X / Y / Z",
              axisYTitle:"ANGULAR VELOCITY (dps)",
              yMin:gyroAxis.min,
              yMax:gyroAxis.max,
              series:[
                {label:"GYRO X", color:"#ef4444", values:flightRows.slice(1).map((row)=>row[8])},
                {label:"GYRO Y", color:"#22c55e", values:flightRows.slice(1).map((row)=>row[9])},
                {label:"GYRO Z", color:"#3b82f6", values:flightRows.slice(1).map((row)=>row[10])}
              ]
            }
          ],
          launchTimeIso
        );
        const chartConfig = (flightRows.length >= 3) ? {
          sheetName:"FLIGHT_RECORD",
          drawingSheetName:"INFO",
          drawingColumns:1,
          cardStyle:"flightCard",
          renderChartsAsImages:true,
          chartImages:flightTelemetryChartImages,
          trajectoryFirst:true,
          startRow:2,
          endRow:flightRows.length,
          axisTitleX:"FLIGHT TIME (s)",
          hideXGridlines:true,
          xMajorUnit:xMajorUnit,
          xNumFmt:"0.0",
          xTickSkip:xTickSkip,
          xMin:(xMax != null ? 0 : null),
          xMax:xMax,
          xLabelCol:"H",
          trajectoryImage:trajectory3d.pngBytes,
          chart1:{
            title:"ALTITUDE PROFILE",
            subtitle:"PRESSURE-ROBUST BAROMETRIC ALTITUDE · FLIGHT TIME",
            axisYTitle:"ALTITUDE (m)",
            majorUnit:altUnit,
            yMin:altAxis.min,
            yMax:altAxis.max,
            series:[{col:"C", nameCell:"FLIGHT_RECORD!$C$1", color:"10B981"}]
          },
          chart2:{
            title:"VEHICLE SPEED",
            subtitle:"MODEL-CONSTRAINED BARO + IMU SPEED",
            axisYTitle:"SPEED (m/s)",
            majorUnit:speedUnit,
            yMin:speedAxis.min,
            yMax:speedAxis.max,
            series:[{col:"E", nameCell:"FLIGHT_RECORD!$E$1", color:"3B82F6"}]
          },
          chart3:{
            title:"FLIGHT ACCELERATION",
            subtitle:"NET ACCELERATION · GRAVITY-REMOVED MAGNITUDE",
            axisYTitle:"NET ACCELERATION (g)",
            majorUnit:ascentAccelUnit,
            yMin:ascentAccelAxis.min,
            yMax:ascentAccelAxis.max,
            series:[
              {col:"D", nameCell:"FLIGHT_RECORD!$D$1", color:"F59E0B"}
            ]
          },
          chart4:{
            title:"FLIGHT DYNAMICS",
            subtitle:"ALTITUDE / SPEED / ACCELERATION",
            axisYTitle:"VALUE",
            majorUnit:null,
            yMin:null,
            yMax:null,
            series:[
              {col:"C", nameCell:"FLIGHT_RECORD!$C$1", color:"10B981"},
              {col:"E", nameCell:"FLIGHT_RECORD!$E$1", color:"3B82F6"},
              {col:"D", nameCell:"FLIGHT_RECORD!$D$1", color:"F59E0B"}
            ]
          },
          chart5:{
            title:"DESCENT PERFORMANCE",
            subtitle:"DESCENT SPEED / TERMINAL SPEED",
            axisYTitle:"DOWNWARD SPEED (m/s)",
            majorUnit:terminalSpeedUnit,
            yMin:Math.max(0, terminalSpeedAxis.min),
            yMax:terminalSpeedAxis.max,
            series:[
              {col:"F", nameCell:"FLIGHT_RECORD!$F$1", color:"0EA5E9"},
              {col:"G", nameCell:"FLIGHT_RECORD!$G$1", color:"EF4444"}
            ]
          },
          chart6:{
            title:"GYROSCOPE",
            subtitle:"ANGULAR VELOCITY · X / Y / Z",
            axisYTitle:"ANGULAR VELOCITY (dps)",
            majorUnit:gyroUnit,
            yMin:gyroAxis.min,
            yMax:gyroAxis.max,
            series:[
              {col:"I", nameCell:"FLIGHT_RECORD!$I$1", color:"EF4444"},
              {col:"J", nameCell:"FLIGHT_RECORD!$J$1", color:"22C55E"},
              {col:"K", nameCell:"FLIGHT_RECORD!$K$1", color:"3B82F6"}
            ]
          }
        } : null;
        const infoMaxAltitude = (maxAltitude != null && isFinite(maxAltitude)) ? maxAltitude : 0;
        const infoMaxSpeed = (maxSpeed != null && isFinite(maxSpeed)) ? maxSpeed : 0;
        const formatInfoEventTPlus = (value)=>value != null && isFinite(Number(value))
          ? ("T+" + Number(value).toFixed(3) + "초")
          : "기록 없음";
        const infoRows = [
          {cells:["FLIGHT RECORD"], style:2},
          {cells:["운용 모드: AVIONICS"], style:3},
          {cells:["실험 회차: " + ((el.missionTestCount && el.missionTestCount.value) ? el.missionTestCount.value.trim() : "-")], style:3},
          {cells:["기록 범위: T+0 → " + (flightRecordWindow.landed ? "LANDED" : "LAST SAMPLE")], style:3},
          {cells:["시작 판정: " + flightRecordWindow.startReason], style:3},
          {cells:["포함 샘플: " + exportRows.length], style:3},
          {cells:["최대 고도 (m): " + exportMetricText(infoMaxAltitude)], style:3},
          {cells:["최대 실제 속도 (m/s): " + exportMetricText(infoMaxSpeed)], style:3},
          {cells:["속도 계산: 저장된 센서 속도 우선 · 없으면 IMU/기압 기반 모델 로켓 동역학 추정"], style:3},
          {cells:["종단 속도 (최대 하강 속력, m/s): " + exportMetricText(terminalSpeedMps)], style:3},
          {cells:["3D 비행 궤적: " + (
            trajectory3d.positionMode === "IMU_LOCAL"
              ? "자이로·가속도 로컬 추정 + 기압 고도 · GPS는 거리 범위 검증에만 사용"
              : (trajectory3d.positionMode === "IMU_GPS_FUSION"
              ? "초기 IMU 추정 + GPS 결합 + 기압 고도"
              : (trajectory3d.gpsAvailable ? "GPS + 고도" : "GPS 없음 · 수직 고도 프로파일"))
          )], style:3},
          {cells:["초기 수평 궤적: " + (
            trajectory3d.positionMode === "IMU_LOCAL"
              ? "발사 자세 기준 로컬 X/Z · GPS 경로/절대 방위 미사용"
              : (trajectory3d.positionMode === "IMU_GPS_FUSION"
              ? ("IMU 추정 후 T+" + Number(trajectory3d.imuAssistEndElapsedSec || 0).toFixed(3) + "초부터 GPS에 점진 수렴")
              : "GPS 좌표 사용")
          )], style:3},
          {cells:["궤적 기울기 판정: 발사 자세 대비 3° 초과부터 횡가속도 반영"], style:3},
          {cells:["궤적 동기화: 기압 고도를 시간축 기준으로 사용 · GPS는 좌표 형상이 아닌 수평 이동거리 범위만 검증"], style:3},
          {cells:["단분리 시점 (서보 CH1): " + formatInfoEventTPlus(trajectory3d.stageSeparationTPlusSec)], style:3},
          {cells:["사출 시점 (서보 CH2): " + formatInfoEventTPlus(trajectory3d.ejectionTPlusSec)], style:3},
          {cells:["이벤트 원본: BIN/텔레메트리 저장 레코드"], style:3},
          {cells:["발사 시각 (우선 감지 T+0): " + (launchTimeIso || "절대 날짜 미기록 · T+ 기준")], style:3}
        ];
        if(requestedReportFormat === "docx"){
          const reportDateText = reportReferenceDate.getFullYear() + "-" +
            pad(reportReferenceDate.getMonth() + 1) + "-" + pad(reportReferenceDate.getDate()) + " " +
            pad(reportReferenceDate.getHours()) + ":" + pad(reportReferenceDate.getMinutes()) + ":" + pad(reportReferenceDate.getSeconds());
          const maximumAccelerationG = isFinite(ascentAccelMax) ? Math.max(0, ascentAccelMax) : null;
          const flightDurationSec = xMaxSec != null && isFinite(xMaxSec) ? Math.max(0, xMaxSec) : null;
          const docxEventRows = [["Sequence (T+)", "이벤트", "비고"]];
          flightEventRows.slice(1, 13).forEach((row)=>{
            docxEventRows.push([row[1] || "", row[2] || "", row[3] || ""]);
          });
          while(docxEventRows.length < 7) docxEventRows.push(["", "", ""]);
          const selectedDocxCharts = [flightTelemetryChartImages[0], flightTelemetryChartImages[2]]
            .filter((entry)=>entry && entry.pngBytes instanceof Uint8Array && entry.pngBytes.length > 0);
          const docxBytes = buildDocxBytes({
            title:"ALTIS FLASH FLIGHT T" + testLabel + " FIRST STAGE REPORT",
            subtitle:"모델 로켓 1단부 비행 데이터 보고서",
            dateText:reportDateText,
            sourceText:"Avionics Flash Memory Flight Record (bin / telemetry)",
            createdDate:reportReferenceDate,
            overviewRows:[
              ["항목", "결과"],
              ["최고고도", exportMetricText(infoMaxAltitude) + " m"],
              ["최고속도", exportMetricText(infoMaxSpeed) + " m/s"],
              ["최대가속도", maximumAccelerationG == null ? "" : (exportMetricText(maximumAccelerationG) + " G")],
              ["총 비행시간", flightDurationSec == null ? "" : (exportMetricText(flightDurationSec) + " s")],
              ["데이터 기록", flightRecordWindow.landed ? "정상" : "마지막 수신 데이터까지"],
              ["이벤트 기록", flightEventRows.length > 1 ? "정상" : "기록 없음"]
            ],
            chartImages:selectedDocxCharts,
            eventRows:docxEventRows,
            stageRows:[
              ["항목", "결과"],
              ["시점", formatInfoEventTPlus(trajectory3d.stageSeparationTPlusSec)],
              ["고도", ""],
              ["상승속도", ""]
            ],
            ejectionRows:[
              ["항목", "결과"],
              ["시점", formatInfoEventTPlus(trajectory3d.ejectionTPlusSec)],
              ["고도", ""],
              ["상승속도", ""]
            ]
          });
          downloadBlobAsFile(
            new Blob([docxBytes], {type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}),
            filenameDocx
          );
          markReportExported();
          addLogLine("Flight DOCX export: " + filenameDocx, "INFO");
          showToast("비행 보고서를 Word 파일로 저장했습니다", "success");
          return;
        }
        const xlsxBytes = buildXlsxBytes([
          {name:"INFO", rows:infoRows},
          {name:"FLIGHT_RECORD", rows:flightRows},
          {name:"TRAJECTORY_3D", rows:trajectory3d.rows},
          {name:"EVENT", rows:flightEventRows},
          {name:"RAW", rows:flightRawRows}
        ], chartConfig);
        downloadBlobAsFile(
          new Blob([xlsxBytes], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),
          filenameXlsx
        );
        markReportExported();
        addLogLine("Flight XLSX export: " + filenameXlsx, "INFO");
        showToast("비행 데이터를 엑셀 파일로 저장했습니다", "success");
        return;
      }

      function exportDaqReport(){
        for(const row of exportRows){
          const ms = Date.parse(row.time);
          const rel = rowRelSeconds(row, ms);
          const inWin = rowInIgnitionWindow(row, ms) ? 1 : 0;
          const tVal = rowFiniteOrNaN(row.t);
          const pVal = rowFiniteOrNaN(row.p);
          const tNVal = isFinite(tVal) ? (tVal * KGF_TO_N) : NaN;
          if(inWin){
            if(isFinite(tVal)){
              if(tVal < thrustMin) thrustMin = tVal;
              if(tVal > thrustMax) thrustMax = tVal;
              thrustSum += tVal;
              thrustCount += 1;
            }
            if(isFinite(tNVal)){
              if(tNVal < thrustNMin) thrustNMin = tNVal;
              if(tNVal > thrustNMax) thrustNMax = tNVal;
              thrustNSum += tNVal;
              thrustNCount += 1;
            }
            if(isFinite(pVal)){
              if(pVal < pressureMin) pressureMin = pVal;
              if(pVal > pressureMax) pressureMax = pVal;
              pressureSum += pVal;
              pressureCount += 1;
            }
            const elapsedSec = (row.elapsed != null && isFinite(Number(row.elapsed))) ? (Number(row.elapsed) / 1000) : null;
            let xVal = "";
            if(elapsedSec != null && isFinite(elapsedSec)){
              if(baseElapsedSec == null) baseElapsedSec = elapsedSec;
              xVal = elapsedSec - baseElapsedSec;
              if(isFinite(xVal)){
                if(lastXVal != null){
                  const d = xVal - lastXVal;
                  if(isFinite(d) && d > 0){
                    xDeltaSum += d;
                    xDeltaCount += 1;
                  }
                }
                lastXVal = xVal;
                if(xMaxSec == null || xVal > xMaxSec) xMaxSec = xVal;
              }else{
                xVal = "";
              }
            }
            const xNum = (xVal !== "" ? Number(xVal.toFixed(3)) : "");
            const xLabel = (xNum !== "" && isFinite(xNum)) ? Number(xNum.toFixed(1)) : "";
            summaryRows.push([
              xNum,
              exportMetric(tVal),
              exportMetric(tNVal),
              exportMetric(pVal),
              xLabel
            ]);
          }
          rawRows.push([
            row.time || "",
            dataOriginLabel(row.origin || currentDataOrigin),
            exportMetric(tVal),
            exportMetric(tNVal),
            exportMetric(pVal),
            (row.gps_lat != null && isFinite(Number(row.gps_lat))) ? Number(Number(row.gps_lat).toFixed(7)) : "",
            (row.gps_lon != null && isFinite(Number(row.gps_lon))) ? Number(Number(row.gps_lon).toFixed(7)) : "",
            (row.gps_alt != null && isFinite(Number(row.gps_alt))) ? Number(Number(row.gps_alt).toFixed(2)) : "",
            (row.alt_m != null && isFinite(Number(row.alt_m))) ? Number(Number(row.alt_m).toFixed(2)) : "",
            (row.speed_mps != null && isFinite(Number(row.speed_mps))) ? Number(Number(row.speed_mps).toFixed(2)) : "",
            (row.ax != null && isFinite(Number(row.ax))) ? Number(Number(row.ax).toFixed(3)) : "",
            (row.ay != null && isFinite(Number(row.ay))) ? Number(Number(row.ay).toFixed(3)) : "",
            (row.az != null && isFinite(Number(row.az))) ? Number(Number(row.az).toFixed(3)) : "",
            (row.gx != null && isFinite(Number(row.gx))) ? Number(Number(row.gx).toFixed(3)) : "",
            (row.gy != null && isFinite(Number(row.gy))) ? Number(Number(row.gy).toFixed(3)) : "",
            (row.gz != null && isFinite(Number(row.gz))) ? Number(Number(row.gz).toFixed(3)) : "",
            (row.lt ?? ""),
            (row.elapsed != null && isFinite(Number(row.elapsed)) ? Number(Number(row.elapsed).toFixed(0)) : ""),
            (row.hz ?? ""),
            (row.ct ?? ""),
            (row.s  ?? 0),
            (row.ic ?? 0),
            (row.r  ?? 0),
            (row.gs ?? 0),
            (row.st ?? 0),
            (row.td ?? 0),
            (rel !== "" ? Number(rel.toFixed(3)) : ""),
            inWin
          ]);
        }

        for(const row of exportRows){
          const ms = Date.parse(row.time);
          if(hasIgnitionWindow && !rowInIgnitionWindow(row, ms)){
            continue;
          }
          const tVal = rowFiniteOrNaN(row.t);
          if(!isFinite(tVal)) continue;
          let sec = null;
          if(row.elapsed != null && isFinite(Number(row.elapsed))){
            const elapsedSec = Number(row.elapsed) / 1000;
            if(engBaseSec == null) engBaseSec = elapsedSec;
            sec = elapsedSec - engBaseSec;
          }else if(isFinite(ms)){
            if(engBaseMs == null) engBaseMs = ms;
            sec = (ms - engBaseMs) / 1000;
          }
          if(sec == null || !isFinite(sec)) continue;
          engRows.push([sec, tVal * KGF_TO_N]);
        }

        const avgThrustVal = (thrustCount > 0) ? (thrustSum / thrustCount) : null;
        const avgThrustNVal = (thrustNCount > 0) ? (thrustNSum / thrustNCount) : null;
        const avgPressureVal = (pressureCount > 0) ? (pressureSum / pressureCount) : null;
        summaryRows[1][6] = exportMetric(avgThrustVal);
        summaryRows[1][7] = exportMetric((isFinite(thrustMax) && thrustMax !== -Infinity) ? thrustMax : null);
        summaryRows[1][8] = exportMetric(avgThrustNVal);
        summaryRows[1][9] = exportMetric((isFinite(thrustNMax) && thrustNMax !== -Infinity) ? thrustNMax : null);
        summaryRows[1][10] = exportMetric(avgPressureVal);
        summaryRows[1][11] = exportMetric((isFinite(pressureMax) && pressureMax !== -Infinity) ? pressureMax : null);

        if(summaryRows.length === 4){
          summaryRows.push(["","","","",""]);
        }

        const thrustMajorUnit = calcNiceUnit(thrustMin, thrustMax, 6);
        const thrustNMajorUnit = calcNiceUnit(thrustNMin, thrustNMax, 6);
        const pressureMajorUnit = calcNiceUnit(pressureMin, pressureMax, 6);
        const thrustAxis = axisMinMax(thrustMin, thrustMax, thrustMajorUnit || 1);
        const thrustNAxis = axisMinMax(thrustNMin, thrustNMax, thrustNMajorUnit || 1);
        const pressureAxis = axisMinMax(pressureMin, pressureMax, pressureMajorUnit || 1);
        const xMajorUnit = 0.5;
        const avgDelta = (xDeltaCount > 0) ? (xDeltaSum / xDeltaCount) : null;
        const xTickSkip = (avgDelta && isFinite(avgDelta) && avgDelta > 0)
          ? Math.max(1, Math.round(xMajorUnit / avgDelta))
          : 1;
        const xMax = (xMaxSec != null && isFinite(xMaxSec)) ? Math.max(xMajorUnit, Math.ceil(xMaxSec / xMajorUnit) * xMajorUnit) : null;

        const chartStartRow = 5;
        const chartEndRow = summaryRows.length;
        const chartConfig = (chartEndRow >= chartStartRow)
          ? {
              sheetName:"IGN_SUMMARY",
              startRow:chartStartRow,
              endRow:chartEndRow,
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
              majorUnitThrust:thrustMajorUnit,
              majorUnitThrustN:thrustNMajorUnit,
              majorUnitPressure:pressureMajorUnit,
              xMajorUnit:xMajorUnit,
              xNumFmt:"0.0",
              xTickSkip:xTickSkip,
              xMin:(xMax != null ? 0 : null),
              xMax:xMax,
              yMinThrust:thrustAxis.min,
              yMaxThrust:thrustAxis.max,
              yMinThrustN:thrustNAxis.min,
              yMaxThrustN:thrustNAxis.max,
              yMinPressure:pressureAxis.min,
              yMaxPressure:pressureAxis.max,
              xLabelCol:"E"
            }
          : null;

        const infoRows = [
          {cells:["INFO SUMMARY"], style:2},
          {cells:["모터 이름: " + (missionMotor || "-")], style:3},
          {cells:["실험 회차: " + ((el.missionTestCount && el.missionTestCount.value) ? el.missionTestCount.value.trim() : "-")], style:3},
          {cells:["실험 총 평가: -"], style:3},
          {cells:["최대 추력 (kgf): " + exportMetricText((isFinite(thrustMax) && thrustMax !== -Infinity) ? thrustMax : null)], style:3},
          {cells:["평균 추력 (kgf): " + exportMetricText(avgThrustVal)], style:3},
          {cells:["최대 압력 (MPa): " + exportMetricText((isFinite(pressureMax) && pressureMax !== -Infinity) ? pressureMax : null)], style:3},
          {cells:["평균 압력 (MPa): " + exportMetricText(avgPressureVal)], style:3},
          {cells:["점화 지연 (s): " + exportMetricText(delayRounded)], style:3},
          {cells:["연소 시간 (s): " + exportMetricText(durRounded)], style:3},
          {cells:["시험 날짜: " + now.toISOString()], style:3}
        ];

        const xlsxBytes = buildXlsxBytes([
          {name:"INFO", rows:infoRows},
          {name:"IGN_SUMMARY", rows:summaryRows},
          {name:"EVENT", rows:eventRows},
          {name:"RAW", rows:rawRows}
        ], chartConfig);

        const engText = buildEngText(engRows, {
          name: missionMotor,
          diameterMm: missionDiameterMm,
          lengthMm: missionLengthMm,
          delaySec: missionDelaySec,
          propMassKg: isFinite(missionGrainMassG) ? (missionGrainMassG / 1000) : null,
          totalMassKg: isFinite(missionTotalMassG) ? (missionTotalMassG / 1000) : null,
          vendor: missionVendor,
          timeIso: now.toISOString()
        }, {valueDigits:exportDigits});
        const zipBytes = buildZip([
          {name:filenameXlsx, dataBytes:xlsxBytes},
          {name:filenameEng, data:engText}
        ]);
        downloadBlobAsFile(new Blob([zipBytes], {type:"application/zip"}), filenameZip);

        markReportExported();
        addLogLine(t("xlsxExportLog", {filename:filenameZip}), "INFO");
        showToast(t("xlsxExportToast"), "success");
      }
    }
