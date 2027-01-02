/* FLASH7 runtime module: flash7-transport.js. Loaded in manifest order by flash7-loader.js. */
    const SERIAL_BAUD_RATE = 921600;

    let disconnectedLogged = false;
    let serialPort = null;
    let serialPreferredPort = null;
    let serialReader = null;
    let serialReadAbort = null;
    let serialPortEventsBound = false;
    let serialLineBuf = "";
    let lastSerialActivityAt = 0;
    let pendingSerialTelemetrySamples = [];
    let serialTelemetryFrameHandle = 0;
    const SERIAL_TELEMETRY_BATCH_MAX = 120;
    let serialRxDisabledWarned = false;
    let serialGroundRequired = false;
    const SERIAL_PARSE_ERROR_LOG_LIMIT = 3;
    const SERIAL_LINK_STALE_MS = 6500;
    let serialCurrentBaud = SERIAL_BAUD_RATE;
    let serialParseErrorCount = 0;
    let serialAckWaiters = [];
    let serialStaleRecoveryBusy = false;
    let serialAutoReconnectTimer = null;
    let serialAutoReconnectAttempts = 0;
    let failStreak = 0;                // 연속 실패 횟수
    let unstableToastShown = false;
    const FAIL_STREAK_LIMIT   = 20;    // 연속 실패가 이 이상이고, grace도 지났으면 DISCONNECTED
    // ✅ 엔드포인트 “기억” (매번 3개 다 두드리지 않게)
    let preferredEndpoint = "/stream";
    const ENDPOINTS = ["/stream", "/data"];
    let wsRetryMs = 300;
    let wsConnectStartedMs = 0;
    let wsLastOpenAttemptMs = 0;
    const WS_RETRY_MAX_MS = 1600;
    const WS_CONNECT_TIMEOUT_MS = 2800;
    let wsBootOpenBeaconSent = false;
    let wsBootErrorBeaconSent = false;

    // Protocol decoding is implemented in scripts/flash7-protocol.js.

    let wsBaseCandidateIndex = 0;
    let platformioUploadHandoffPollBusy = false;
    let platformioUploadHandoffToken = "";
    let platformioUploadHandoffActive = false;

    async function releaseSerialForPlatformioUpload(token){
      platformioUploadHandoffActive = true;
      platformioUploadHandoffToken = String(token || platformioUploadHandoffToken || "");
      cancelSerialAutoReconnect();
      if(serialPort || serialConnected || serialReader || serialWriter){
        addLogLine("PlatformIO upload requested; releasing WebSerial port.", "SER");
        await serialDisconnect({silent:true});
      }
      return true;
    }

    function resumeSerialAfterPlatformioUpload(){
      platformioUploadHandoffActive = false;
      platformioUploadHandoffToken = "";
      if(serialEnabled && !serialConnected){
        scheduleSerialAutoReconnect("PlatformIO upload complete");
      }
      return true;
    }

    if(typeof window !== "undefined"){
      window.Flash7 = window.Flash7 || {};
      window.Flash7.releaseSerialForUpload = releaseSerialForPlatformioUpload;
      window.Flash7.resumeSerialAfterUpload = resumeSerialAfterPlatformioUpload;
    }

    function platformioUploadHandoffUrl(){
      try{
        const url = new URL("platformio-upload-handoff.json", document.baseURI);
        url.searchParams.set("_ts", String(Date.now()));
        return url.toString();
      }catch(_error){
        return "";
      }
    }

    async function pollPlatformioUploadHandoff(){
      if(
        platformioUploadHandoffPollBusy ||
        !isLocalPreviewHost() ||
        !serialSupported() ||
        (
          !platformioUploadHandoffActive &&
          !serialEnabled &&
          !serialPort &&
          !serialConnected &&
          !serialReader &&
          !serialWriter
        )
      ) return;
      platformioUploadHandoffPollBusy = true;
      try{
        const url = platformioUploadHandoffUrl();
        if(!url) return;
        const response = await fetch(url, {cache:"no-store"});
        if(!response.ok) return;
        const payload = await response.json();
        const requestedAt = Number(payload && payload.requested_at_ms) || 0;
        const active = !!(
          payload &&
          payload.active &&
          requestedAt > 0 &&
          (Date.now() - requestedAt) < 60000
        );
        const token = String((payload && payload.token) || "");

        if(active){
          if(!token || token === platformioUploadHandoffToken) return;
          const hadSerial = !!(
            serialPort || serialConnected || serialReader || serialWriter
          );
          await releaseSerialForPlatformioUpload(token);
          if(hadSerial){
            showToast(
              "USB 연결을 잠시 끊었습니다\n펌웨어를 올리기 위해서입니다.",
              "notice",
              {key:"platformio-upload-handoff", duration:3200});
          }
          return;
        }

        if(platformioUploadHandoffActive){
          resumeSerialAfterPlatformioUpload();
        }
      }catch(_error){
        // The handoff file is available only on the local development host.
      }finally{
        platformioUploadHandoffPollBusy = false;
      }
    }

    function buildWsUrlFromBase(base){
      if(base){
        try{
          const u = new URL(base);
          const wsProto = (u.protocol === "https:") ? "wss:" : "ws:";
          return wsProto + "//" + (u.host || "192.168.4.1") + "/ws";
        }catch(_e){}
      }
      const proto = (location.protocol === "https:") ? "wss" : "ws";
      return proto + "://" + (location.host || "192.168.4.1") + "/ws";
    }
    function getWsTarget(){
      const bases = getApiBaseCandidates().filter((v)=>!!v);
      if(!bases.length){
        return {base:BOARD_FALLBACK_HTTP, url:buildWsUrlFromBase(BOARD_FALLBACK_HTTP), idx:0, count:1};
      }
      const idx = ((wsBaseCandidateIndex % bases.length) + bases.length) % bases.length;
      const base = bases[idx];
      return {base, url:buildWsUrlFromBase(base), idx, count:bases.length};
    }
    function getWsUrl(){
      return getWsTarget().url;
    }

    function addWsLog(msg){
      if(!wsLogSilent) addLogLine(msg, "NET");
    }

    function scheduleWsReconnect(reason){
      if(serialEnabled) return;
      if(wsRetryTimer) return;
      const delay = Math.min(WS_RETRY_MAX_MS, wsRetryMs);
      wsRetryMs = Math.min(WS_RETRY_MAX_MS, Math.round(wsRetryMs * 1.6 + 80));
      wsRetryTimer = setTimeout(()=>{ wsRetryTimer = null; openWebSocket(); }, delay);

      if(reason){
        addWsLog(t("wsReconnect", {reason}));
      }
    }

    function clearWsRetryTimer(){
      if(!wsRetryTimer) return;
      clearTimeout(wsRetryTimer);
      wsRetryTimer = null;
    }
    function reconnectWsNow(){
      wsRetryMs = 300;
      clearWsRetryTimer();
      openWebSocket();
    }
    function closeWsLink(closeCode, closeReason){
      closeWsSocketSafe(closeCode, closeReason);
      wsConnected = false;
      wsConnectStartedMs = 0;
    }
    function setBoardLinkDown(){
      connOk = false;
      updateConnectionUI(false);
    }
    // Returns true when this data ended a disconnected period.
    function markBoardLinkUp(nowMs){
      lastOkMs = nowMs;
      failStreak = 0;
      if(connOk) return false;
      connOk = true;
      unstableToastShown = false;
      disconnectedLogged = false;
      return true;
    }
    function noteBoardRequestFailed(reason){
      failStreak++;
      markDisconnectedIfNeeded(reason);
    }

    function closeWsSocketSafe(closeCode, closeReason){
      if(!wsSocket) return;
      const sock = wsSocket;
      wsSocket = null;
      try{
        if(sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING){
          sock.close(closeCode || 1000, closeReason || "reconnect");
        }
      }catch(_e){}
    }

    function useNextWsTarget(count){
      if(count > 1) wsBaseCandidateIndex = (wsBaseCandidateIndex + 1) % count;
    }

    function openWebSocket(){
      if(isReplayDataSourceActive) return;
      if(serialEnabled) return;
      if(wsSocket){
        const rs = wsSocket.readyState;
        if(rs === WebSocket.OPEN || rs === WebSocket.CONNECTING){
          return;
        }
        wsSocket = null;
      }
      const url = getWsUrl();
      const wsTarget = getWsTarget();
      wsLastOpenAttemptMs = Date.now();
      wsConnectStartedMs = wsLastOpenAttemptMs;
      addWsLog(t("wsConnecting", {url}));
      try{
        wsSocket = new WebSocket(url);
      }catch(e){
        wsSocket = null;
        scheduleWsReconnect("open failed");
        return;
      }

      // A replaced socket can report its end long after the next one is open. Only the current one counts.
      const sock = wsSocket;
      sock.onopen = ()=>{
        if(wsSocket !== sock) return;
        wsConnected = true;
        wsEverConnected = true;
        wsConnectStartedMs = 0;
        wsLastMsgMs = Date.now();
        wsBaseCandidateIndex = 0;
        if(wsTarget && wsTarget.base){
          setApiBaseOverride(wsTarget.base, isLocalPreviewHost());
        }
        if(!wsBootOpenBeaconSent){
          wsBootOpenBeaconSent = true;
          bootBeacon("ws_open");
        }
        setAlarmActive("WS_DISCONNECTED", false);
        
        wsRetryMs = 300;
        addWsLog(t("wsConnected", {url}));
        syncDaqSequencePyroChannelToBoard(false);
      };

      sock.onmessage = (ev)=>{
        if(wsSocket !== sock) return;
        wsLastMsgMs = Date.now();
        if(!ev || !ev.data) return;
        try{
          const obj = decodeFlash7ProtocolFrame(JSON.parse(ev.data));
          if(obj) onIncomingSample(obj, "WS");
        }catch(e){
          reportSilentException("ws-json", e);
        }
      };

      sock.onerror = ()=>{
        if(wsSocket !== sock) return;
        wsConnected = false;
        wsConnectStartedMs = 0;
        if(!wsBootErrorBeaconSent){
          wsBootErrorBeaconSent = true;
          bootBeacon("ws_error");
        }
        addWsLog(t("wsError"));
        setAlarmActive("WS_DISCONNECTED", wsEverConnected && !serialEnabled);
        
      };

      sock.onclose = (ev)=>{
        if(wsSocket !== sock) return;
        wsConnected = false;
        wsConnectStartedMs = 0;
        wsSocket = null;
        useNextWsTarget(wsTarget ? wsTarget.count : 1);
        const code = ev?.code ?? 0;
        const reason = ev?.reason || "-";
        if(!wsBootErrorBeaconSent && code !== 1000){
          wsBootErrorBeaconSent = true;
          bootBeacon("ws_close", "code=" + code);
        }
        addWsLog(t("wsClosed", {code, reason}));
        setAlarmActive("WS_DISCONNECTED", wsEverConnected && !serialEnabled);
        
        scheduleWsReconnect("closed");
      };
    }

    function ensureWsAlive(){
      if(isReplayDataSourceActive) return;
      if(serialEnabled) return;
      const now = Date.now();
      if(wsConnected && (now - wsLastMsgMs) > DISCONNECT_GRACE_MS){
        failStreak = FAIL_STREAK_LIMIT;
        markDisconnectedIfNeeded(t("wsTimeout"));
        wsConnected = false;
        closeWsSocketSafe(4001, "ws stale timeout");
        useNextWsTarget(getWsTarget().count);
        scheduleWsReconnect("timeout");
        
      }else if(!wsConnected){
        const socketState = wsSocket ? wsSocket.readyState : WebSocket.CLOSED;
        if(socketState === WebSocket.CONNECTING){
          if(wsConnectStartedMs > 0 && (now - wsConnectStartedMs) > WS_CONNECT_TIMEOUT_MS){
            closeWsSocketSafe(4002, "connect timeout");
            useNextWsTarget(getWsTarget().count);
            scheduleWsReconnect("connect timeout");
          }
        }else if((socketState === WebSocket.CLOSED || socketState === WebSocket.CLOSING) && !wsRetryTimer){
          if((now - wsLastOpenAttemptMs) >= 300){
            scheduleWsReconnect("ensure alive");
          }
        }
      }
      evaluateRuntimeAlarms(Date.now());
    }

    async function recoverStaleSerialLink(){
      let controlReply = null;
      try{
        // A directly connected avionics board may temporarily pause periodic
        // telemetry while storage or radio work is active. Probe the existing
        // control channel before closing a perfectly valid USB port.
        const settingsReply = await requestSerialSettingsAck(1400);
        if(settingsReply && settingsReply.ok){
          controlReply = settingsReply;
          if(settingsReply.flashLinkRole){
            serialConnectedRole = settingsReply.flashLinkRole;
          }
        }
        const streamReply = await requestSerialStreamState(true, {
          developer:true,
          timeoutMs:1400,
          writeTimeoutMs:1400
        });
        if(streamReply && streamReply.ok){
          controlReply = streamReply;
          if(streamReply.flashLinkRole){
            serialConnectedRole = streamReply.flashLinkRole;
          }
        }
        const gotSample = await waitForSerialSampleAfter(Date.now() - 1, 900);
        if(serialConnected && (gotSample || (controlReply && controlReply.ok))){
          markSerialControlLinkReady(gotSample);
          addLogLine(
            gotSample
              ? "WebSerial telemetry resumed on the existing port."
              : "WebSerial control link is responsive; telemetry stream is pending.",
            "SER"
          );
          return true;
        }
      }catch(error){
        addLogLine("WebSerial stale-link probe failed: " + (error?.message || error), "SER");
      }
      return false;
    }

    function ensureSerialAlive(){
      if(
        firmwareUpdateUiBusy ||
        !serialEnabled ||
        !serialConnected ||
        serialConnectBusy ||
        serialStaleRecoveryBusy
      ) return;
      const lastActivity = Math.max(lastSerialActivityAt || 0, lastSerialSampleAt || 0);
      if(!lastActivity || (Date.now() - lastActivity) <= SERIAL_LINK_STALE_MS) return;
      serialStaleRecoveryBusy = true;
      addLogLine("WebSerial link stale; probing the existing FLASH7 board port.", "SER");
      recoverStaleSerialLink().then((recovered)=>{
        if(recovered) return;
        serialConnected = false;
        serialConnectedRole = "";
        flushSerialAckWaiters("SERIAL_STALE");
        updateSerialPill();
        setBoardLinkDown();
        return closeSerialHandles({closePort:true}).then(()=>{
          serialPort = null;
          scheduleSerialAutoReconnect("stale link");
        });
      }).finally(()=>{
        serialStaleRecoveryBusy = false;
      });
    }

    // =====================
    // 통신: Wi-Fi 폴링
    // =====================
    async function fetchJsonTimeout(url, timeoutMs){
      return await withRequestTimeout(timeoutMs, async (limit)=>{
        const sep = String(url || "").indexOf("?") >= 0 ? "&" : "?";
        const requestUrl = String(url || "") + sep + "_ts=" + Date.now();
        if(shouldUseNativeBoardHttp(requestUrl)){
          const data = await nativeBoardHttpGet(requestUrl, timeoutMs || 1600, "json");
          if(typeof data === "string"){
            return JSON.parse(data);
          }
          return data;
        }
        const resp = await fetch(requestUrl, limit);
        if(!resp.ok) throw new Error("HTTP " + resp.status);
        return await resp.json();
      });
    }

    // Board command that answers with text. Never throws; body is empty when nothing arrived.
    async function requestBoardCommandHttp(path, timeoutMs){
      const url = (getApiBaseForCommands() || "") + path;
      try{
        return await withRequestTimeout(timeoutMs, async (limit)=>{
          const res = await fetch(url, Object.assign({cache:"no-cache"}, limit));
          const body = await res.text().catch(()=>"");
          return {ok:res.ok, body, reason:(body && body.trim()) || ("HTTP " + res.status)};
        });
      }catch(err){
        return {
          ok:false,
          body:"",
          reason:(err && err.name === "AbortError")
            ? "HTTP_TIMEOUT"
            : ((err && err.message) || "NETWORK_ERROR")
        };
      }
    }

    // Actuator and calibration commands: no time limit, and an accepted request reports "HTTP"
    // without waiting for its body. A network failure also returns the caught error.
    async function sendBoardActionHttp(path){
      const url = (getApiBaseForCommands() || "") + path;
      try{
        const res = await fetch(url, {cache:"no-cache"});
        if(res.ok) return {ok:true, reason:"HTTP"};
        let bodyText = "";
        try{ bodyText = (await res.text()) || ""; }catch(_err){}
        return {ok:false, reason:bodyText.trim() || ("HTTP " + res.status)};
      }catch(error){
        return {ok:false, reason:(error && error.message) ? error.message : "NETWORK_ERROR", error};
      }
    }

    function normalizeNetError(err, fallbackText){
      const raw = (err && err.message) ? String(err.message) : String(err || "");
      const low = raw.toLowerCase();
      if(err && err.name === "AbortError") return "요청 시간 초과 (보드 연결/응답 지연)";
      if(low.indexOf("aborted") >= 0) return "요청 시간 초과 (보드 연결/응답 지연)";
      if(low.indexOf("failed to fetch") >= 0) return "보드에 연결할 수 없음";
      if(low.indexOf("networkerror") >= 0) return "네트워크 오류";
      if(low.indexOf("http ") >= 0) return raw.toUpperCase();
      return raw || fallbackText || "알 수 없는 오류";
    }

    async function fetchJsonWithFallback(timeoutMs){
      const order = [preferredEndpoint, ...ENDPOINTS.filter(e=>e!==preferredEndpoint)];
      const bases = getApiBaseCandidates();
      let lastErr = null;

      for(const base of bases){
        for(const path of order){
          const url = base ? (base + path) : path;
          try{
            const obj = decodeFlash7ProtocolFrame(await fetchJsonTimeout(url, timeoutMs || 1600));
            if(!obj) throw new Error("unsupported telemetry protocol");
            preferredEndpoint = path;
            if(base){
              setApiBaseOverride(base, isLocalPreviewHost());
            }
            return obj;
          }catch(e){
            lastErr = e;
          }
        }
      }
      throw (lastErr || new Error("no valid endpoint"));
    }

    function markDisconnectedIfNeeded(reason){
      if(isReplayDataSourceActive) return;
      if(serialEnabled && serialConnected) return;
      const now = Date.now();
      const sinceOk = now - (lastOkMs || 0);

      if(sinceOk > DISCONNECT_GRACE_MS && failStreak >= FAIL_STREAK_LIMIT){
        if(connOk){
          setBoardLinkDown();
        }
        if(typeof window !== "undefined" && window.Flash7 && window.Flash7.telemetryStore){
          window.Flash7.telemetryStore.patch({
            connected:false,
            receivedAt:now,
            disconnectReason:reason || t("statusNoResponse")
          });
        }

        if(el.statusPill && el.statusText && !lockoutLatched){
          el.statusPill.className="status-disc hidden";
          el.statusPill.textContent = "";
          el.statusText.textContent = reason || t("statusNoResponse");
          syncCountdownInlineStatus();
        }

        if(!disconnectedLogged){
          if(!wsLogSilent) addLogLine(t("wsLost"), "DISC");
          disconnectedLogged = true;
        }

        if(!unstableToastShown){
          unstableToastShown = true;
          showToast(t("boardUnstable"), "warn");
        }
      }
    }

    // =====================
    // WebSerial helpers
    // =====================
    function serialSupported(){ return !!(navigator && navigator.serial); }

    function initSerialPortEvents(){
      if(serialPortEventsBound || !serialSupported() || !navigator.serial.addEventListener) return;
      serialPortEventsBound = true;
      navigator.serial.addEventListener("disconnect", (event)=>{
        const eventPort = event && event.port ? event.port : null;
        const eventTarget = event && event.target && event.target !== navigator.serial
          ? event.target
          : null;
        const disconnectedPort = eventPort || eventTarget;
        // WebSerial emits one global event for every granted device. Unplugging
        // stage 2 must not tear down an active stage-1/ground connection.
        if(serialPort && disconnectedPort && disconnectedPort !== serialPort) return;
        if(!serialConnected && !serialEnabled) return;
        addLogLine("WebSerial port disconnected by browser event.", "SER");
        if(serialConnected){
          serialConnected = false;
          serialConnectedRole = "";
          flushSerialAckWaiters("SERIAL_DISCONNECTED");
          updateSerialPill();
          setBoardLinkDown();
        }
        if(serialEnabled){
          showDisconnectOverlay();
          scheduleSerialAutoReconnect("port disconnect");
        }
      });
      navigator.serial.addEventListener("connect", ()=>{
        if(serialEnabled && !serialConnected){
          scheduleSerialAutoReconnect("port connect");
        }
      });
    }

    function serialPromiseWithTimeout(promise, timeoutMs, code){
      let timer = null;
      return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject)=>{
          timer = setTimeout(()=>{
            const err = new Error(code || "SERIAL_OPERATION_TIMEOUT");
            err.name = "TimeoutError";
            reject(err);
          }, Math.max(100, Number(timeoutMs) || 1000));
        })
      ]).finally(()=>{
        if(timer) clearTimeout(timer);
      });
    }

    async function waitForSerialSampleAfter(startedAt, timeoutMs){
      const deadline = Date.now() + Math.max(500, Number(timeoutMs) || 3500);
      while(Date.now() < deadline){
        if(!serialConnected) return false;
        if(lastSerialSampleAt >= startedAt) return true;
        await new Promise(resolve=>setTimeout(resolve, 50));
      }
      return lastSerialSampleAt >= startedAt;
    }

    async function closeSerialHandles(opts){
      const closePort = !opts || opts.closePort !== false;
      serialSessionId++;
      cancelQueuedSerialTelemetry();
      const reader = serialReader;
      const writer = serialWriter;
      const port = serialPort;
      serialReader = null;
      serialWriter = null;
      if(serialReadAbort){ try{ serialReadAbort.abort(); }catch(e){} serialReadAbort = null; }
      if(reader){
        try{ await serialPromiseWithTimeout(reader.cancel(), 800, "SERIAL_CANCEL_TIMEOUT"); }catch(e){}
        try{ reader.releaseLock(); }catch(e){}
      }
      if(writer){
        try{ writer.releaseLock(); }catch(e){}
      }
      if(closePort && port){
        try{ await serialPromiseWithTimeout(port.close(), 1200, "SERIAL_CLOSE_TIMEOUT"); }catch(e){}
      }
      serialLineBuf = "";
    }

    function removeSerialAckWaiter(waiter){
      if(!waiter) return;
      const idx = serialAckWaiters.indexOf(waiter);
      if(idx >= 0) serialAckWaiters.splice(idx, 1);
    }

    function settleSerialAckWaiter(waiter, result){
      if(!waiter || waiter.done) return;
      waiter.done = true;
      if(waiter.timer){
        clearTimeout(waiter.timer);
        waiter.timer = null;
      }
      removeSerialAckWaiter(waiter);
      waiter.resolve(result);
    }

    function cancelSerialAckWaiter(waiter, reason){
      settleSerialAckWaiter(waiter, {
        ok:false,
        kind:"cancel",
        message:reason || "SERIAL_CANCELLED"
      });
    }

    function flushSerialAckWaiters(reason){
      const pending = serialAckWaiters.slice();
      for(const waiter of pending){
        cancelSerialAckWaiter(waiter, reason || "SERIAL_DISCONNECTED");
      }
    }

    function createSerialAckWaiter(matchFn, timeoutMs){
      const safeMatch = (typeof matchFn === "function") ? matchFn : (()=>true);
      const waiter = {
        done:false,
        match:safeMatch,
        resolve:null,
        timer:null,
        promise:null
      };
      waiter.promise = new Promise(resolve=>{
        waiter.resolve = resolve;
      });
      serialAckWaiters.push(waiter);
      const waitMs = Math.max(120, Number(timeoutMs) || 800);
      waiter.timer = setTimeout(()=>{
        settleSerialAckWaiter(waiter, {
          ok:false,
          kind:"timeout",
          message:"SERIAL_TIMEOUT"
        });
      }, waitMs);
      return waiter;
    }

    // Any board error ends the wait; an acknowledgement does only when `accepts` recognizes its text.
    function matchSerialAck(accepts){
      return (evt)=>evt.kind === "err" || (evt.kind === "ack" && !!accepts(String(evt.message || "")));
    }

    // Send one line and wait for its reply. Every command brings its own match rule and time limit.
    // A write can time out after the board has already answered: replyBeatsWriteError lets that answer count.
    async function requestSerialReply(line, match, timeoutMs, opts){
      const options = opts || {};
      const waiter = createSerialAckWaiter(match, timeoutMs);
      try{
        const wrote = await serialWriteLine(line, options.write);
        if(!wrote){
          cancelSerialAckWaiter(waiter, "SERIAL_WRITE_FAIL");
          if(!options.replyBeatsWriteError) return {ok:false, kind:"cancel", message:"SERIAL_WRITE_FAIL"};
        }
      }catch(e){
        cancelSerialAckWaiter(waiter, "SERIAL_ERROR");
        throw e;
      }
      return await waiter.promise;
    }

    // The same exchange reduced to {ok, reason} for operator commands. Never throws.
    async function sendSerialCommandWithReply(line, match, timeoutMs){
      try{
        const reply = await requestSerialReply(line, match, timeoutMs);
        if(reply.ok) return {ok:true, reason:reply.message || "SERIAL_ACK"};
        return {ok:false, reason:reply.message || reply.kind || "SERIAL_FAIL"};
      }catch(e){
        return {ok:false, reason:(e && e.message) ? e.message : "SERIAL_ERROR"};
      }
    }

    function dispatchSerialAck(kind, message, rawLine){
      if(!serialAckWaiters.length) return;
      const waiters = serialAckWaiters.slice();
      for(const waiter of waiters){
        let matched = false;
        try{
          matched = !!waiter.match({
            kind,
            message:String(message || ""),
            raw:String(rawLine || "")
          });
        }catch(e){
          reportSilentException("serial-ack-match", e);
        }
        if(matched){
          settleSerialAckWaiter(waiter, {
            ok:(kind === "ack"),
            kind,
            message:String(message || ""),
            raw:String(rawLine || "")
          });
        }
      }
    }

    function handleSerialTextLine(line){
      const raw = String(line || "").trim();
      if(!raw) return;
      lastSerialActivityAt = Date.now();
      // Bulk ACKs contain up to ~11 KiB of Base64. Consume them directly;
      // uppercasing and logging every payload makes large downloads CPU- and
      // memory-bound in the browser.
      if(
        raw.indexOf("ACK SPI_FLASH_CHUNK ") === 0 ||
        raw.indexOf("ACK SPI_FLASH_REMOTE_CHUNK ") === 0
      ){
        dispatchSerialAck("ack", raw.slice(4).trim(), raw);
        return;
      }
      const upper = raw.toUpperCase();
      if(upper.startsWith("ACK ")){
        const msg = raw.slice(4).trim();
        const spiStatusInfo = parseSpiFlashStatusAckMessage(msg);
        if(spiStatusInfo){
          updateSpiFlashStatusUi(spiStatusInfo, null);
        }
        reconcileBoardControlSerialCompletion("ack", msg);
        addLogLine("ACK " + msg, "SER");
        dispatchSerialAck("ack", msg, raw);
        return;
      }
      if(upper.startsWith("ERR ")){
        const msg = raw.slice(4).trim();
        addLogLine("ERR " + msg, "SER");
        dispatchSerialAck("err", msg, raw);
        return;
      }
      if(/^PWM\d+\s*=\s*-?\d+$/i.test(raw)){
        addLogLine(raw, "SER");
        dispatchSerialAck("ack", raw, raw);
        return;
      }
      if(upper.startsWith("[SERVO]") || upper.startsWith("[BOOT]") || upper.startsWith("[WS]")){
        addLogLine(raw, "SER");
        return;
      }
      if(upper.indexOf("[SPI-STORAGE]") === 0){
        if(upper.indexOf("SD REMOVED") >= 0 || upper.indexOf("MOUNT FAILED") >= 0){
          spiFlashReadyState = false;
          updateMotorInfoPanel();
        }else if(upper.indexOf("SD READY") >= 0){
          spiFlashReadyState = true;
          updateMotorInfoPanel();
        }
        addLogLine(raw, "SER");
        return;
      }
      addLogLine(raw, "SER");
    }

    async function requestSerialCommandAck(command, matchFn, opts){
      if(!serialConnected || !serialWriter) return { ok:false, kind:"offline", message:"SERIAL_NOT_READY" };
      const options = opts || {};
      const timeoutMs = Math.max(250, Number(options.timeoutMs) || 1000);
      const writeTimeoutMs = Math.max(250, Number(options.writeTimeoutMs) || 1200);
      const safeMatch = (typeof matchFn === "function") ? matchFn : (()=>true);
      return await requestSerialReply(command, (evt)=>{
        if(evt.kind === "err") return true;
        if(evt.kind !== "ack") return false;
        try{
          return !!safeMatch(evt);
        }catch(e){
          reportSilentException("serial-command-ack-match", e);
          return false;
        }
      }, timeoutMs, {
        replyBeatsWriteError:true,
        write:{timeoutMs:writeTimeoutMs, firmwareUpdate:options.firmwareUpdate === true}
      });
    }

    async function requestSerialSettingsAck(timeoutMs){
      const reply = await requestSerialCommandAck(
        "/settings",
        (evt)=>String(evt.message || "").toUpperCase().indexOf("SETTINGS") === 0,
        {timeoutMs:timeoutMs || 1000, writeTimeoutMs:1000}
      );
      if(reply && reply.ok){
        const message = String(reply.message || "");
        const roleMatch = message.match(/\bflash_link_role=([^\s]+)/i);
        reply.flashLinkRole = roleMatch
          ? String(roleMatch[1] || "").trim().toLowerCase()
          : "";
        const lockMatch = message.match(/\bmission_locked=(\d+)/i);
        const sourceMatch = message.match(/\bmission_source=([^\s]+)/i);
        if(lockMatch){
          setMissionFirmwareCapability(
            Number(lockMatch[1]) !== 0,
            sourceMatch ? sourceMatch[1] : "",
            Number(lockMatch[1]) !== 0 ? "BUILTIN_MISSION" : ""
          );
        }
        if(uiSettings){
          const rollControlMatch = message.match(/\broll_control=(\d+)/i);
          let changed = false;
          if(rollControlMatch){
            const enabled = Number(rollControlMatch[1]) !== 0;
            if(uiSettings.rollControl !== enabled){
              uiSettings.rollControl = enabled;
              changed = true;
            }
          }
          MISSION_BOARD_SETTINGS.forEach((setting)=>{
            const match = message.match(new RegExp("\\b" + setting.wire + "=(\\d+)", "i"));
            if(!match) return;
            const value = clampToRange(setting, Number(match[1]));
            if(uiSettings[setting.key] !== value){ uiSettings[setting.key] = value; changed = true; }
          });
          if(changed){ saveSettings(); applySettingsToUI(); }
        }
      }
      return reply;
    }

    async function requestSerialStreamState(enabled, opts){
      const options = opts || {};
      const developerPart = (enabled && options.developer) ? "&developer=1" : "";
      const reply = await requestSerialCommandAck(
        "/set?stream=" + (enabled ? "1" : "0") + developerPart,
        (evt)=>String(evt.message || "").toUpperCase().indexOf("STREAM=") === 0,
        {
          timeoutMs:options.timeoutMs || 1000,
          writeTimeoutMs:options.writeTimeoutMs || 1200
        }
      );
      if(reply && reply.ok){
        const message = String(reply.message || "");
        const m = message.match(/\bSTREAM=(\d+)/i);
        reply.streamEnabled = m ? (Number(m[1]) !== 0) : null;
        const roleMatch = message.match(/\bFLASH_LINK_ROLE=([^\s]+)/i);
        reply.flashLinkRole = roleMatch
          ? String(roleMatch[1] || "").trim().toLowerCase()
          : "";
      }
      return reply || { ok:false, kind:"unknown", message:"SERIAL_NO_REPLY" };
    }

    async function setSerialStreamState(enabled, opts){
      const reply = await requestSerialStreamState(enabled, opts);
      if(!reply.ok){
        addLogLine("SER stream " + (enabled ? "ON" : "OFF") + " request failed: " + (reply.message || reply.kind || "NO_ACK"), "SER");
      }
      return !!reply.ok;
    }

    function markSerialControlLinkReady(hasTelemetrySample){
      const now = Date.now();
      lastSerialActivityAt = now;
      markBoardLinkUp(now);
      updateConnectionUI(true);
      if(!hasTelemetrySample){
        syncMobileBoardHeader();
        syncMobileSequenceStatus();
      }
    }

    async function getPreviouslyGrantedSerialPorts(){
      if(!serialSupported() || !navigator.serial.getPorts) return [];
      let ports = [];
      try{
        ports = await navigator.serial.getPorts();
      }catch(e){
        addLogLine("WebSerial getPorts failed: " + (e?.message || e), "SER");
        return [];
      }
      if(!ports || !ports.length) return [];
      const usbPorts = ports.filter(port=>{
        try{
          const info = port && typeof port.getInfo === "function" ? port.getInfo() : null;
          return !!(info && (info.usbVendorId || info.usbProductId));
        }catch(_e){
          return false;
        }
      });
      const candidates = usbPorts.length ? usbPorts : ports;
      const ranked = candidates.map((port, index)=>{
        let score = 0;
        try{
          const info = port && typeof port.getInfo === "function" ? port.getInfo() : null;
          // Espressif native USB/JTAG serial (ESP32-S3).
          if(info && Number(info.usbVendorId) === 0x303A) score += 100;
          if(info && Number(info.usbProductId) === 0x1001) score += 20;
        }catch(_e){}
        return {port, score, index};
      });
      ranked.sort((a, b)=>(b.score - a.score) || (a.index - b.index));
      return ranked.map(item=>item.port);
    }

    async function getPreviouslyGrantedSerialPort(){
      const ports = await getPreviouslyGrantedSerialPorts();
      if(serialPreferredPort && ports.indexOf(serialPreferredPort) >= 0){
        return serialPreferredPort;
      }
      return ports.length ? ports[0] : null;
    }

    function cancelSerialAutoReconnect(){
      if(serialAutoReconnectTimer){
        clearTimeout(serialAutoReconnectTimer);
        serialAutoReconnectTimer = null;
      }
      serialAutoReconnectAttempts = 0;
    }

    function scheduleSerialAutoReconnect(reason){
      if(serialAutoReconnectTimer) return;
      if(
        platformioUploadHandoffActive ||
        !serialEnabled ||
        simEnabled ||
        serialConnected ||
        serialConnectBusy
      ) return;
      serialAutoReconnectAttempts += 1;
      const delay = Math.min(8000, 900 + (serialAutoReconnectAttempts * 900));
      addLogLine("WebSerial auto reconnect scheduled (" + (reason || "disconnect") + ", try " + serialAutoReconnectAttempts + ")", "SER");
      serialAutoReconnectTimer = setTimeout(async ()=>{
        serialAutoReconnectTimer = null;
        if(!serialEnabled || simEnabled || serialConnected || serialConnectBusy) return;
        const grantedPorts = await getPreviouslyGrantedSerialPorts();
        if(serialPreferredPort && grantedPorts.indexOf(serialPreferredPort) >= 0){
          grantedPorts.splice(grantedPorts.indexOf(serialPreferredPort), 1);
          grantedPorts.unshift(serialPreferredPort);
        }
        for(const port of grantedPorts){
          const connected = await serialConnect({
            port,
            preferGranted:true,
            grantedOnly:true,
            autoReconnect:true,
            requireGround:serialGroundRequired,
            quiet:true
          });
          if(connected) break;
        }
        if(!serialConnected){
          scheduleSerialAutoReconnect("retry");
        }
      }, delay);
    }

    async function chooseSerialPort(options){
      // Manual selection must start inside the click's user activation.
      // Closing an old/stalled reader first can consume that activation;
      // cancellation should also leave an existing connection intact.
      let selectedPort = options.port || null;
      if(!selectedPort && options.preferGranted !== false){
        setSerialConnectWizardStage("waiting", "허용된 USB 포트 찾는 중");
        selectedPort = await getPreviouslyGrantedSerialPort();
      }
      if(selectedPort){
        addLogLine("WebSerial using previously granted port.", "SER");
      }else if(options.autoReconnect || options.grantedOnly){
        throw new Error("SERIAL_PORT_UNAVAILABLE");
      }else{
        setSerialConnectWizardStage("waiting", "브라우저 포트 권한 필요");
        selectedPort = await navigator.serial.requestPort({});
      }
      if(!selectedPort){
        throw new Error("SERIAL_PORT_UNAVAILABLE");
      }
      return selectedPort;
    }
    async function openSerialPort(selectedPort){
      // ESP32-S3 native USB CDC is fixed at the firmware baud setting.
      // Repeated close/open baud probing can leave the macOS port stuck busy.
      setSerialConnectWizardStage("waiting", "USB 포트 여는 중");
      const opening = selectedPort.open({ baudRate: SERIAL_BAUD_RATE });
      try{
        await serialPromiseWithTimeout(opening, 5000, "SERIAL_OPEN_TIMEOUT");
      }catch(error){
        // A timeout does not cancel WebSerial's open(). Release the same
        // device if it eventually opens, so the next attempt is not stuck busy.
        Promise.resolve(opening).then(()=>selectedPort.close()).catch(()=>{});
        throw error;
      }
      serialWriter = serialPort.writable?.getWriter?.() || null;
      serialReadAbort = createAbortControllerSafe();
      serialReader = serialPort.readable?.getReader?.() || null;
      if(!serialWriter || !serialReader){
        throw new Error("SERIAL_STREAM_UNAVAILABLE");
      }
      serialCurrentBaud = SERIAL_BAUD_RATE;
      serialLineBuf = "";
    }
    // Waits until the board answers, and for a ground station until it says so. Returns whether telemetry came too.
    async function verifySerialBoard(handshakeStartedAt, requireGround){
      setSerialConnectWizardStage("waiting", "보드 응답 확인 중");
      let gotSample = false;
      let gotBoardAck = false;
      let roleVerified = false;
      // Native USB can enumerate before sensor, storage and radio setup has
      // reached loop(). Keep probing the same port instead of failing after
      // the first 1.1-second settings timeout.
      const handshakeDeadline = Date.now() + 15000;
      while(serialConnected && Date.now() < handshakeDeadline){
        if(!roleVerified){
          const settingsAck = await requestSerialSettingsAck(1200);
          if(settingsAck && settingsAck.ok){
            const settingsRole = settingsAck.flashLinkRole || "";
            if(requireGround && settingsRole !== "ground"){
              throw new Error("SERIAL_NOT_GROUND_STATION");
            }
            serialConnectedRole = settingsRole;
            roleVerified = !!settingsRole;
            gotBoardAck = true;
          }
        }
        const streamAck = await requestSerialStreamState(true, {
          developer:true,
          timeoutMs:1200,
          writeTimeoutMs:1400
        });
        if(streamAck && streamAck.ok){
          gotBoardAck = true;
          if(streamAck.flashLinkRole){
            serialConnectedRole = streamAck.flashLinkRole;
            roleVerified = true;
          }
        }
        gotSample = await waitForSerialSampleAfter(
          handshakeStartedAt,
          gotBoardAck ? 1000 : 1400
        );
        if(gotSample) break;
        if(gotBoardAck && !requireGround) break;
      }
      if(!serialConnected){
        throw new Error("SERIAL_DISCONNECTED");
      }
      if(requireGround && !roleVerified){
        throw new Error("SERIAL_GROUND_ROLE_UNVERIFIED");
      }
      if(!gotSample && !gotBoardAck){
        throw new Error("SERIAL_DATA_TIMEOUT");
      }
      if(requireGround && !gotSample){
        throw new Error("SERIAL_GROUND_TELEMETRY_TIMEOUT");
      }
      return gotSample;
    }
    function showSerialConnectError(e, serialErrText, {quiet, autoReconnect}){
      if(quiet){
        // Automatic discovery may inspect more than one granted ESP32 port.
        // Keep rejected non-ground ports out of the operator notification UI.
      }else if(e && e.name === "NotFoundError"){
        showToast("USB 연결을 취소했습니다", "notice", {key:"serial-picker-cancel"});
      }else if(e && e.name === "SecurityError"){
        showToast("USB 사용 권한이 필요합니다\n연결 버튼을 다시 누르고 보드를 고르세요.", "notice", {key:"serial-picker-permission"});
      }else if(serialErrText === "SERIAL_NOT_GROUND_STATION"){
        showToast("지상국 보드가 아닙니다\n목록에서 지상국 보드를 고르세요.", "error", {key:"serial-ground-role"});
      }else if(serialErrText === "SERIAL_GROUND_ROLE_UNVERIFIED"){
        showToast("지상국 보드인지 확인하지 못했습니다\n보드 전원과 펌웨어를 확인하세요.", "error", {key:"serial-ground-role"});
      }else if(serialErrText === "SERIAL_GROUND_TELEMETRY_TIMEOUT"){
        showToast("지상국은 연결됐지만 데이터가 없습니다\n지상국 모드인지, 데이터 전송이 켜져 있는지 확인하세요.", "error", {key:"serial-ground-telemetry"});
      }else if(autoReconnect){
        showToast("USB로 다시 연결하는 중입니다", "notice", {key:"serial-auto-reconnect"});
      }else if(serialErrText === "SERIAL_DATA_TIMEOUT"){
        showToast("USB는 연결됐지만 보드가 응답하지 않습니다\n다른 장치를 고르지 않았는지, 보드 모드가 맞는지 확인하세요.", "error", {key:"serial-data-timeout"});
      }else if(/busy|already open|failed to open|invalidstate/i.test(serialErrText)){
        showToast("다른 곳에서 USB를 쓰고 있습니다\n다른 탭이나 프로그램을 닫고 다시 연결하세요.", "error", {key:"serial-port-busy"});
      }else{
        showToast(t("webserialConnectFailedToast"), "error");
      }
    }

    async function serialConnect(opts){
      const options = opts || {};
      const autoReconnect = !!options.autoReconnect;
      const requireGround = !!options.requireGround;
      const quiet = !!options.quiet;
      if(Object.prototype.hasOwnProperty.call(options, "requireGround") && !autoReconnect){
        serialGroundRequired = requireGround;
      }else if(requireGround){
        serialGroundRequired = true;
      }
      if(simEnabled){
        setSimEnabled(false, {silent:true});
      }
      if(!autoReconnect){
        cancelSerialAutoReconnect();
      }
      if(serialConnectBusy){
        addLogLine("WebSerial connect already in progress", "SER");
        return;
      }
      serialConnectBusy = true;
      if(!window.isSecureContext && !isLocalPreviewHost()){
        showToast(t("webserialInsecureToast"), "notice");
        addLogLine("WebSerial blocked: insecure context (" + location.origin + ")", "SER");
        serialConnectBusy = false;
        return;
      }
      if(!serialSupported()){
        showToast(t("webserialUnsupported"), "notice");
        serialConnectBusy = false;
        return;
      }
      let replacingPort = false;
      try{
        const selectedPort = await chooseSerialPort(options);
        replacingPort = true;
        setSerialConnectWizardStage("waiting", "기존 연결 정리 중");
        serialConnected = false;
        serialConnectedRole = "";
        await closeSerialHandles({ closePort:true });
        serialPort = selectedPort;
        serialCurrentBaud = SERIAL_BAUD_RATE;
        serialParseErrorCount = 0;
        serialRxDisabledWarned = false;
        serialRxEnabled = true;
        if(uiSettings){
          uiSettings.serialRx = true;
          saveSettings();
        }
        if(el.serialRxToggle) el.serialRxToggle.checked = true;

        await openSerialPort(selectedPort);

        const handshakeStartedAt = Date.now();
        lastSerialSampleAt = 0;
        lastSerialActivityAt = 0;
        serialConnected = true;
        const activeSerialSessionId = ++serialSessionId;
        const activeSerialReader = serialReader;
        updateSerialPill();

        if(activeSerialReader){
          readSerialLoop(activeSerialSessionId, activeSerialReader).catch(err=>{
            addLogLine(t("serialReadEnded", {err:(err?.message||err)}), "SER");
          });
        }

        const gotSample = await verifySerialBoard(handshakeStartedAt, requireGround);

        markSerialControlLinkReady(gotSample);
        serialPreferredPort = selectedPort;
        if(gotSample){
          addLogLine(t("webserialConnected") + " @" + serialCurrentBaud + "bps", "SER");
        }else{
          addLogLine("WebSerial control link established @" + serialCurrentBaud + "bps; telemetry stream is inactive.", "SER");
          showToast("USB로 보드와 연결됐습니다\n기체 데이터를 기다리고 있습니다.", "success", {duration:2600, key:"serial-control-link"});
        }
        serialAutoReconnectAttempts = 0;
        if(autoReconnect){
          hideDisconnectOverlay();
          showToast("USB로 다시 연결됐습니다", "success", {key:"serial-auto-reconnect"});
        }
        syncDaqSequencePyroChannelToBoard(false);
        return true;
      }catch(e){
        if(replacingPort){
          await closeSerialHandles({ closePort:true });
          serialPort = null;
          serialConnected = false;
          serialConnectedRole = "";
        }
        updateSerialPill();
        const serialErrText = String(e?.message || e || "SERIAL_CONNECT_FAILED");
        addLogLine(t("webserialConnectFailed", {err:serialErrText}), "SER");
        showSerialConnectError(e, serialErrText, {quiet, autoReconnect});
        return false;
      }finally{
        serialConnectBusy = false;
        syncWelcomeConnectScreen(serialConnected);
      }
    }

    async function serialDisconnect(opts){
      const silent = !!(opts && opts.silent);
      cancelSerialAutoReconnect();
      try{
        if(serialConnected && serialWriter){
          await setSerialStreamState(false);
        }
        await closeSerialHandles({ closePort:true });
        serialPort = null;
      }finally{
        flushSerialAckWaiters("SERIAL_DISCONNECTED");
        serialConnected = false;
        serialConnectedRole = "";
        connOk = false;
        serialParseErrorCount = 0;
        serialRxDisabledWarned = false;
        updateSerialPill();
        updateConnectionUI(false);
        addLogLine(t("webserialDisconnected"), "SER");
        if(serialEnabled && !silent) showDisconnectOverlay();
      }
    }

    async function serialWriteLine(line, opts){
      if(!serialConnected || !serialWriter) return false;
      if(
        firmwareUpdateUiBusy &&
        !(opts && opts.firmwareUpdate === true)
      ){
        return false;
      }
      try{
        const outLine = String(line || "").trim();
        const data = new TextEncoder().encode(outLine.endsWith("\n") ? outLine : (outLine + "\n"));
        const timeoutMs = Math.max(200, Number(opts && opts.timeoutMs) || 2000);
        await serialPromiseWithTimeout(
          serialWriter.write(data),
          timeoutMs,
          "SERIAL_WRITE_TIMEOUT"
        );
        if(outLine && (!opts || opts.log !== false)) addLogLine("TX " + outLine, "SER");
        return true;
      }catch(e){
        addLogLine(t("serialWriteFailed", {err:(e?.message||e)}), "SER");
        return false;
      }
    }

    function formatMissionSimNum(value, digits){
      const n = Number(value);
      if(!isFinite(n)) return null;
      return Number(n.toFixed(digits));
    }

    // A replay can feed its recorded values to a board on USB, which then runs its mission with them. A one-stage
    // mission fires its ejection charges by altitude, so a connected vehicle must never take a recording for a flight.
    function canFeedReplayToBoard(){
      return !!(serialConnected && serialTxEnabled && !isSingleStageMission());
    }
    async function sendBoardMissionSimControl(enabled){
      if(!canFeedReplayToBoard()) return false;
      return await serialWriteLine("/mission_sim?on=" + (enabled ? "1" : "0"));
    }

    async function sendBoardMissionSimSample(sample){
      if(!canFeedReplayToBoard()) return false;
      if(!sample || typeof sample !== "object") return false;
      const parts = ["on=1"];
      const relMs = Number(sample._replayTsMs) - Number(replayState.samples && replayState.samples[0] ? replayState.samples[0].tsMs : sample._replayTsMs);
      const stRaw = Number(sample.st);
      const st = (isFinite(stRaw) && stRaw >= 0) ? stRaw : 2;
      const sw = Number(sample.s);
      const tdRaw = Number(sample.td);
      const td = isFinite(tdRaw) ? tdRaw : (isFinite(relMs) ? Math.max(0, Math.round(relMs)) : 0);
      const alt = Number(sample.alt_m != null ? sample.alt_m : sample.altitude_m);
      const thrust = Number(sample.t);
      const pressure = Number(sample.p);
      const ax = Number(sample.ax);
      const ay = Number(sample.ay);
      const az = Number(sample.az);
      const gx = Number(sample.gx);
      const gy = Number(sample.gy);
      const gz = Number(sample.gz);
      const stOut = (Math.round(st) === 0) ? 2 : Math.max(0, Math.min(2, Math.round(st)));
      parts.push("st=" + stOut);
      if(isFinite(sw)) parts.push("s=" + (sw ? "1" : "0"));
      if(isFinite(td)) parts.push("td=" + Math.round(td));
      const altOut = formatMissionSimNum(alt, 2); if(altOut != null) parts.push("alt=" + altOut);
      const thrustOut = formatMissionSimNum(thrust, 3); if(thrustOut != null) parts.push("t=" + thrustOut);
      // Do not send zero/invalid pressure from replay files; firmware can derive pressure from alt.
      const pressureOut = formatMissionSimNum(pressure, 5);
      if(pressureOut != null && pressureOut > 0.02) parts.push("p=" + pressureOut);
      const axOut = formatMissionSimNum(ax, 3); if(axOut != null) parts.push("ax=" + axOut);
      const ayOut = formatMissionSimNum(ay, 3); if(ayOut != null) parts.push("ay=" + ayOut);
      const azOut = formatMissionSimNum(az, 3); if(azOut != null) parts.push("az=" + azOut);
      const gxOut = formatMissionSimNum(gx, 3); if(gxOut != null) parts.push("gx=" + gxOut);
      const gyOut = formatMissionSimNum(gy, 3); if(gyOut != null) parts.push("gy=" + gyOut);
      const gzOut = formatMissionSimNum(gz, 3); if(gzOut != null) parts.push("gz=" + gzOut);
      return await serialWriteLine("/mission_sim?" + parts.join("&"));
    }

    function handleSerialJsonLine(line){
      lastSerialActivityAt = Date.now();
      if(!serialRxEnabled){
        if(!serialRxDisabledWarned){
          serialRxDisabledWarned = true;
          addLogLine("SER JSON received but RX parsing is OFF", "SER");
        }
        return;
      }
      try{
        const parsed = JSON.parse(line);
        if(parsed && !Array.isArray(parsed) && parsed.type === "gps_time"){
          return;
        }
        const obj = decodeFlash7ProtocolFrame(parsed);
        if(!obj) throw new Error("UNSUPPORTED_PROTOCOL_FRAME");
        lastSerialSampleAt = Date.now();
        serialParseErrorCount = 0;
        serialRxDisabledWarned = false;
        queueSerialTelemetrySample(obj);
      }catch(e){
        serialParseErrorCount += 1;
        if(serialParseErrorCount <= SERIAL_PARSE_ERROR_LOG_LIMIT){
          addLogLine("SER JSON parse failed #" + serialParseErrorCount + " @" + serialCurrentBaud + "bps", "SER");
        }
        reportSilentException("serial-json", e);
      }
    }

    function cancelQueuedSerialTelemetry(){
      pendingSerialTelemetrySamples = [];
      cancelSerialTelemetryFrame();
    }

    function cancelSerialTelemetryFrame(){
      if(!serialTelemetryFrameHandle) return;
      try{ cancelAnimationFrame(serialTelemetryFrameHandle); }catch(_e){}
      try{ clearTimeout(serialTelemetryFrameHandle); }catch(_e){}
      serialTelemetryFrameHandle = 0;
    }

    function flushQueuedSerialTelemetry(){
      serialTelemetryFrameHandle = 0;
      const newestIndex = pendingSerialTelemetrySamples.map((entry)=>entry.arrival).lastIndexOf("new");
      for(let index = 0; serialConnected && pendingSerialTelemetrySamples.length; index++){
        const {sample, arrival} = pendingSerialTelemetrySamples.shift();
        onIncomingSample(sample, "SER", {arrival, skipPaint:index < newestIndex});
      }
      if(!serialConnected) pendingSerialTelemetrySamples = [];
    }

    function queueSerialTelemetrySample(sample){
      // The board sends more packets than the screen paints. Every packet is recorded, but only the newest
      // one of a paint redraws the page, so ACK lines stay responsive while charts and maps are rendering.
      pendingSerialTelemetrySamples.push({sample, arrival:classifyIncomingSample(sample, Date.now())});
      // A background tab never paints, so waiting for a frame would stop live data and its recording.
      if(document.hidden || pendingSerialTelemetrySamples.length >= SERIAL_TELEMETRY_BATCH_MAX){
        cancelSerialTelemetryFrame();
        flushQueuedSerialTelemetry();
        return;
      }
      if(serialTelemetryFrameHandle) return;
      if(typeof requestAnimationFrame === "function"){
        serialTelemetryFrameHandle = requestAnimationFrame(flushQueuedSerialTelemetry);
      }else{
        serialTelemetryFrameHandle = setTimeout(flushQueuedSerialTelemetry, 0);
      }
    }

    async function readSerialLoop(sessionId, reader){
      const decoder = new TextDecoder();
      try{
        while(reader && sessionId === serialSessionId){
          const { value, done } = await reader.read();
          if(done) break;
          if(!value) continue;

          const chunk = decoder.decode(value, { stream:true }).replace(/\r/g, "\n");
          serialLineBuf += chunk;

          let idx;
          let consumed = 0;
          let pendingJsonLine = null;
          while((idx = serialLineBuf.indexOf("\n", consumed)) >= 0){
            const line = serialLineBuf.slice(consumed, idx).trim();
            consumed = idx + 1;
            if(!line) continue;
            const jsonLine =
              (line[0] === "{" && line[line.length-1] === "}") ||
              (line[0] === "[" && line[line.length-1] === "]");
            if(jsonLine){
              pendingJsonLine = line;
              continue;
            }
            if(pendingJsonLine){
              handleSerialJsonLine(pendingJsonLine);
              pendingJsonLine = null;
            }
            handleSerialTextLine(line);
          }
          if(consumed > 0) serialLineBuf = serialLineBuf.slice(consumed);
          if(pendingJsonLine){
            handleSerialJsonLine(pendingJsonLine);
          }
        }
      } finally{
        if(sessionId === serialSessionId){
          flushSerialAckWaiters("SERIAL_DISCONNECTED");
          if(serialConnected){
            serialConnected = false;
            serialConnectedRole = "";
            updateSerialPill();
            if(serialEnabled){
              setBoardLinkDown();
            }
            addLogLine(t("webserialDisconnected"), "SER");
            if(serialEnabled){
              showDisconnectOverlay();
              scheduleSerialAutoReconnect("read loop ended");
            }
          }
        }
      }
    }
