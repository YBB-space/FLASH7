/* FLASH7 command router. Loaded after feature definitions and before bootstrap. */
    // =====================
    // 공통 명령 전송: Wi-Fi + (옵션) Serial
    // =====================
    function handleSimCommand(cmd){
      const raw = (cmd.http || cmd.ser || "").toString().trim();
      if(!raw) return;
      let path = raw;
      if(path[0] !== "/"){
        const head = path.split(/\s+/)[0].toUpperCase();
        if(head === "FORCE") path = "/force_ignite";
        else if(head === "COUNTDOWN") path = "/countdown_start";
        else if(head === "ABORT") path = "/abort";
        else if(head === "IGNITE") path = "/ignite";
      }

      if(path.startsWith("/countdown_start")){
        stopCountdownAudio();
        resetSimState();
        simState.st = 1;
        simState.countdownTotalMs = (uiSettings ? uiSettings.countdownSec : 10) * 1000;
        simState.cdMs = simState.countdownTotalMs;
        simState.countdownStartMs = Date.now();
        resetGyroPathTracking();
      }else if(path.startsWith("/force_ignite") || path.startsWith("/ignite")){
        if(simState.flightStartMs == null || simState.landed){
          resetSimState();
        }
        simState.st = 2;
        simState.ignStartMs = Date.now();
        if(simState.flightStartMs == null){
          simState.flightStartMs = simState.ignStartMs;
          simState.physicsLastMs = 0;
          resetGyroPathTracking();
        }
        simState.countdownStartMs = null;
        simState.cdMs = 0;
        simState.countdownTotalMs = null;
      }else if(path.startsWith("/mission_force_timed")){
        resetSimState();
        simState.st = 3;
        simState.flightStartMs = Date.now();
        simState.physicsLastMs = 0;
        simState.countdownStartMs = null;
        simState.cdMs = 0;
        simState.countdownTotalMs = null;
        resetGyroPathTracking();
      }else if(path.startsWith("/mission_standby")){
        resetSimState();
        simState.missionStandby = true;
        simState.st = 0;
      }else if(path.startsWith("/sequence_end")){
        stopCountdownAudio();
        resetSimState();
        resetGyroPathTracking();
      }else if(path.startsWith("/abort")){
        stopCountdownAudio();
        resetSimState();
        resetGyroPathTracking();
      }else if(path.startsWith("/servo")){
        const chMatch = path.match(/[?&](?:ch|id)=([0-9]+)/i);
        const degMatch = path.match(/[?&](?:deg|angle)=(-?[0-9]+)/i);
        const ch = chMatch ? Number(chMatch[1]) : NaN;
        const deg = degMatch ? clampServoAngle(degMatch[1]) : NaN;
        if(isFinite(ch) && isFinite(deg) && SERVO_CHANNELS.indexOf(ch) >= 0){
          setServoUiAngle(ch, deg);
        }
      }
    }
    // Text commands that map to one fixed board path.
    const SERIAL_COMMAND_PATHS = new Map([
      ["FORCE", "/force_ignite"],
      ["COUNTDOWN", "/countdown_start"],
      ["ABORT", "/abort"],
      ["SEQUENCE_END", "/sequence_end"],
      ["IGNITE", "/ignite"],
      ["MISSION_FORCE_TIMED", "/mission_force_timed"],
      ["MISSION_STANDBY", "/mission_standby"]
    ]);
    // Text commands that switch one board setting on (1) or off (0).
    const SERIAL_SWITCH_PARAMS = new Map([["RS", "rs"], ["IGS", "igs"], ["SAFE", "safe"], ["ARMLOCK", "arm_lock"]]);
    const CORE_CONFIG_PARAMS = Object.freeze([
      "op_mode", "mode", "flash_link_role", "fl_role", "flash_link_node_id", "fl_node",
      "flash_link_stage2_mode", "fl_stage2_mode", "flash_link_data_mode", "fl_data_mode", "data_mode"
    ]);
    const LOCKOUT_BYPASS_PATHS = Object.freeze([
      "/abort", "/sequence_end", "/set?safe=", "/set?arm_lock=", "/set?roll_control=",
      "/set?storage_logging=", "/set?flight_logging=", "/stage2_force_eject", "/reset"
    ]);
    // Sent over USB and HTTP at the same time, with a short HTTP time limit.
    const CRITICAL_COMMAND_PATHS = Object.freeze([
      "/countdown_start", "/ignite", "/force_ignite", "/mission_standby", "/mission_force_timed",
      "/stage2_force_eject", "/pyro_test", "/abort", "/sequence_end"
    ]);
    const CMD_HTTP_TIMEOUT_CRITICAL_MS = 900;
    const CMD_HTTP_TIMEOUT_DEFAULT_MS = 2200;

    function isCoreConfigCommand(path){
      return CORE_CONFIG_PARAMS.some((name)=>
        path.startsWith("/set?" + name + "=") || path.indexOf("&" + name + "=") >= 0
      );
    }
    function serialLineForCommand(text){
      const line = text ? String(text).trim() : "";
      if(!line || line[0] === "/") return line;
      const parts = line.split(/\s+/);
      const head = parts[0].toUpperCase();
      const numberAt = (index, fallback)=>(parts[index] != null) ? Number(parts[index]) : fallback;
      const integerAt = (index, fallback)=>numberAt(index, fallback) | 0;
      if(SERIAL_COMMAND_PATHS.has(head)) return SERIAL_COMMAND_PATHS.get(head);
      if(SERIAL_SWITCH_PARAMS.has(head)){
        return "/set?" + SERIAL_SWITCH_PARAMS.get(head) + "=" + (numberAt(1, 0) ? 1 : 0);
      }
      if(head === "PRECOUNT"){
        return "/precount?uw=" + (numberAt(1, 0) ? 1 : 0) + "&cd=" + Math.max(0, Math.min(60000, integerAt(2, 0)));
      }
      if(head === "IGNMS") return "/set?ign_ms=" + integerAt(1, 1000);
      if(head === "CDMS") return "/set?cd_ms=" + integerAt(1, 10000);
      if(head === "LAUNCHER"){
        const direction = (parts[1] || "STOP").toLowerCase();
        return "/launcher?dir=" + ((direction === "up" || direction === "down") ? direction : "stop");
      }
      if(head === "SERVO"){
        const channel = Math.max(1, Math.min(SERVO_CHANNELS.length, integerAt(1, 1)));
        return "/servo?ch=" + channel + "&deg=" + clampServoAngle(numberAt(2, SERVO_DEFAULT_DEG));
      }
      if(head === "PYRO"){
        const channel = normalizePyroChannel(integerAt(1, 1), 1);
        return "/pyro_test?ch=" + channel + "&ms=" + clampToRange(PYRO_TEST_MS_RANGE, integerAt(2, 500));
      }
      return line;
    }
    async function sendCommandHttp(apiBase, httpPath, emitTerminalLog, timeoutMs){
      const url = (apiBase || "") + httpPath;
      const isPostCommand = httpPath.indexOf("/storage/spi_flash/init") === 0;
      const timeout = Math.max(250, Number(timeoutMs) || CMD_HTTP_TIMEOUT_DEFAULT_MS);
      const opt = isPostCommand ? {method:"POST", cache:"no-cache"} : {cache:"no-cache"};

      try{
        return await withRequestTimeout(timeout, async (limit)=>{
          const res = await fetch(url, Object.assign(opt, limit));
          let bodyText = "";
          try{ bodyText = await res.text(); }catch(_){}
          if(!res.ok){
            const reason = (bodyText && bodyText.trim()) ? bodyText.trim() : ("HTTP " + res.status);
            if(emitTerminalLog){
              addLogLine("HTTP ERR " + res.status + " " + httpPath + " :: " + reason, "ERR");
            }
            return {ok:false, status:res.status, reason};
          }
          if(emitTerminalLog){
            const detail = (bodyText && bodyText.trim()) ? (" :: " + bodyText.trim()) : "";
            addLogLine("HTTP OK " + res.status + " " + httpPath + detail, "HTTP");
          }
          return {ok:true, status:res.status, reason:"OK"};
        });
      }catch(err){
        const timedOut = !!(err && err.name === "AbortError");
        const reason = timedOut
          ? ("TIMEOUT(" + timeout + "ms)")
          : ((err && err.message) ? err.message : String(err || "HTTP_FAILED"));
        if(emitTerminalLog) addLogLine("HTTP EXC " + httpPath + " :: " + reason, "ERR");
        return {ok:false, status:0, reason, error:err};
      }
    }
    // ARAEA-I on a real board (team decision of 2026-12-30). Pyro and sequence tests may go over the radio, so that
    // people can stand back, but never while the vehicle waits for its launch or flies. The motor has an igniter of
    // its own, so the radio carries no forced ignition.
    function isVehicleCommitted(){
      // The sequence can end before the flight does, for example when the operator ends it in the air.
      return missionStandbyUiActive || localTplusActive || sequenceActive || virtualMissionActive ||
        isFirmwareSequenceRunningState(currentSt) || (hasRocketLeftPad() && !flightRecord.landed);
    }
    function getCommandRefusal(path){
      if(simEnabled || !isSingleStageMission()) return "";
      if(/^\/(force_)?ignite\b/.test(path)) return isFlashLinkGroundUi() || isFlashLinkGroundModeSelected() ? "ignite" : "";
      if(!isVehicleCommitted()) return "";
      // A board that starts again in flight misses its ejections. A locked board can only be freed by a restart.
      if(/^\/?reset\b/i.test(path)) return lockoutLatched ? "" : "reboot";
      if(/^\/identity\/reset\b/.test(path)) return "reboot";
      if(/^\/pyro_test\b/.test(path)) return "pyro";
      // The bundled firmware opens the recovery bays with servos: moving one would be an ejection by hand.
      if(/^\/servo\?/.test(path)) return "servo";
      if(/^\/set\?/.test(path) && /[?&](ign_ms|cd_ms|daq_seq_pyro|op_mode|flash_link_(role|data_mode)|mission_\w+)=/.test(path)) return "settings";
      // A new zero or pressure reference changes the altitude that decides about the ejections.
      if(/^\/(gyro_zero|baro_reference)\b/.test(path)) return "settings";
      if(/^\/mission_profile\b/.test(path)) return "settings";
      // Registering another board would cut off the telemetry of the vehicle.
      if(/^\/flash_link\/(bind|unbind)\b/.test(path)) return "settings";
      if(/^\/storage\/spi_flash\/init\b/.test(path)) return "storage";
      // Reading a record holds back the live data. After the landing the sequence may still be open.
      if(/^\/storage\/spi_flash\/read\b/.test(path)) return hasRocketLeftPad() && flightRecord.landed ? "" : "download";
      if(/^\/firmware\//.test(path)) return "update";
      return "";
    }
    const COMMAND_REFUSAL_TEXTS = Object.freeze({
      ignite:"무선 연결에서는 강제 점화를 할 수 없습니다\n모터는 별도 점화기로 점화합니다. 점화 채널을 시험하려면 파이로 제어에서 CH1을 고르세요.",
      reboot:"지금은 보드를 재부팅할 수 없습니다\n비행 중에 재부팅되면 사출을 놓칠 수 있습니다. 미션 대기, 시퀀스, 비행이 끝난 뒤에 다시 시도하세요.",
      pyro:"지금은 파이로 시험을 할 수 없습니다\n미션 대기, 시퀀스, 비행이 끝난 뒤에 시험하세요.",
      servo:"지금은 서보를 움직일 수 없습니다\n미션 대기, 시퀀스, 비행이 끝난 뒤에 다시 시도하세요.",
      settings:"지금은 보드 설정을 바꿀 수 없습니다\n미션 대기, 시퀀스, 비행이 끝난 뒤에 저장하세요.",
      storage:"지금은 저장공간을 비울 수 없습니다\n미션 대기, 시퀀스, 비행이 끝난 뒤에 다시 시도하세요.",
      download:"지금은 보드의 비행 기록을 내려받을 수 없습니다\n내려받는 동안 실시간 데이터가 멈춥니다. 착지한 뒤나 미션 대기, 시퀀스를 끝낸 뒤에 받으세요.",
      update:"지금은 펌웨어를 업데이트할 수 없습니다\n미션 대기, 시퀀스, 비행이 끝난 뒤에 다시 시도하세요."
    });
    // True when the command must not go out; the operator is told why.
    function refuseCommand(path){
      const refusal = getCommandRefusal(path);
      if(!refusal) return false;
      showToast(COMMAND_REFUSAL_TEXTS[refusal], "error", {key:"command-refused-" + refusal, duration:6000});
      addLogLine("Command not sent :: " + path + " :: " + refusal, "SAFE");
      return true;
    }

    // Requests that write to the board without sendCommand. A connected board must not change because of a simulation.
    function refuseInSimulation(what){ // with its object particle: "미션 저장을"
      if(!simEnabled) return false;
      showToast("시뮬레이션 중에는 바꿀 수 없습니다\n시뮬레이션을 끈 뒤 " + what + " 다시 하세요.", "notice", {key:"simulation-board-write"});
      return true;
    }

    // sendCommand itself tells the operator about a lockout or a command that is not allowed now.
    function wasRefusalExplained(result){
      return !!result && /^(LOCKOUT|NOT_ALLOWED_NOW)$/.test(result.reason || "");
    }

    async function sendCommand(cmd, logIt){
      if(simEnabled){
        handleSimCommand(cmd);
        if(logIt){
          addLogLine(t("cmdSentLog", {cmd:(cmd.http || cmd.ser || "?")}), "CMD");
        }
        return {ok:true, reason:"SIM"};
      }

      const serLine = serialLineForCommand(cmd.ser);
      const httpPath = cmd.http ? String(cmd.http).trim() : "";
      const normalizedPath = httpPath || (serLine[0] === "/" ? serLine : "");
      const startsWithAny = (paths)=>paths.some((path)=>normalizedPath.startsWith(path));
      const isCoreConfigCmd = isCoreConfigCommand(normalizedPath);
      if(lockoutLatched && !startsWithAny(LOCKOUT_BYPASS_PATHS) && !isCoreConfigCmd){
        const name = relayMaskName(lockoutRelayMask);
        showToast(t("lockoutCmdDenied", {name}), "error");
        return {ok:false, reason:"LOCKOUT"};
      }
      if(refuseCommand(normalizedPath || serLine)) return {ok:false, reason:"NOT_ALLOWED_NOW"};

      const canSerialTx = !!(serialEnabled && serialConnected && serLine && (serialTxEnabled || isCoreConfigCmd));
      const apiBase = getApiBaseForCommands();
      const isResetCmd = normalizedPath.startsWith("/reset");
      const isCriticalDualPathCmd = startsWithAny(CRITICAL_COMMAND_PATHS);
      let httpResult = null;
      let serialOk = false;

      if(isResetCmd){
        // Reboot is a single-target command. Prefer the active USB control
        // path and use HTTP only as fallback so the ground node cannot enqueue
        // the same avionics reboot twice.
        if(canSerialTx){
          serialOk = await serialWriteLine(serLine);
        }
        if(!serialOk && httpPath){
          httpResult = await sendCommandHttp(apiBase, httpPath, !!logIt, CMD_HTTP_TIMEOUT_DEFAULT_MS);
        }
      }else if(isCriticalDualPathCmd && canSerialTx){
        serialOk = await serialWriteLine(serLine);
        if(httpPath){
          if(serialOk){
            sendCommandHttp(apiBase, httpPath, false, CMD_HTTP_TIMEOUT_CRITICAL_MS).then((assistResult)=>{
              if(!assistResult.ok){
                addLogLine("HTTP ASSIST FAIL " + httpPath + " :: " + assistResult.reason, "NET");
              }
            });
          }else{
            addLogLine("SER TX failed, HTTP fallback: " + httpPath, "SER");
            httpResult = await sendCommandHttp(apiBase, httpPath, !!logIt, CMD_HTTP_TIMEOUT_CRITICAL_MS);
          }
        }
      }else{
        if(httpPath && (isCriticalDualPathCmd || !canSerialTx || isResetCmd)){
          const timeoutMs = isCriticalDualPathCmd
            ? CMD_HTTP_TIMEOUT_CRITICAL_MS
            : CMD_HTTP_TIMEOUT_DEFAULT_MS;
          httpResult = await sendCommandHttp(apiBase, httpPath, !!logIt, timeoutMs);
        }

        if(canSerialTx){
          serialOk = await serialWriteLine(serLine);
          if(!serialOk && httpPath && !isResetCmd && !isCriticalDualPathCmd){
            addLogLine("SER TX failed, HTTP fallback: " + httpPath, "SER");
            httpResult = await sendCommandHttp(apiBase, httpPath, !!logIt, CMD_HTTP_TIMEOUT_DEFAULT_MS);
          }
        }
      }

      if(logIt){
        addLogLine(t("cmdSentLog", {cmd:(cmd.http || cmd.ser || "?")}), "CMD");
        if(httpPath && httpResult && !httpResult.ok){
          addLogLine("CMD HTTP RESULT :: " + httpResult.reason, "ERR");
        }
      }
      // Over USB the HTTP copy may fail unnoticed. Only a command that arrived neither way is a link problem.
      if(!logIt && !serialOk && httpResult && httpResult.error){
        reportSilentException("cmd-http", httpResult.error, "COMMAND_UNDELIVERED");
      }
      return {
        ok: !!(serialOk || (httpResult && httpResult.ok)),
        serialOk,
        httpResult
      };
    }
    // Over USB the board refuses a command on a line of its own, after the write has succeeded. Waits a moment for
    // the answer that starts with `name`; `ok` without `refused` only says that the command was sent.
    function sendAnsweredCommand(command, name, logIt){
      const words = new RegExp("^(" + name + "|FLASH_LINK_COMMAND)", "i");
      return sendCommandAwaitingAnswer(command, (evt)=>words.test(evt.message), logIt);
    }
    // Pyro outputs and their settings.
    function sendPyroCommand(path, logIt){
      return sendCommandAwaitingAnswer({http:path, ser:path}, (evt)=>evt.kind === "err"
        ? /PYRO/i.test(evt.message) : /PYRO_TEST|DAQ_SEQ_PYRO=/.test(evt.message), logIt);
    }
    async function sendCommandAwaitingAnswer(command, isAnswer, logIt){
      const answer = !simEnabled && serialEnabled && serialConnected ? createSerialAckWaiter(isAnswer, 1500) : null;
      const result = await sendCommand(command, logIt);
      if(answer && !result.serialOk) cancelSerialAckWaiter(answer, "SERIAL_WRITE_FAIL");
      const reply = answer ? await answer.promise : null;
      if(reply && reply.kind === "err") return {ok:false, refused:true, reason:reply.message};
      const http = result.httpResult;
      return {ok:result.ok, refused:!result.ok && !!http && http.status >= 400, reason:(http && http.reason) || result.reason || ""};
    }
    // Sends a command that stops the sequence. When it reached neither USB nor HTTP the operator is told so,
    // instead of reading that it was sent.
    async function sendStopCommand(cmd){
      const result = await sendCommand(cmd, true);
      if(result && result.ok) return true;
      addLogLine(t("stopCommandFailedLog", {cmd:cmd.http}), "ERR");
      showToast(t("stopCommandFailedToast"), "error", {key:"stop-command-failed", duration:6000});
      return false;
    }
    function sendAbortCommand(){
      return sendStopCommand({http:"/abort", ser:"ABORT"});
    }
    async function requestSequenceAbort(){
      if(await sendAbortCommand()) showToast(t("abortRequestedToast", {safety:safetyLineSuffix()}), "error");
    }
    async function requestSequenceEnd(){
      if(!(await sendStopCommand({http:"/sequence_end", ser:"SEQUENCE_END"}))) return;
      addLogLine(t("sequenceEndLog"), "SEQ");
      showToast(t("sequenceEndToast"), "info");
    }
    async function sendBoardToggleCommand(kind, enabled){
      const isSafety = kind === "safety";
      const param = isSafety ? "safe" : "arm_lock";
      const commandCode = isSafety ? 1 : 2;
      const value = enabled ? 1 : 0;
      const path = "/set?" + param + "=" + value;
      if(simEnabled){
        return {ok:true, reason:"SIM"};
      }
      if(serialEnabled){
        if(!serialConnected || !serialWriter){
          return {ok:false, reason:"SERIAL_DISCONNECTED"};
        }
        if(!serialTxEnabled){
          return {ok:false, reason:"SERIAL_TX_DISABLED"};
        }
        const result = await requestSerialReply(path, (evt)=>{
          const message = String(evt.message || "").toUpperCase();
          if(message.indexOf("FLASH_LINK_COMMANDS_QUEUED") === 0 ||
             message.indexOf("FLASH_LINK_COMMAND_QUEUED") === 0){
            const queuedCode = message.match(/\bCODE=(\d+)/);
            const queuedValue = message.match(/\bVALUE=(-?\d+)/);
            if(queuedCode && Number(queuedCode[1]) !== commandCode) return false;
            if(queuedValue && Number(queuedValue[1]) !== value) return false;
            return evt.kind === "ack";
          }
          if(message.indexOf("FLASH_LINK_STATE") === 0){
            return new RegExp("\\bCODE=" + commandCode + "(?:\\b|$)").test(message) &&
              (evt.kind === "err" ||
                new RegExp("\\bVALUE=" + value + "(?:\\b|$)").test(message));
          }
          if(evt.kind === "ack" && message.indexOf("STREAM=") === 0){
            const field = isSafety ? "SAFE" : "ARM_LOCK";
            return new RegExp("\\b" + field + "=" + value + "(?:\\b|$)").test(message);
          }
          return false;
        }, 1400, {replyBeatsWriteError:true, write:{timeoutMs:700}});
        const message = String((result && result.message) || "").toUpperCase();
        const queued = !!(result && result.ok &&
          (message.indexOf("FLASH_LINK_COMMANDS_QUEUED") === 0 ||
           message.indexOf("FLASH_LINK_COMMAND_QUEUED") === 0));
        const confirmed = !!(result && result.ok && !queued);
        // A successful USB write can outlive a congested textual ACK. Keep the
        // board-state request pending for telemetry/completion confirmation
        // instead of reporting a false SERIAL_TIMEOUT and sending a duplicate.
        if(result && result.kind === "timeout" && serialConnected){
          return {
            ok:true,
            queued:true,
            confirmed:false,
            reason:"SERIAL_ACK_PENDING"
          };
        }
        return {
          ok:!!(result && result.ok),
          queued,
          confirmed,
          reason:(result && (result.message || result.kind)) || "SERIAL_NO_REPLY"
        };
      }

      const reply = await requestBoardCommandHttp(path, 2400);
      const field = isSafety ? "SAFE" : "ARM_LOCK";
      const confirmed = reply.ok && new RegExp("\\b" + field + "=" + value + "(?:\\b|$)", "i").test(reply.body);
      return {ok:reply.ok, confirmed, reason:reply.reason};
    }

    function showTerminalHelp(){
      addLogLine("Terminal commands:", "HELP");
      addLogLine("  HTTP paths: /set?... /launcher?dir=up|down|stop /servo?ch=1~5&deg=0~180 /pyro_test?ch=1~3&ms=10~30000 /countdown_start /ignite /force_ignite /abort /sequence_end /precount?uw=0|1&cd=ms", "HELP");
      addLogLine("  SPI Flash: /storage/spi_flash/status /storage/spi_flash/init", "HELP");
      addLogLine("  Shortcuts: FORCE, COUNTDOWN, ABORT, IGNITE, SEQUENCE_END", "HELP");
      addLogLine("  Params: PRECOUNT <uw> <ms>, RS <0|1>, IGS <0|1>, SAFE <0|1>, ARMLOCK <0|1>", "HELP");
      addLogLine("  Timing: IGNMS <ms>, CDMS <ms>, LAUNCHER <UP|DOWN|STOP>, SERVO <1-5> <0-180>, PYRO <1-3> <10-30000ms>, SPI_STATUS, SPI_INIT", "HELP");
    }

    function buildTerminalCommand(rawInput){
      const raw = String(rawInput || "").trim();
      if(!raw) return null;

      let http = null;
      let ser = raw;

      if(raw[0] === "/"){
        http = raw;
        ser = raw;
        return {http, ser};
      }

      const parts = raw.split(/\s+/);
      const head = (parts[0] || "").toUpperCase();

      if(head === "FORCE"){
        http = "/force_ignite";
        ser = "FORCE";
      }else if(head === "COUNTDOWN"){
        http = "/countdown_start";
        ser = "COUNTDOWN";
      }else if(head === "ABORT"){
        http = "/abort";
        ser = "ABORT";
      }else if(head === "SEQUENCE_END"){
        http = "/sequence_end";
        ser = "SEQUENCE_END";
      }else if(head === "IGNITE"){
        http = "/ignite";
        ser = "IGNITE";
      }else if(head === "PRECOUNT"){
        const uw = (parts[1] != null) ? Number(parts[1]) : 0;
        const cd = (parts[2] != null) ? Number(parts[2]) : 0;
        const cdMs = Math.max(0, Math.min(60000, cd|0));
        http = "/precount?uw=" + (uw ? 1 : 0) + "&cd=" + cdMs;
        ser = "PRECOUNT " + (uw ? 1 : 0) + " " + cdMs;
      }else if(head === "RS"){
        const v = (parts[1] != null) ? (Number(parts[1]) ? 1 : 0) : 0;
        http = "/set?rs=" + v;
        ser = "RS " + v;
      }else if(head === "IGS"){
        const v = (parts[1] != null) ? (Number(parts[1]) ? 1 : 0) : 0;
        http = "/set?igs=" + v;
        ser = "IGS " + v;
      }else if(head === "SAFE"){
        const v = (parts[1] != null) ? (Number(parts[1]) ? 1 : 0) : 0;
        http = "/set?safe=" + v;
        ser = "SAFE " + v;
      }else if(head === "ARMLOCK"){
        const v = (parts[1] != null) ? (Number(parts[1]) ? 1 : 0) : 0;
        http = "/set?arm_lock=" + v;
        ser = "ARMLOCK " + v;
      }else if(head === "IGNMS"){
        const ms = (parts[1] != null) ? (Number(parts[1])|0) : 1000;
        http = "/set?ign_ms=" + ms;
        ser = "IGNMS " + ms;
      }else if(head === "CDMS"){
        const ms = (parts[1] != null) ? (Number(parts[1])|0) : 10000;
        http = "/set?cd_ms=" + ms;
        ser = "CDMS " + ms;
      }else if(head === "LAUNCHER"){
        const dir = (parts[1] || "STOP").toUpperCase();
        const dirValue = (dir === "UP" || dir === "DOWN") ? dir.toLowerCase() : "stop";
        http = "/launcher?dir=" + dirValue;
        ser = "LAUNCHER " + dirValue.toUpperCase();
      }else if(head === "SERVO"){
        const chRaw = (parts[1] != null) ? (Number(parts[1])|0) : 1;
        const ch = Math.max(1, Math.min(SERVO_CHANNELS.length, chRaw));
        const degRaw = (parts[2] != null) ? Number(parts[2]) : SERVO_DEFAULT_DEG;
        const deg = clampServoAngle(degRaw);
        http = "/servo?ch=" + ch + "&deg=" + deg;
        ser = "SERVO " + ch + " " + deg;
      }else if(head === "PYRO"){
        const ch = (parts[1] != null) ? Number(parts[1]) : 1;
        // Never ignite another output than the typed one.
        if(!PYRO_CHANNELS.includes(ch)) return {error:"PYRO channel must be 1-" + PYRO_CHANNELS.length + ": " + raw};
        const msRaw = (parts[2] != null) ? (Number(parts[2])|0) : 500;
        const ms = clampToRange(PYRO_TEST_MS_RANGE, msRaw);
        http = "/pyro_test?ch=" + ch + "&ms=" + ms;
        ser = "PYRO " + ch + " " + ms;
      }else if(head === "SPI_STATUS"){
        http = "/storage/spi_flash/status";
        ser = "/storage/spi_flash/status";
      }else if(head === "SPI_INIT"){
        http = "/storage/spi_flash/init";
        ser = "/storage/spi_flash/init";
      }

      return {http, ser};
    }
