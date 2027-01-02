/* FLASH7 boot watchdog and fallback connectivity probe. */
    (function(){
      window.__flashBoot = window.__flashBoot || { jsReady:false, lastError:"" };
      function isIgnorableRuntimeNoise(msg){
        var lowerMsg = String(msg || "").toLowerCase();
        return (
          lowerMsg.indexOf("response.result") >= 0 ||
          lowerMsg.indexOf("_fadeanimated") >= 0 ||
          lowerMsg.indexOf("getcenter") >= 0
        );
      }
      // The boot page may be missing one of these, and nothing in this file may fail itself.
      function emitBoot(name, detail){
        try{
          if(window.__flashBoot && window.__flashBoot.emit) window.__flashBoot.emit(name, detail);
        }catch(_e){}
      }
      function showBootError(text){
        try{
          if(window.__flashBoot && typeof window.__flashBoot.showBootError === "function") window.__flashBoot.showBootError(text);
        }catch(_e){}
      }
      function reportRuntimeError(ev, msg, label, eventName){
        if(isIgnorableRuntimeNoise(msg)){
          try{ ev.preventDefault(); }catch(_e){}
          return;
        }
        window.__flashBoot.lastError = msg;
        showBootError(label + ": " + msg);
        emitBoot(eventName, msg);
      }
      // A page opened from a file, in the phone app or without a board has nothing to probe.
      function shouldProbeBoot(){
        var boot = window.__flashBoot || {};
        return !(boot.localPreview || boot.nativeShell || boot.beaconEnabled === false || boot.jsReady);
      }
      window.addEventListener("error", function(ev){
        reportRuntimeError(ev, String(ev && (ev.message || ev.error || "")), "window error", "window_error");
      });
      window.addEventListener("unhandledrejection", function(ev){
        var reason = ev && ev.reason;
        var msg = "promise_reject";
        if(reason && typeof reason === "object" && reason.message) msg = String(reason.message);
        else if(reason != null) msg = String(reason);
        reportRuntimeError(ev, msg, "promise reject", "window_reject");
      });
      setTimeout(function(){
        var app = document.querySelector(".page-wrap");
        var splash = document.getElementById("splash");
        if(app && !app.classList.contains("ready")){
          app.classList.add("ready");
        }
        if(splash && !splash.classList.contains("hide")){
          splash.classList.add("hide");
        }
      }, 3500);

      window.addEventListener("load", function(){
        emitBoot("html_load");
        setTimeout(function(){
          if(!shouldProbeBoot()) return;
          emitBoot("flash7_watchdog", (window.__flashBoot && window.__flashBoot.lastError) || "js_not_ready");
          showBootError("대시보드 JS 로딩에 실패했습니다 (10초 타임아웃).\n연결 상태를 확인한 뒤 페이지를 새로고침하세요.");
        }, 10000);

        // If main app JS is not ready, run a tiny inline fallback probe so we can
        // verify /data + /ws path independently in serial logs.
        setTimeout(function(){
          if(!shouldProbeBoot()) return;
          emitBoot("fallback_probe_start");

          try{
            fetch("/data", {cache:"no-store"})
              .then(function(resp){
                if(!resp || !resp.ok) throw new Error("HTTP_" + (resp ? resp.status : 0));
                return resp.text();
              })
              .then(function(){
                emitBoot("fallback_data_ok");
              })
              .catch(function(err){
                emitBoot("fallback_data_fail", String((err && err.message) || err || "data_fail"));
              });
          }catch(_e){}

          try{
            var wsProto = (location.protocol === "https:") ? "wss://" : "ws://";
            var ws = new WebSocket(wsProto + location.host + "/ws");
            ws.onopen = function(){
              emitBoot("fallback_ws_open");
              try{ ws.close(1000, "probe_done"); }catch(_e){}
            };
            ws.onerror = function(){
              emitBoot("fallback_ws_error");
            };
            ws.onclose = function(ev){
              emitBoot("fallback_ws_close", "code=" + ((ev && ev.code) || 0));
            };
          }catch(_e){
            emitBoot("fallback_ws_fail", String((_e && _e.message) || _e || "ws_fail"));
          }
        }, 4500);
      });
    })();
